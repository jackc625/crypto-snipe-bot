import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { checkEntryExitAffordability } from '../risk/affordability.ts';
import type { ChainContext } from '../chain/index.ts';

// ---------------------------------------------------------------------------
// submitBuyTx — the nonce-locked BUY-submit seam (Phase 21.2-13 / WR-01)
// ---------------------------------------------------------------------------
//
// D-NONCE-AUTHORITY-ALL: the buy entry path was the one signing submit that
// bypassed the per-wallet nonce authority (the V2 + V3 swap submits called
// sendTxWithRetry directly, OUTSIDE any lock). A buy and a concurrent same-wallet
// sell/anti-rug (different tokens) could both fetch getTransactionCount('latest')
// before either landed and sign two txs against ONE nonce — the cross-submit
// collision the lock exists to close. The strategy's per-attempt stop-on-advance
// only catches advancement on the NEXT attempt, not the initial collision.
//
// Both buy sites now call this helper. It wraps the submit in
// withNonceLock(ctx.chain.name, ctx.wallet.address, …), mirroring the sell-side idiom
// (executePublicFallbackSell / executePartialSell). NO DOUBLE-LOCK: the buy sites
// (handleNewPairForChain / handleNewV3PoolForChain — the top-level pair/pool event
// handlers) are NOT nested inside any other same-wallet withNonceLock hold, so this
// is a single-level acquire (the CR-01 re-entrant-deadlock class does not apply).
// sendTxWithRetry still owns nonce-safe retry (re-fetch 'latest' per attempt); the
// lock only guarantees no two same-wallet submits run concurrently.
// Phase 21.3 / Plan 21.3-03 (STOP-THE-LINE-05-B/D, D-BUY-INCLUSION-PRIVATE-FIRST):
// the SNIPE vs DELIBERATE distinction lives entirely in the CALLER — the gating
// (enforceEntryExitAffordability's `mode`) and what the caller does on a throw (a
// snipe fails clean; the deliberate path runs the no-double-buy guard + public
// fallback). submitBuyTx does NOT branch on mode — both modes route through the
// SAME nonce-locked private submit.
// IN-01 (21.3-06): the former `_mode` parameter was dead (`_`-prefixed, never read)
// and implied a behavioral switch that did not exist. Dropped, along with its two
// snipe call-site arguments. `BuyMode` is retained — it is the type of
// enforceEntryExitAffordability's `mode`, which IS load-bearing.
export type BuyMode = 'snipe' | 'deliberate';

// ---------------------------------------------------------------------------
// Buy-time entry affordability gate — Finding A / D-EXIT-AFFORDABILITY-GATE
// (Phase 21.2 / Plan 21.2-08, STOP-THE-LINE-04-A)
//
// NEVER enter a position the wallet cannot guarantee an exit from. Called at BOTH
// the V2 and V3 buy submit sites, JUST BEFORE sendTxWithRetry. Refuses the snipe
// unless the wallet balance covers
//   snipeValue + worstCaseBuyGas + worstCasePublicSellGas + cushion
// where worstCasePublicSellGas prices the GUARANTEED PUBLIC exit (a normal-priced
// public sell — base fee × EXIT_GATE_SELL_GAS_BUFFER + approval gas), NOT the
// optimistic private priority-fee path. The decision logic + math lives in
// preflight.checkEntryExitAffordability (single source of truth, fails CLOSED on
// any RPC error). On a REFUSE this emits structured pino + a Telegram alert with a
// remediation pointer (D-ALERTS) and the caller SKIPS the buy (the trap is made
// impossible to ENTER, not merely survivable).
//
// Returns true when the snipe may proceed, false when it must be refused.
// ---------------------------------------------------------------------------
export async function enforceEntryExitAffordability(ctx: ChainContext, targetToken: string, mode: BuyMode = 'snipe', buyValueWei?: bigint): Promise<boolean> {
    // checkEntryExitAffordability consumes a PreflightChain (the chain config plus
    // its live httpProvider + wallet) — exactly the fields ChainContext already
    // holds. Reuse them rather than reconstruct (no duplicated formula).
    // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): thread `mode` into the
    // mode-aware gate (plan 02). A deliberate buy reserves its OWN worst-case
    // public-fallback buy gas; a genuine snipe (default 'snipe') reserves ZERO
    // public-buy gas it will never use — the snipe floor is byte-for-byte the 21.2
    // floor. mode defaults to 'snipe' so the snipe call sites are unchanged.
    // Phase 21.3 / Plan 21.3-06 (CR-01): thread `buyValueWei` so the gate prices the
    // floor against the OPERATOR'S REAL deliberate spend, not chain.snipeAmount. The
    // snipe call sites pass NOTHING → buyValueWei undefined → the gate defaults to
    // parseEther(chain.snipeAmount) → byte-for-byte the pre-21.3-06 snipe floor.
    const result = await checkEntryExitAffordability(
        {
            ...ctx.chain,
            httpProvider: ctx.httpProvider,
            wallet: ctx.wallet,
        },
        mode,
        buyValueWei,
    );
    if (result.passed) {
        return true;
    }
    // REFUSE — structured op-log + Telegram with a remediation pointer (D-ALERTS).
    ctx.log.error(
        {
            op: 'entry.exit-affordability.refused',
            token: targetToken,
            chain: ctx.chain.name,
            mode,
            reason: result.reason,
            details: result.details,
        },
        'Entry REFUSED: wallet cannot guarantee an exit (worst-case public sell + buffer) — skipping buy',
    );
    await sendCtxAlert(
        ctx,
        `*Entry REFUSED* for \`${targetToken}\` — wallet cannot guarantee an exit (worst-case public sell + buffer). ${sanitizeReason(result.reason ?? 'unaffordable')}`,
    );
    return false;
}
