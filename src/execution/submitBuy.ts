import { sendCtxAlert } from '../infra/notifier.ts';
import { mayBeMissing } from '../infra/guardReads.ts';
import { insertBuyIntent, appendIntentHash, resolveBuyIntent, getBuyIntent } from '../infra/db/index.ts';
import type { BroadcastHandle } from '../submission/mev/types.ts';
import { BuyGasAboveMaxError } from '../submission/mev/types.ts';
import { sendTxWithRetry } from '../submission/txManager.ts';
import type { TransactionRequest } from 'ethers';
import { withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import type { ChainContext } from '../chain/index.ts';
import { canSnipe, releaseRiskBudget, type RiskReservation } from '../risk/riskManager.ts';
import { inFlightBuys, BuySkipError, refuseIfStoppedOrPaused, refuseIfTokenHeld, isBuyPreempted, holdWhileBuyCanLand } from './buyState.ts';

// ---------------------------------------------------------------------------
// One gas basis for a buy: the chain maxGasLimit (Phase 24 plan 24-12, AUD-TX-027, OD-72, D-18)
// ---------------------------------------------------------------------------

/**
 * Check a buy's gas limit (the node's estimate, which ethers populateTransaction fills, or the
 * explicit estimate of the deliberate public leg) against the chain's `gas.maxGasLimit`, the basis
 * the entry gate prices the buy and the exit at. At or below it the buy goes on with min(estimate,
 * maxGasLimit), the estimate; a transaction with no gas limit gets maxGasLimit. Above it the buy is
 * skipped before anything is signed: logged `buy.skip.gas-above-max`, alerted, and a
 * BuyGasAboveMaxError thrown (a skip, never a failure or "not landed").
 */
export async function capBuyGasLimit(
    ctx: ChainContext,
    tx: TransactionRequest,
    token: string,
    route: string,
): Promise<TransactionRequest & { gasLimit: bigint }> {
    const maxGasLimit = ctx.chain.gas.maxGasLimit;
    if (tx.gasLimit === undefined || tx.gasLimit === null) return { ...tx, gasLimit: maxGasLimit };
    const estimate = BigInt(tx.gasLimit);
    if (estimate <= maxGasLimit) return { ...tx, gasLimit: estimate };
    const reason = `its gas estimate ${estimate} exceeds the chain maxGasLimit ${maxGasLimit}`;
    ctx.log.error(
        { op: 'buy.skip.gas-above-max', token, chain: ctx.chain.name, route, estimate: estimate.toString(), maxGasLimit: maxGasLimit.toString() },
        'Buy SKIPPED: the gas estimate exceeds the chain maxGasLimit (the one gas basis the entry gate and the exit reserve use); nothing was sent',
    );
    await sendCtxAlert(ctx, `*Buy SKIPPED* \`${token}\` on ${ctx.chain.name} (${route}): ${reason}; nothing was sent.`);
    throw new BuyGasAboveMaxError(estimate, maxGasLimit, `buy skipped: ${reason}`);
}

/**
 * The buy's transaction builder, capped at the chain maxGasLimit (capBuyGasLimit). Plan 24-25 Task 2
 * (AUD-BUY-047, WR-02, D-46, D-26; AUD-BUY-045, CR-04, D-63): every build (the first attempt's and each
 * later attempt's rebuild, BroadcastHandle.rebuild) ends with `refuseAttempt`, the live Stop, pause and
 * shutdown check of its caller, which throws to refuse that attempt's signature. Only a new signature is
 * refused: an attempt already sent still settles, decided from chain truth by the caller.
 */
export function cappedBuyBuilder(
    ctx: ChainContext,
    txBuilder: () => Promise<TransactionRequest>,
    token: string,
    route: string,
    refuseAttempt: () => void,
): () => Promise<TransactionRequest> {
    return async () => {
        const tx = await capBuyGasLimit(ctx, await txBuilder(), token, route);
        refuseAttempt();
        return tx;
    };
}

/**
 * Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-75; D-57, D-12): a buy intent could not append the hash of a D-57
 * anti-rug transaction that takes its settling nonce over (a busy or failing database). That transaction is another
 * op's, not this buy's, and its own exit attempt holds it: the failure is logged (tx.takeover.record-failed) and
 * alerted once per buy (never awaited), and nothing is thrown, so the taker still sends. The intent's later chain-truth
 * decision finds the wallet's transaction at its nonce without it; the alert names it for the operator.
 */
export function takeoverAppendFailed(
    ctx: ChainContext,
    f: { intentId: number; lenderOp: string; token: string; hash: string; nonce: number; takerOp: string },
    err: unknown,
    once: { sent: boolean },
): void {
    ctx.log.error(
        {
            op: 'tx.takeover.record-failed',
            where: 'buy-intent',
            intentId: f.intentId,
            lenderOp: f.lenderOp,
            takerOp: f.takerOp,
            token: f.token,
            hash: f.hash,
            nonce: f.nonce,
            err,
        },
        `Buy intent ${f.intentId} could not record the takeover transaction ${f.hash} of ${f.takerOp} at nonce ${f.nonce}; the takeover is sent anyway`,
    );
    if (once.sent) return;
    once.sent = true;
    sendCtxAlert(
        ctx,
        `*[TAKEOVER NOT RECORDED]* \`${f.token}\` on ${ctx.chain.name}: the buy (intent ${f.intentId}, op ${f.lenderOp}) could not record the anti-rug transaction ${f.hash} (${f.takerOp}) ` +
            `that takes its nonce ${f.nonce} over (${err instanceof Error ? err.message : String(err)}). The anti-rug transaction is sent anyway. If the buy is later reported as a nonce used by another transaction, that transaction is this anti-rug one.`,
    ).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: 'tx.takeover.alert-failed', intentId: f.intentId }, 'The takeover-not-recorded alert could not be sent');
    });
}

/**
 * The one snipe buy submit: under the wallet's nonce lock, the Stop/pause/shutdown check, the held-token
 * and risk re-checks, the D-12 write-ahead intent row, then the strategy's escalation.
 *
 * Plan 24-25 Task 2 (AUD-BUY-053, WR-08, D-12, D-ROLLBACK): `intent` is required. The intent-less branch
 * (a buy signed with no intent row, no held-token and no risk re-check) is deleted; a call without an
 * intent throws before the lock is taken, and nothing is signed.
 */
export async function submitBuyTx(
    ctx: ChainContext,
    rawTxBuilder: () => Promise<TransactionRequest>,
    broadcast: BroadcastHandle | undefined,
    intent: BuyIntentHandle,
): Promise<string> {
    if (!mayBeMissing(intent)) throw new Error('submitBuyTx: a buy needs its write-ahead intent (D-12); nothing was signed');
    // AUD-TX-027 (OD-72, D-18): every snipe's gas limit is capped at the chain maxGasLimit; a buy whose
    // estimate exceeds it is skipped before anything is signed.
    const txBuilder = cappedBuyBuilder(ctx, rawTxBuilder, intent.token, intent.source, () => {
        refuseIfStoppedOrPaused(ctx, 'attempt');
    });
    // AUD-TX-003 (OD-17, D-02): a buy escalation; it yields the wallet to an anti-rug exit queued in
    // the lock's priority lane once its current attempt can no longer land (NONCE_LOCK_PREEMPTED).
    const handle: BroadcastHandle = broadcast ?? {};
    handle.leg = 'buy';
    // Plan 24-12 Task 10 (D-57): the token is named in the buy settle's takeover grant and alerts.
    handle.token = intent.token;
    return withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // D-12 (plan 24-10, AUD-DB-004; OD-18): the write-ahead intent, inside the nonce lock and before
            // the strategy runs. better-sqlite3 commits it before the next line, so from here on a crash,
            // kill or stop leaves a durable record that boot reconciliation checks against the chain.
            // created_block is the head now: the lower bound of the reconciliation's nonce-identity scan.
            const createdBlock = await ctx.httpProvider.getBlockNumber();
            // Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46; review concern L425@0b6e6a0): a buy that passed
            // its entry checks and then waited for this lock while the operator pressed Stop for the chain
            // (or the global pause) is dropped here, after the last await and before the intent row and the
            // first signature; its handler then releases the claim and the risk reservation.
            refuseIfStoppedOrPaused(ctx);
            // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): re-checked inside the lock, in the same
            // synchronous step as the intent insert: a token this chain already holds (its trades row), or
            // one with an unresolved buy intent (a buy whose outcome is still open, from this process or
            // an earlier one), is not bought again.
            refuseIfTokenHeld(ctx, intent.token);
            // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the caps are re-checked inside the lock without
            // this buy's own reservation, and the reservation is handed to the intent row in the same
            // synchronous step that inserts it (no await between): from here the intent carries the slot
            // and the exposure, so the buy is counted exactly once (riskManager.ts, the hand-over rule).
            const recheck = canSnipe(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital, { exclude: intent.reservation ?? null });
            if (!recheck.allowed)
                throw new BuySkipError(
                    'buy.skip.risk',
                    `the risk re-check inside the wallet lock refused the buy (${String(recheck.reason)}: ${String(recheck.details)})`,
                );
            const id = Number(
                insertBuyIntent.run({
                    chain: ctx.chain.name,
                    token: intent.token,
                    wallet: ctx.wallet.address,
                    source: intent.source,
                    poolType: intent.poolType,
                    dexName: intent.dexName,
                    feeTier: intent.feeTier,
                    pairOrPool: intent.pairOrPool,
                    amountInWei: intent.amountInWei.toString(),
                    createdBlock,
                }).lastInsertRowid,
            );
            intent.id = id;
            releaseRiskBudget(intent.reservation);
            // Each attempt's signed hash, nonce and validity window are appended BEFORE its send (the
            // strategies' onSigned hook): a Flashbots bundle's last target block, else the swap deadline.
            // Plan 24-12 Task 10 (D-57): an anti-rug transaction that takes this buy's settling nonce over is
            // appended too, tagged takeover (it extends no window), before it is broadcast. Plan 24-30 Task 2
            // (AUD-TX-052, D-600): the bloXroute nonce cancel's own transfer is appended tagged cancel, never as a
            // buy hash (a status-1 receipt of it is not a landed buy).
            // Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-75, D-57): a takeover-tagged hash that cannot be appended is
            // logged and alerted (takeoverAppendFailed), never thrown to the anti-rug taker; this buy's own hashes still throw.
            const takeoverAlert = { sent: false };
            handle.onSigned = (a) => {
                const el =
                    a.takeover !== undefined
                        ? { hash: a.hash, nonce: a.nonce, takeover: a.takeover }
                        : a.cancel === true
                          ? { hash: a.hash, nonce: a.nonce, cancel: true as const }
                          : a.lastTargetBlock !== undefined
                            ? { hash: a.hash, nonce: a.nonce, lastTargetBlock: a.lastTargetBlock }
                            : { hash: a.hash, nonce: a.nonce, deadlineTs: intent.deadlineTs };
                if (a.takeover !== undefined) {
                    try {
                        appendIntentHash.run(id, el);
                        inFlightBuys.add(id);
                    } catch (err) {
                        takeoverAppendFailed(
                            ctx,
                            { intentId: id, lenderOp: 'buy.snipe', token: intent.token, hash: a.hash, nonce: a.nonce, takerOp: a.takeover.by },
                            err,
                            takeoverAlert,
                        );
                    }
                    return;
                }
                appendIntentHash.run(id, el);
                inFlightBuys.add(id);
            };
            try {
                return await sendTxWithRetry(txBuilder, ctx, undefined, undefined, undefined, undefined, handle);
            } catch (e) {
                // D-13: an intent that never reached 'signed' (a refusal or failure before anything was
                // signed) is resolved not-landed in this same synchronous step, still inside the lock, so
                // it holds nothing; a signed one is left to chain truth.
                const row = getBuyIntent.get(id);
                if (row && row.state === 'claimed') {
                    resolveBuyIntent.run({
                        id,
                        state: 'not-landed',
                        reason: `refused-before-sign: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`,
                    });
                } else if (row && row.state === 'signed' && !isBuyPreempted(e) && handle.sendStarted === true) {
                    // Plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): a signed buy that threw after an attempt's
                    // send started (the strategy sets the handle's sendStarted right before its first network
                    // send; a hash that was signed but never sent, such as a bundle whose simulation failed,
                    // cannot land) while
                    // one of its recorded windows is still open could still land on this nonce, so the lock
                    // (and the claim) is kept and the chain re-checked each block until a receipt appears, the
                    // nonce is used, or every window has passed (bounded by the window itself); the handler
                    // then decides the outcome from chain truth. AUD-TX-008's bounded relay call keeps freeing
                    // the lock when nothing was sent.
                    await holdWhileBuyCanLand(ctx, row, e);
                }
                throw e;
            }
        },
        { op: 'buy.snipe' },
    );
}

/**
 * D-12 (plan 24-10, AUD-DB-004): what a buy handler's write-ahead intent records. `id` is filled by
 * submitBuyTx once the row is inserted (null until then, and when the buy failed before it).
 */
export interface BuyIntentHandle {
    token: string;
    source: string;
    poolType: 'v2' | 'v3';
    dexName: string;
    feeTier: number | null;
    pairOrPool: string;
    amountInWei: bigint;
    /** The swap deadline (unix seconds): the validity window of a public or bloXroute transaction. */
    deadlineTs: number;
    id: number | null;
    /** Plan 24-10 Task 7 (D-13): the handler's risk reservation, handed to the intent row at its insert. */
    reservation?: RiskReservation | null;
}
