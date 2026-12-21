import { getTradeById, resolveBuyIntent, getBuyIntent, ownIntentHashes, UNRESOLVED_INTENT_STATES } from '../infra/db/index.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { errText } from '../infra/escalate.ts';
import { endInFlightBuy, isBuyPreempted } from './buyState.ts';
import type { DeliberateRun, DeliberateBuyAuthorization } from './deliberateGuards.ts';
import { alertOnce } from './intentCommon.ts';
import { deliberateBuyBody } from './deliberateBuy.ts';
import { ensureArmedWithRetry } from './intentArm.ts';
import { decideIntent, watchIntent } from './intents.ts';

// ---------------------------------------------------------------------------
// executeDeliberateBuy — the EXPLICIT deliberate/capture buy engine path
// (Phase 21.3 / Plan 21.3-03, STOP-THE-LINE-05-B/C; D-DELIBERATE-EXPLICIT-ONLY +
// D-DELIBERATE-PRIVATE-FIRST + D-NO-DOUBLE-BUY + D-NONCE-AUTHORITY-ALL).
//
// THE ONLY buy path that may reach the PUBLIC mempool. Reachable ONLY from the
// operator-run scripts/deliberate-buy.ts (NO heuristic, NO flag on the snipe path —
// D-DELIBERATE-EXPLICIT-ONLY). It tries hardened-private FIRST (escalatePrivateBuy,
// budget DELIBERATE_BUY_PRIVATE_ATTEMPTS), then — only if the private leg genuinely
// did not land AND the stricter no-double-buy guard clears — the fee-on-transfer-safe
// public buy.
//
// The no-double-buy guard mirrors exitEngine.ts:902-979 INVERTED. A double-BUY
// spends real ETH twice for one intent (UNrecoverable — worse than a double-sell),
// so the guard biases even harder toward "do not broadcast when in doubt":
//   structural half  : the single per-wallet nonce (withNonceLock) makes two
//                       same-nonce txs impossible (D-NONCE-AUTHORITY-ALL).
//   procedural half  : reconcile the REAL broadcast hash (BroadcastHandle, NEVER a
//                       pre-signed phantom — CR-02). included → ABORT (private landed
//                       late, record the real hash); landed-not-ours / inconclusive →
//                       FAIL-CLOSED (do NOT broadcast). reverted / not-landed → the
//                       STRICTER chain-is-truth defense-in-depth: before broadcasting
//                       ALSO require balanceOf(token) == 0 (no tokens already received)
//                       AND the nonce was NOT consumed
//                       (getTransactionCount('latest') == submittedNonce). The sell
//                       guard checks balance only; the buy checks BOTH.
//
// Returns the real on-chain tx hash on a landed buy (private or public), or null
// when the buy was correctly NOT broadcast (fail-closed / private landed but already
// recorded / nothing to do). The startup step renders the outcome.
//
// Phase 24 plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24, D-12; review L290@0b6e6a0): the buy runs inside
// the main bot (startMultiChainBot's deliberate-buy step, never a separate script), and the D-12 intent
// path lives HERE, so every caller (that startup step and the tests that call this directly) produces
// the same records. Inside the private leg's nonce lock, right before the first signature, the in-lock
// re-check refuses a token the chain already holds (op deliberate.skip.held) and the intent row is
// inserted ('claimed'); every signed hash of both legs (each private attempt, the public send and each
// same-nonce replacement of a stuck public send, and a D-57 takeover hash tagged takeover) is appended to
// it before it is sent. A landed buy's trades row is written with the intent link in one transaction and
// armed by the id that insert returned (AUD-BUY-020). A never-signed intent is resolved not-landed
// (refused-before-sign, D-13); a throw after anything was signed, a D-57 takeover included, is decided
// from chain truth (decideIntent: receipts, the nonce, the token balance), never as a clean zero-spend
// failure; a run that signed but recorded no landing is decided the same way and, while still open,
// re-checked each block, so a late landing is recorded and armed.
// ---------------------------------------------------------------------------

export async function executeDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    amountInWei: bigint,
    dex: DexConfigV2,
    authorization?: DeliberateBuyAuthorization,
): Promise<string | null> {
    const run: DeliberateRun = { intentId: null, tradeId: null, landedHash: null };
    try {
        const hash = await deliberateBuyBody(ctx, targetToken, amountInWei, dex, run, authorization);
        if (hash === null && run.intentId !== null) await settleDeliberateIntent(ctx, run.intentId);
        return hash;
    } catch (e) {
        if (run.intentId === null) throw e;
        return await deliberateOutcomeAfterError(ctx, targetToken, run, e);
    } finally {
        // D-12: the buy stops counting as in flight once it is recorded and armed (or decided).
        endInFlightBuy(run.intentId);
    }
}

/**
 * Plan 24-13 Task 1 (D-12, D-13): a deliberate run that returned without recording a landing. A never
 * signed intent is resolved not-landed (refused-before-sign); a signed one is decided from chain truth
 * now and, while it could still land or is unknown, re-checked each block (watchIntent).
 */
async function settleDeliberateIntent(ctx: ChainContext, id: number): Promise<void> {
    const row = getBuyIntent.get(id);
    if (!row || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state)) return;
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id, state: 'not-landed', reason: 'refused-before-sign: the deliberate buy signed nothing' });
        return;
    }
    const d = await decideIntent(ctx, row, true);
    if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') watchIntent(ctx, id);
}

/**
 * Plan 24-13 Task 1 (D-12, D-13, D-57; AUD-BUY-002's rule for the snipes): the outcome of a deliberate
 * buy that threw once its intent row existed. Nothing signed: the intent is resolved not-landed
 * (refused-before-sign) and the error rethrown. A D-57 takeover (or any preemption): chain truth resolves
 * the intent (decideIntent, the one owner: preempted-by-antirug: <takeover hash>) and the error is
 * rethrown (not done, not retried). Landed and recorded: the position is kept and armed, retried each
 * block (the hash is returned). Otherwise decided from chain truth: landed (recorded, or armed under its
 * intent identity) returns the hash; still open is re-checked each block and the error rethrown; not
 * landed rethrows.
 */
async function deliberateOutcomeAfterError(ctx: ChainContext, token: string, run: DeliberateRun, err: unknown): Promise<string | null> {
    const id = run.intentId as number;
    const row = getBuyIntent.get(id);
    if (!row) throw err;
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id, state: 'not-landed', reason: `refused-before-sign: ${errText(err)}` });
        throw err;
    }
    const unresolved = (UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state);
    if (isBuyPreempted(err)) {
        if (unresolved) {
            const d = await decideIntent(ctx, row, true);
            if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') watchIntent(ctx, id);
        }
        throw err;
    }
    const reason = errText(err);
    if (run.tradeId !== null) {
        ctx.log.error(
            {
                op: 'buy.outcome.bookkeeping-error',
                kind: 'deliberate',
                intentId: id,
                tradeId: run.tradeId,
                token,
                reason: err instanceof Error ? err.message : String(err),
            },
            'The deliberate buy landed and is recorded; a bookkeeping step after it failed: the position is kept open and armed',
        );
        alertOnce(
            ctx,
            id,
            'bookkeeping',
            `*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]* \`${token}\` on ${ctx.chain.name}: the buy landed (trade ${run.tradeId}); bookkeeping error: ${reason}. The position is kept open and armed (retried each block until armed).`,
        );
        await ensureArmedWithRetry(ctx, getBuyIntent.get(id) ?? row, run.tradeId, run.landedHash);
        return run.landedHash;
    }
    if (!unresolved) throw err;
    ctx.log.warn(
        { op: 'buy.outcome.deciding', kind: 'deliberate', intentId: id, token, reason: err instanceof Error ? err.message : String(err) },
        'A signed deliberate buy threw: deciding its outcome from chain truth',
    );
    const d = await decideIntent(ctx, row, true);
    if (d.kind === 'recovered' || d.kind === 'held') {
        if (d.kind === 'held') watchIntent(ctx, id);
        alertOnce(
            ctx,
            id,
            'bookkeeping',
            `*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]* \`${token}\` on ${ctx.chain.name}: the buy landed; bookkeeping error: ${reason}. It is recorded from chain truth (trade ${d.tradeId}) and armed.`,
        );
        const trade = getTradeById.get(d.tradeId) as { tx_hash: string | null } | undefined;
        return trade?.tx_hash ?? null;
    }
    if (d.kind === 'intent') {
        watchIntent(ctx, id);
        const own = ownIntentHashes(getBuyIntent.get(id) ?? row);
        return own.length ? own[own.length - 1].hash : null;
    }
    if (d.kind === 'open') {
        watchIntent(ctx, id);
        alertOnce(
            ctx,
            id,
            'outcome-open',
            `*[DELIBERATE BUY OUTCOME PENDING]* \`${token}\` on ${ctx.chain.name}: the buy threw (${reason}) after it was signed, and the chain does not show yet whether it landed (${d.why}); it is re-checked each block and tracked if it lands.`,
        );
    }
    throw err;
}
