// src/anti-rug/exitTrigger.ts
// Phase 19 / Plan 19-05 — real bridge from the anti-rug detector to
// exitEngine.executeFullSell per ANTIRUG-08.
//
// This module is the SINGLE bridge from the multi-signal AND-chain evaluator
// (Plan 19-04b) to the production sell pipeline. It applies TWO sequential
// gates before invoking executeFullSell:
//
//   1. Dry-run gate (D-LIVE-PER-CHAIN + D-DRY-TELEMETRY): if
//      ctx.chain.antiRug.liveExecute === false (default), log the would-have-
//      sold telemetry + emit the [DRY-RUN] Telegram alert + broadcast
//      'antirug_state_update' with state='would-have-sold' + return false
//      WITHOUT calling executeFullSell. This is the 7-day dry-run mode per
//      D-LIVE-GATE — operator graduates per chain to live by flipping the
//      <CHAIN>_ANTIRUG_LIVE_EXECUTE env + restart.
//      Plan 24-19 Task 10 (AUD-DASH-003, D-45): the detection is also recorded
//      on the server (src/anti-rug/dryRunOutcomes.ts), and its outcome an hour
//      later, for the dashboard's dry-run review.
//
//   2. Circuit-breaker gate (ANTIRUG-09): if isCircuitBreakerTripped(chain)
//      is true, log the suppression + return false WITHOUT calling
//      executeFullSell. The breaker auto-disables anti-rug exits after N
//      triggers in W hours (default 3/1h). Operator manually resets via the
//      dashboard (Plan 19-06).
//
// Live execute path (both gates pass):
//   - clearAllTimersForToken(chain, token) FIRST to eliminate race with the
//     existing exit-engine timers (precedent: force-sell handler in
//     src/api/routes/controls.ts:82-110).
//   - executeFullSell(ctx, dex, tokenAddress, feeTier, 'anti-rug', tradeId,
//     reasonDetail). The new 'anti-rug' reason variant landed in Plan 19-05
//     Task 1a — it threads the elevated gas multiplier per ANTIRUG-08 and
//     fires the [ANTI-RUG EXIT] Telegram alert per D-VIS-LIVE-EXIT.
//   - broadcast 'antirug_state_update' with state='exit-fired'.
//   - incrementCircuitBreaker(ctx, evt) — recorded on BOTH success AND
//     failure paths. A failed exit still consumed a trigger slot: the
//     breaker is a defense against rapid-fire false positives regardless of
//     outcome (see Plan 19-05 PLAN.md Test 12 rationale).
//
// reasonDetail format (consumed by the [ANTI-RUG EXIT] alert + the trades
// row's reasonDetail column): `LP removed {pct}% by {destination}; {Y}%
// sell-sim/reserves slippage` where Y prefers the V3 sell-sim slippage if
// available, falls back to the V2 reserves percent-below, and finally
// reports 'n/a' when neither is set.
//
// References:
//   - .planning/REQUIREMENTS.md ANTIRUG-08, ANTIRUG-09, ANTIRUG-10
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-CONTEXT.md
//       D-LIVE-PER-CHAIN, D-DRY-TELEMETRY, D-VIS-LIVE-EXIT
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md
//       §"src/anti-rug/exitTrigger.ts" (lines 202-278)
//   - src/exitEngine.ts:424-519 — the executeFullSell pipeline this module
//     bridges to.
//   - src/api/routes/controls.ts:51-111 — the force-sell handler precedent
//     for the clearAllTimersForToken-then-executeFullSell sequence.

import type { ChainContext, DexConfig } from '../chain/index.ts';
import type { RugEvaluation, TriggerEvent } from './types.ts';
import { executeFullSell, exitGiveUpMs } from '../exit/exitEngine.ts';
import { positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { clearAllTimersForToken } from '../infra/concurrency/exitManager.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { broadcast } from '../infra/broadcast.ts';
import { logger } from '../infra/logger.ts';
import { isCircuitBreakerTripped, incrementCircuitBreaker } from './circuitBreaker.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { recordDryRunDetection } from './dryRunOutcomes.ts';

const log = logger.child({ module: 'antiRug:exitTrigger' });

/**
 * WR-02 (21.2-13): wall-clock budget that bounds the DIRECT anti-rug
 * executeFullSell call so a stalled bundle.wait()/RPC can never wedge the single
 * Node event loop (T-21.2-HANGSUBMIT, Finding B). Plan 24-27 (AUD-EXIT-032): the same
 * bound the serial-worker watchdog uses, the exit's own ladder bound with WATCHDOG_BUDGET_MS
 * as its floor. Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19,
 * D-22): read through the one strict parser, so `60s` is refused (the boot already
 * refused it, src/bot.ts assertEnvNumbers) instead of being read as 60 ms. The anti-rug exit deliberately stays on the DIRECT path (immediacy: a rug
 * is happening NOW; routing it behind possibly-queued routine exits would delay
 * the most time-critical exit), so the worker watchdog does not cover it — this
 * bound does.
 */
function antiRugBudgetMs(ctx: ChainContext): number {
    // Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the anti-rug exit's own ladder bound, never below
    // WATCHDOG_BUDGET_MS (exitGiveUpMs), so its public fallback is reached after a missed private attempt.
    return exitGiveUpMs(ctx, 'anti-rug');
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Compute the human-readable reasonDetail string passed downstream into
 * executeFullSell and surfaced via the [ANTI-RUG EXIT] Telegram alert plus
 * the trades-row reasonDetail column.
 *
 * Slippage source preference:
 *   1. V3 sell-sim slippage (`sellSimSlippagePct`) when present (V3 path).
 *   2. V2 reserves percent below threshold (`v2ReservePctBelow`) as the V2
 *      fallback.
 *   3. Literal 'n/a' when neither is set (defensive — never expected on the
 *      'unsafe' verdict branch because the multi-signal AND chain requires
 *      one of the two).
 */
function formatReasonDetail(evaluation: RugEvaluation): string {
    // Only the 'allowlisted' / 'unsafe' / 'safe' variants carry `signals`;
    // the 'unknown' variant does not. Guard via `'signals' in evaluation`.
    if (!('signals' in evaluation)) {
        return `Anti-rug verdict='${evaluation.verdict}'`;
    }
    const { signals } = evaluation;
    const slippage = signals.sellSimSlippagePct ?? signals.v2ReservePctBelow ?? 'n/a';
    return `LP removed ${signals.lpRemovedPct}% by ${signals.destination}; ${slippage}% sell-sim/reserves slippage`;
}

/**
 * Build the TriggerEvent payload for the circuit-breaker ring buffer + the
 * dashboard 'antirug_state_update' broadcast.
 */
function makeTriggerEvent(
    chain: string,
    tokenAddress: string,
    pairAddress: string,
    evaluation: RugEvaluation,
    outcome: string,
    rugEventId?: string,
): TriggerEvent {
    const signals =
        'signals' in evaluation
            ? evaluation.signals
            : {
                  // Default fail-closed shape if the verdict variant lacks signals
                  // (e.g. 'unknown'); we should never reach this code path but a
                  // type-safe default keeps callers honest.
                  lpRemovedPct: 0,
                  destination: '0x0000000000000000000000000000000000000000',
                  allowlistHit: 'unknown' as const,
                  sellSimSlippagePct: null,
                  v2ReservePctBelow: null,
              };
    return {
        token: tokenAddress,
        pair: pairAddress,
        destination: signals.destination,
        signals,
        outcome,
        timestamp: Date.now(),
        chain,
        ...(rugEventId !== undefined ? { rugEventId } : {}),
    };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Dispatch the anti-rug exit after the multi-signal AND chain emits an
 * 'unsafe' verdict and the confirm-after-N-blocks gate (Plan 19-04b) has
 * elapsed.
 *
 * @param ctx          ChainContext (carries antiRug.liveExecute + chain.name).
 * @param dex          DexConfig the position was opened against.
 * @param tokenAddress Token being exited.
 * @param feeTier      V3 fee tier (null for V2).
 * @param position     The position to exit: its trades row, or its buy intent while that row
 *                     cannot be written (plan 24-10, AUD-BUY-002).
 * @param evaluation   RugEvaluation that triggered (carries the signals
 *                     surfaced into reasonDetail + the dashboard broadcast).
 * @returns true if a live exit was fired and executeFullSell returned true;
 *          false on dry-run gate, CB gate, or executeFullSell failure.
 */
export async function triggerAntiRugExit(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    position: PositionRef,
    evaluation: RugEvaluation,
    opts: AntiRugDispatchOptions = {},
): Promise<boolean> {
    return (await dispatchAntiRugExit(ctx, dex, tokenAddress, feeTier, position, evaluation, opts)) === 'sold';
}

/**
 * Plan 24-19 Task 2 (AUD-ANTIRUG-004, D-40): how one anti-rug dispatch ended. 'failed' (the sell
 * returned false, threw or overran its budget, the position still held) is the one outcome the
 * detector retries on a later block; 'dry-run' and 'breaker-tripped' are deliberate non-sells.
 */
export type AntiRugDispatchOutcome = 'sold' | 'failed' | 'dry-run' | 'breaker-tripped';

/**
 * What the detector passes with a dispatch. Plan 24-19 Task 10 (AUD-DASH-003, D-45): `pool` and `eventBlock`
 * (the pool and the block of the rug event) go into the dry-run evidence row.
 */
export interface AntiRugDispatchOptions {
    baselineSource?: 'stored' | 'memory';
    rugEventId?: string;
    pool?: string;
    eventBlock?: number;
}

/** triggerAntiRugExit with the outcome told apart (see AntiRugDispatchOutcome). */
export async function dispatchAntiRugExit(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    position: PositionRef,
    evaluation: RugEvaluation,
    opts: AntiRugDispatchOptions = {},
): Promise<AntiRugDispatchOutcome> {
    // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): a trade position logs and broadcasts its
    // tradeId as before; an intent position (no trades row yet) logs tradeId null with its intentId
    // and position key, and its dispatch line names the in-memory baseline it was judged against.
    const ids = positionLogFields(position);
    const intentFields = position.kind === 'intent' ? { position: positionKey(position), baselineSource: opts.baselineSource ?? 'memory' } : {};
    const chain = ctx.chain.name;
    // Plan 24-24 Task 6 (AUD-ANTIRUG-036, IN-15): the trigger's pair is the registered pair or pool the
    // detector passes (was: signals.destination, where the removed liquidity went); '0x' when a caller
    // passes none. The destination goes into the trigger as its own field (makeTriggerEvent).
    const pairAddress = opts.pool ?? '0x';
    const liveExecute = ctx.chain.antiRug.liveExecute;

    // -------------------------------------------------------------------
    // GATE 1 — Dry-run (D-LIVE-PER-CHAIN + D-DRY-TELEMETRY)
    // -------------------------------------------------------------------
    if (!liveExecute) {
        log.info(
            {
                chain,
                ...ids,
                token: tokenAddress,
                feeTier,
                verdict: evaluation.verdict,
                signals: 'signals' in evaluation ? evaluation.signals : undefined,
                op: 'antirug.dry-run.would-have-sold',
            },
            '[DRY-RUN] Anti-rug exit would have fired — liveExecute disabled',
        );

        // [DRY-RUN] Telegram alert per D-DRY-TELEMETRY phrasing.
        const reasonDetail = formatReasonDetail(evaluation);
        // Plan 24-17 Task 4 (AUD-EXIT-021, D-33): not awaited (contained by its catch).
        void sendCtxAlert(ctx, `*[DRY-RUN] Anti-rug would-have-sold:* \`${tokenAddress}\`\nChain: ${ctx.chain.displayName}\nSignals: ${reasonDetail}`).catch(
            (err: unknown) => {
                log.warn({ err, chain, op: 'antirug.dry-run.alert-failed' }, 'Dry-run alert failed');
            },
        );

        // Dashboard push per UI-SPEC §"Realtime Push Contract".
        // CR-06: send `undefined` (omit field) for the unknown-verdict
        // path instead of literal `null`. Frontend type allows both, but
        // omitting is cleaner — `useWebSocket` normalises either to
        // undefined before storing on Position.
        broadcast('antirug_state_update', {
            ...ids,
            chain,
            state: 'would-have-sold',
            lastEventTs: Date.now(),
            lastSignals: 'signals' in evaluation ? evaluation.signals : undefined,
        });

        // Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the detection is recorded on the server (one row per
        // rug event, with its signals, verdict and the probe price now), so the dashboard's dry-run review survives
        // restarts and closed tabs, and the outcome job later measures what happened. Never throws.
        await recordDryRunDetection(ctx, {
            dex,
            tokenAddress,
            feeTier,
            position,
            pool: opts.pool ?? null,
            block: opts.eventBlock ?? null,
            rugEventId: opts.rugEventId ?? null,
            evaluation,
        });

        return 'dry-run';
    }

    // -------------------------------------------------------------------
    // GATE 2 — Circuit breaker (ANTIRUG-09)
    // -------------------------------------------------------------------
    if (isCircuitBreakerTripped(chain)) {
        log.fatal(
            {
                chain,
                ...ids,
                token: tokenAddress,
                op: 'antirug.cb-tripped.exit-suppressed',
            },
            'Anti-rug exit suppressed — circuit breaker tripped',
        );
        return 'breaker-tripped';
    }

    // -------------------------------------------------------------------
    // LIVE EXECUTE PATH
    // -------------------------------------------------------------------
    // (a) Clear all timers for this token FIRST — eliminates the race with
    // the existing exit-engine poll-loop (precedent: src/api/routes/controls.ts
    // force-sell handler lines 82-110).
    clearAllTimersForToken(chain, tokenAddress);

    const reasonDetail = formatReasonDetail(evaluation);
    log.info(
        {
            chain,
            ...ids,
            token: tokenAddress,
            feeTier,
            verdict: evaluation.verdict,
            ...intentFields,
            rugEventId: opts.rugEventId,
            op: 'antirug.exit.dispatch',
        },
        'Anti-rug exit dispatched to executeFullSell',
    );

    // (b) Bridge to executeFullSell with reason='anti-rug', WALL-CLOCK-BOUNDED
    // (WR-02 / Finding B). The direct path gives the rug exit immediacy, but a
    // stalled bundle.wait()/RPC must NEVER wedge the single event loop — so the
    // call races a budget timer (WATCHDOG_BUDGET_MS). On overrun we FREE the
    // awaiting path (the underlying ethers call cannot be cancelled — #4122 — but
    // freeing the loop is the lever we need) and treat it as a FAILED exit:
    // returns false, the position stays held + monitored (21.2-07
    // D-FAILED-EXIT-KEEP-MONITORING) and retries on a later poll/anti-rug cycle.
    // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): one AbortController per dispatched exit. The
    // budget timer aborts it at the instant it fires, and the exit passes its signal to every wallet
    // nonce-lock acquire it makes, so an exit abandoned by this watchdog is removed from the lock
    // queue at once and never signs later (before this, the abandoned executeFullSell stayed queued
    // and sold whenever the lock came free).
    const abort = new AbortController();
    const budgetMs = antiRugBudgetMs(ctx);
    let success: boolean;
    try {
        success = await withTimeout(
            () => executeFullSell(ctx, dex, tokenAddress, feeTier, 'anti-rug', position, reasonDetail, { signal: abort.signal }),
            budgetMs,
            `anti-rug executeFullSell ${tokenAddress}`,
            { abort },
        );
    } catch (err) {
        // withTimeout rejects with a real Error on overrun (NEVER a bare string).
        // A genuine throw from executeFullSell also lands here — both are a failed
        // exit for circuit-breaker accounting (a consumed trigger slot) and leave
        // the position held + monitored.
        success = false;
        log.error(
            {
                chain,
                ...ids,
                token: tokenAddress,
                budgetMs: budgetMs,
                err: err instanceof Error ? err.message : String(err),
                op: 'antirug.exit.bounded-abort',
            },
            'Anti-rug exit exceeded the wall-clock budget (or threw) — freeing the loop; ' +
                'position stays held + monitored and will retry (anti-rug always still fires)',
        );
        // Plan 24-17 Task 4 (AUD-EXIT-021, D-33): the watchdog never awaits its alert (contained by its catch).
        void sendCtxAlert(
            ctx,
            `*[ANTI-RUG EXIT] Watchdog abort:* exit for \`${tokenAddress}\` exceeded ${budgetMs}ms ` +
                '(or failed). Bot stays alive; the position is still held + monitored and will retry. ' +
                'Check RPC/relay health.',
        ).catch((alertErr: unknown) => {
            log.warn({ err: alertErr, chain, op: 'antirug.exit.bounded-abort.alert-failed' }, 'Bounded-abort alert failed');
        });
    }

    // (c) Broadcast exit-fired update for the dashboard.
    // CR-06: `success` is now declared on the frontend
    // AntiRugStateUpdate type so the value reaches the dashboard.
    // `lastSignals: undefined` (omitted) for the unknown-verdict path
    // instead of literal `null`.
    broadcast('antirug_state_update', {
        ...ids,
        chain,
        state: 'exit-fired',
        lastEventTs: Date.now(),
        lastSignals: 'signals' in evaluation ? evaluation.signals : undefined,
        success,
    });

    // (d) Record toward the circuit breaker on BOTH success AND failure.
    // A failed exit still consumed a trigger slot — the breaker protects
    // against rapid-fire false positives regardless of outcome (Test 12).
    const outcome = success ? 'exit-fired-success' : 'exit-fired-failure';
    incrementCircuitBreaker(ctx, makeTriggerEvent(chain, tokenAddress, pairAddress, evaluation, outcome, opts.rugEventId));

    return success ? 'sold' : 'failed';
}
