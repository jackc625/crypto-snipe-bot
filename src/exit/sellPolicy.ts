import { ROUTINE_SLIPPAGE_PERCENT, readEnvNumber } from '../config/envNumber.ts';
import type { NonceLockErrorCode, NonceLockOptions, NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';

// ---------------------------------------------------------------------------
// Finding A inclusion ladder helpers (Phase 21.2 / Plan 21.2-06)
// D-EXIT-INCLUSION + D-FALLBACK-TRIGGER + D-FALLBACK-NO-DOUBLE-SELL
// ---------------------------------------------------------------------------

/**
 * The reasons of a full exit. Plan 24-18 Task 4 (AUD-EXIT-008, OD-41, D-47): `operator-sell` (one dashboard
 * force-sell) and `operator-emergency` (Emergency Sell All) are operator sells: they bypass the routine retry
 * pause (the pause alert tells the operator to act manually), and still take the per-token sell lock and the
 * wallet nonce lock. Every other setting follows the reason's own branch (routine unless named).
 */
export type FullSellReason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug' | 'operator-sell' | 'operator-emergency';

/** Plan 24-18 Task 4 (AUD-EXIT-008, D-47): an operator sell from the dashboard (never skipped by the routine pause). */
export function isOperatorSellReason(reason: FullSellReason | 'partial-sell'): reason is 'operator-sell' | 'operator-emergency' {
    return reason === 'operator-sell' || reason === 'operator-emergency';
}

/**
 * Plan 24-18 Task 4 (AUD-EXIT-008, D-47): what one executeFullSell call did, filled by it for a caller that asks
 * (the dashboard routes), so an operator always learns why a sell did not run. `sold` true: the position is
 * closed (sold, or nothing was left to sell); false: still held, `reason` names why (the sell lock held by
 * another exit, the routine pause, no sell quote, a ceiling or error message, ...).
 */
export interface FullSellReport {
    sold: boolean | null;
    reason: string | null;
    /** Plan 24-18 Task 6: the outcome's name (handleNonClosingExit's `why`), when the position stayed held. */
    why?: string;
    /** The op holding the wallet when a lock wait ended (wallet-busy). */
    heldBy?: string | null;
    /** The hash of the sell that closed the position, when one did. */
    txHash?: string | null;
}

// Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the fail-open parse helpers that lived here
// (parsePositiveIntEnv, parsePositiveNumberEnv, parsePositiveIntDefault: a malformed value fell back
// to the default, `10abc` read as 10) are retired; every exit setting is read through the one strict
// parser, src/utils/envNumber.ts readEnvNumber, and the boot refuses a bad value (assertEnvNumbers).

/**
 * AUD-TX-003 (OD-17, D-02; AC-24, AC-70): the wallet nonce-lock options of every exit acquisition,
 * chosen in this one place. An anti-rug exit takes the priority lane for each of its acquisitions
 * (its approval and its sell), so it is served ahead of every waiting routine op, and a buy
 * escalation holding the lock yields to it once its attempt can no longer land. Every other reason,
 * and the partial sell (a routine take-profit), waits in the routine lane. An exit's approval and its
 * swap keep their separate acquisitions (each taken and released in turn, never nested). 24-18 adds
 * operator-emergency to the priority branch.
 *
 * AUD-EXIT-014 (OD-45, D-03): `ticket` is the exit run's nonce-lock ticket, passed to every
 * acquisition of that run. Read here, at acquire time: once an anti-rug exit of the same token
 * upgraded the run (ticket.promote()), every later acquisition takes the priority lane with the
 * anti-rug op, and a waiter of the run still queued was already moved there by the promotion.
 */
export function nonceLockOptsForExit(reason: FullSellReason | 'partial-sell', step: 'approve' | 'sell', ticket?: NonceLockTicket): NonceLockOptions {
    // Plan 24-18 Task 6 (AUD-API-004, D-48, D-58 (a)): Emergency Sell All takes the priority lane with its own
    // ops (both in TAKEOVER_ELIGIBLE_OPS), at the same two acquisitions; no outer lock is ever taken around them.
    const base: NonceLockOptions =
        reason === 'anti-rug' || ticket?.promoted === true
            ? { lane: 'priority', op: step === 'approve' ? 'antirug.approve' : 'antirug.sell' }
            : reason === 'operator-emergency'
              ? { lane: 'priority', op: step === 'approve' ? 'operator.emergency-approve' : 'operator.emergency-sell' }
              : { lane: 'routine', op: step === 'approve' ? 'exit.approve' : 'exit.sell' };
    return ticket === undefined ? base : { ...base, ticket };
}

/**
 * Reason-aware PRIVATE-attempt budget (D-FALLBACK-TRIGGER). A rug is happening
 * NOW, so anti-rug burns at most ONE quick private attempt before going public;
 * routine exits (trailing/stop-loss/urgency) escalate privately for
 * MEV_SELL_FALLBACK_ATTEMPTS (default 2) attempts before the public fallback.
 */
export function privateAttemptBudget(reason: FullSellReason): number {
    // Plan 24-18 Task 6 (D-48): Emergency Sell All runs at anti-rug speed (one private attempt).
    if (reason === 'anti-rug' || reason === 'operator-emergency') return 1;
    return readEnvNumber('MEV_SELL_FALLBACK_ATTEMPTS');
}

/**
 * Plan 24-27 Task 1 (AUD-EXIT-045, 24-REVIEW.md IN-13, D-48): the one slippage percent of both Emergency Sell
 * All legs, the private floor (emergencySellFloor) and the public fallback (fallbackSlippagePct): the
 * MEV_SELL_ANTIRUG_SLIPPAGE_PCT setting as set (15 by default; boot refuses a value under 0.01, which would
 * round to 0 bps). Before, the fallback raised it to max(setting, 10, routine), so a setting of 3 gave a 3%
 * private floor and a 10% public one.
 */
export function emergencySlippagePct(): number {
    return readEnvNumber('MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
}

/**
 * Reason-aware public-fallback slippage percent (D-FALLBACK-NO-DOUBLE-SELL §Q3).
 * Routine fallbacks reuse the engine's configured exit slippage (~5%); anti-rug
 * fallbacks WIDEN (default 15%, never below a 10% floor) to maximize landing
 * while liquidity drains. A sandwiched sell beats a stranded position (T-21.2-SANDWICH).
 * Emergency Sell All's fallback uses the same percent as its private floor (emergencySlippagePct, D-48).
 */
export function fallbackSlippagePct(reason: FullSellReason): number {
    // IN-02 (21.2-13): simplified from the opaque
    // `parsePositiveNumberEnv(undefined, slippagePercent || 5)` — with a
    // `undefined` raw that parse ALWAYS returned the fallback, so it read as if it
    // parsed an env var when it did not. This is just the configured exit slippage
    // (defaulting to 5%) written plainly. Plan 27-17: the constant 5 (ROUTINE_SLIPPAGE_PERCENT).
    const routine = ROUTINE_SLIPPAGE_PERCENT;
    // Plan 24-18 Task 6 (D-48): Emergency Sell All's public fallback uses the anti-rug setting too. Plan 24-27
    // (AUD-EXIT-045): as set, the same percent as its private floor, without the anti-rug 10% minimum.
    if (reason === 'operator-emergency') return emergencySlippagePct();
    if (reason !== 'anti-rug') return routine;
    const antiRug = readEnvNumber('MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
    // Never narrower than the 10% mainnet-proven floor (recover-sell-ladys.ts) and
    // never narrower than the routine slippage (anti-rug must bid AT LEAST as wide).
    return Math.max(antiRug, 10, routine);
}

// ---------------------------------------------------------------------------
// Routine sell floors (Phase 24 plan 24-16 Task 1: AUD-EXIT-001, OD-14, D-28; D-59 keeps D-28 as
// written; review L379@0b6e6a0)
//
// Two different quotes are in play. The price PROBE (queryPrice, a fixed small amount) decides
// whether an exit fires. The SELL quote (sellQuoteForFloor, the exact amount being sold) sets the
// floor: every routine private sell (trailing, stop-loss, urgency, partial; V2 and V3) carries
// amountOutMin = floorFromQuote(sell quote, the routine exit slippage in integer basis points),
// rounded down and never above its quote. An anti-rug exit's private sell keeps amountOutMin 0, the
// only path the ruling allows (ANTIRUG_PRIVATE_MIN_OUT). A routine exit with no usable sell quote
// (the quote fails or is 0, or floorFromQuote refuses) builds and sends nothing: it is NOT a failed
// exit (nothing was signed), so it goes through handleNonClosingExit uncounted (24-17 Task 5), never calls markExitFailedHeld, never
// raises exit_failure_count and never engages the routine pause; the position stays held with its
// monitor armed and the next poll evaluates the exit again, however many polls that takes. A streak
// of such polls alerts twice: once at its first poll and once at EXIT_NULL_QUOTE_ALERT_COUNT; a
// usable quote ends the streak (and re-arms both alerts for a later one).
// ---------------------------------------------------------------------------

/**
 * The one private-sell minimum output that is 0: an anti-rug exit's (D-28; the OD-14 fork replay
 * showed the anti-rug sell is what lands while liquidity drains, D-59). No routine sell uses it.
 * Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export const ANTIRUG_PRIVATE_MIN_OUT = 0n;

// ---------------------------------------------------------------------------
// Finding D balance-truth teardown (Phase 21.2 / Plan 21.2-07)
// D-FAILED-EXIT-KEEP-MONITORING + D-BALANCE-IS-TRUTH + D-PERSIST-FAILED-HELD
// ---------------------------------------------------------------------------
//
// THE CAPITAL-SAFETY CROWN JEWEL. The cardinal invariant: a failed exit must
// NEVER strip anti-rug protection from a STILL-HELD position. The old catch
// (pre-21.2-07) treated a FAILED exit like a successful close —
// updateTradeStatus('failed') + clearAllTimersForToken + deleteExitState +
// unsubscribeAntiRug — which stripped rug protection from a still-held position
// (the LADYS evidence: 252,930,777 LADYS confirmed held AFTER the reported
// failure). This corrects a MISapplication of Phase 19 D-TERMINATION (which
// always meant "tear down when the position CLOSES"); it is NOT a reversal.
//
// The fix: on BOTH the success path AND the catch the teardown decision is made
// by a re-fetched on-chain balanceOf (the only signal that did not lie):
//   * balanceOf <= dust (relative to original_token_amount) → GENUINE close →
//     run the normal teardown (updateTradeStatus + clearAllTimersForToken +
//     deleteExitState + unsubscribeAntiRug).
//   * balanceOf > dust → STILL HELD → markExitFailedHeld (status
//     'exit_failed_held' + exit_failure_count++, DB v7 from 21.2-03), do NOT
//     deleteExitState, do NOT unsubscribeAntiRug, and RE-ARM the routine poll
//     timer if it was cleared (the anti-rug path clears it at exitTrigger.ts:222
//     BEFORE the sell). After N=5 consecutive ROUTINE failures, routine retries
//     pause + hard-alert; anti-rug emergency exits ALWAYS bypass the pause.

/** EXIT_ROUTINE_MAX_FAILURES (default 5, at least 1): the bounded-routine-retry ceiling. */
export function routineMaxFailures(): number {
    return readEnvNumber('EXIT_ROUTINE_MAX_FAILURES');
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, D-35, D-06): a wallet nonce-lock error (src/utils/nonceAuthority.ts
 * NonceLockError, recognized by its name) whose code is NONCE_LOCK_WAIT_TIMEOUT or NONCE_LOCK_ABORTED, and
 * nothing else: the lock wait ended before the acquisition's body ran.
 */
export function lockWaitEnded(e: unknown): boolean {
    if (!(e instanceof Error) || e.name !== 'NonceLockError') return false;
    const code = (e as { code?: NonceLockErrorCode }).code;
    return code === 'NONCE_LOCK_WAIT_TIMEOUT' || code === 'NONCE_LOCK_ABORTED';
}

// ---------------------------------------------------------------------------
// Reorged-out sells (Phase 24 plan 24-05, AUD-TX-031, OD-54, D-04; operator rulings
// REORG-REVIEW-01)
//
// A sell of ours that the depth re-check found reorged out did not happen on the canonical chain,
// so its trade row (sell or partial_sell) must not stay in trades, where every money reader
// (src/utils/db.ts getPnL, getTotalExposure, getDailyRealizedLoss, getPnLChartData;
// src/riskManager.ts exposureByChain) counts it as a sale whatever its status. The operator ruled
// (REORG-REVIEW-01, "Remove the row") that the row is removed, its full contents kept in a log line
// and the alert, instead of being marked 'failed' (D-23 keeps 'failed' for buys that never landed);
// this overrides 24-05-PLAN.md's "the sell row it wrote stays and is annotated, never deleted" for
// reorged-out sells. A reorged-out transaction returns to the pool, so the row is removed only once
// the sell can no longer land: a Flashbots bundle once the head is at or past its last target block
// (every block it targets exists), any route once the wallet's nonce was taken by another
// transaction, a public transaction once its swap deadline passed. Until 24-17 adds exit_attempts,
// the log line and the alert are the only record of the attempted sale.
// ---------------------------------------------------------------------------

/** The swap deadline the private and partial sell builders sign, in seconds after the build. */
export const SELL_TX_DEADLINE_SEC = 60;
/** The swap deadline the public-mempool fallback sell signs, in seconds after the build. */
export const PUBLIC_SELL_DEADLINE_SEC = 600;
/** The longest a reorged-out sell is watched (a backstop far above every swap deadline). */
export const SELL_REORG_WATCH_MAX_MS = 60 * 60_000;
