// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { ethers, Contract } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { registerExitMonitor } from '../infra/concurrency/exitManager.ts';
import { upsertExitState, rebaselineExitState, getExitState } from '../infra/db/index.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { asTradeId, positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { bindExitMonitorArm } from './monitorArm.ts';
import { type PartialTier, exitConfig } from './config.ts';
import { probeAmountFor, probePricePerToken, boundedProbePrice } from './pricing.ts';
import {
    type ExitStateData,
    type ExitStateRow,
    VolatilityTracker,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    stateRef,
    serializeExitState,
    deserializeExitState,
} from './strategyMath.ts';
import { liveExitStates, monitorClosed, persistMonitorState } from './liveState.ts';
import { probeQuoteNull, probeQuoteOk } from './sellFloor.ts';
import { readProbeDecimals, usableBaseline } from './positionMemory.ts';
import { executePartialSell } from './partialSell.ts';
import { enqueueExit } from './worker.ts';

// Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the position reference every exit link
// carries (its trades row, or its buy intent while that row cannot be written).
export { asTradeId, positionKey, type PositionRef } from '../chain/positionRef.ts';
export {
    isOperatorSellReason,
    nonceLockOptsForExit,
    privateAttemptBudget,
    emergencySlippagePct,
    fallbackSlippagePct,
    ANTIRUG_PRIVATE_MIN_OUT,
} from './sellPolicy.ts';
export type { FullSellReason, FullSellReport } from './sellPolicy.ts';
export { tierTargetKey, parsePartialSellTargets, buildExitConfig, exitConfig } from './config.ts';
export type { PartialTier, ExitConfig } from './config.ts';
export { queryPrice, probeAmountFor, probePricePerToken } from './pricing.ts';
export { privateSellSignedHook, fallbackSellSignedHook, ExitAttemptRecorder } from './attemptRecorder.ts';
export type { AttemptSigned } from './attemptRecorder.ts';
export {
    VolatilityTracker,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    stateRef,
    serializeExitState,
    deserializeExitState,
} from './strategyMath.ts';
export type { ExitStateData, ExitStateRow } from './strategyMath.ts';
export { buildV2SellTx, buildV3SellTx, ExitPreemptedByAntiRug, exitLegForReason, ensureApproval, submitPrivateSell } from './sellTx.ts';
export type { ExitSettleOpts, PrivateSellUpgrade } from './sellTx.ts';
export { registerIntentPosition, liveExitState } from './liveState.ts';
export type { IntentSellRecord } from './liveState.ts';
export { restoreHeldAfterReorg } from './reorg.ts';
export { sellQuoteForFloor, routineSellFloor, emergencySellFloor } from './sellFloor.ts';
export type { SellQuotePosition, RoutineFloor } from './sellFloor.ts';
export { isRoutinePaused, _positionMemoryForTesting, _resetRoutinePauseForTesting, rebindExitPosition, stopMonitoringReorgedBuy } from './positionMemory.ts';
export type { NonClosingReason } from './nonClosing.ts';
export { decideExitAttempt, watchExitAttempt, reconcileExitAttempts } from './attempts.ts';
export { exitGiveUpMs, executeFullSell } from './fullSell.ts';
export { executePartialSell } from './partialSell.ts';
export { enqueueExit, _setSellExecutorForTesting, setExitWorkerWatchdog, _setExitWatchdogForTesting, _resetExitWorkerForTesting } from './worker.ts';
export type { ExitReason, ExitWorkItem, ExitWatchdog } from './worker.ts';

/**
 * Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): a position whose state carries no stored probe (an
 * exit_state row written before schema 13) is re-armed UNBASELINED (D-29): its old entry price and
 * high-water mark were measured with an unknown probe in another unit, so they are dropped, with the
 * trailing activation and the volatility samples; a new probe (one-thousandth of the original token
 * amount) is set and the next good quote is the new baseline. The row is rewritten in place and ONE
 * alert names the token. Completed partial tiers are kept.
 */
/**
 * Plan 24-17 Task 9 (AUD-EXIT-025, OD-42, D-36): a resumed position whose completed-tier record predates
 * schema 14 (tiers_legacy): its partial take-profit sells are suspended until it closes; one alert at
 * resume says so in plain words, with the manual route. Stop-loss, trailing, urgency and anti-rug run.
 */
function legacyTiersSuspended(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(stateRef(state)), legacyTierList: state.legacyTierList, op: 'exit.tiers.legacy-suspended' },
        'Partial take-profit sells suspended: the completed-tier record predates the upgrade and cannot be matched to target values',
    );
    alertNoWait(
        ctx,
        `\`${tokenAddress}\` on ${ctx.chain.name}: partial take-profit sells are suspended because its completed-tier record from before this upgrade cannot be matched to target values; ` +
            `stop-loss, trailing, urgency and anti-rug still protect it; to take partial profit, sell from the dashboard (single sell); the suspension ends when the position closes`,
    );
}

function rebaselineLegacyState(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
    const ref = stateRef(state);
    state.entryPrice = null;
    state.highWaterMark = null;
    state.trailingActivated = false;
    state.volatilityTracker = new VolatilityTracker();
    state.probeAmountRaw = probeAmountFor(state.originalTokenAmount);
    delete state.tokenDecimals;
    if (ref.kind === 'trade') rebaselineExitState.run({ tradeId: ref.tradeId, probeAmountRaw: state.probeAmountRaw.toString() });
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(ref), probeAmountRaw: state.probeAmountRaw.toString(), op: 'exit.monitor.legacy-rebaselined' },
        'Exit state from before the Phase 24 price fix: re-armed unbaselined with a stored probe; stop-loss and trailing start at the next good quote',
    );
    alertNoWait(ctx, `${tokenAddress}: stop-loss history reset after the Phase 24 price fix; new baseline at the next good quote`);
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): one poll cycle at a time per position. A tick that
 * comes while the previous cycle of the same position is still running is skipped (logged at debug,
 * op exit.poll.skipped-in-flight), so a slow quote or sell decision can never stack overlapping cycles
 * on the one shared state.
 */
function pollTick(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
    clear: () => void,
): () => Promise<void> {
    let inFlight = false;
    return async () => {
        if (inFlight) {
            ctx.log.debug(
                { token: tokenAddress, ...positionLogFields(stateRef(state)), op: 'exit.poll.skipped-in-flight' },
                'Exit poll tick skipped: the previous cycle is still running',
            );
            return;
        }
        inFlight = true;
        try {
            // EXIT-LIVE-01: budget-vs-actual poll telemetry. The engine runs ONE setInterval PER open
            // position, so each cycle evaluates exactly one position → positions:1. `overruns` (plural —
            // locked CONTEXT schema) is durationMs > the configured pollIntervalMs budget.
            const t0 = performance.now();
            const result = await pollExitStrategy(ctx, dex, tokenAddress, feeTier, buyAmountWei, state);
            const durationMs = performance.now() - t0;
            ctx.log.info(
                {
                    op: 'exit.poll.cycle',
                    token: tokenAddress,
                    positions: 1,
                    durationMs,
                    budgetMs: exitConfig.pollIntervalMs,
                    overruns: durationMs > exitConfig.pollIntervalMs,
                },
                'Exit poll cycle',
            );
            // Finding C: a trigger ENQUEUES on the serial worker and returns 'continue', so the interval
            // stays armed; it is cleared only on a genuine close (the 'exited' seam).
            if (result === 'exited') clear();
        } catch (e) {
            ctx.log.error({ err: e, token: tokenAddress }, 'Exit engine poll error');
        } finally {
            inFlight = false;
        }
    };
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): with no usable price this poll, the urgency exit still
 * fires on schedule (its sell's floor comes from the separate held-amount sell quote, D-28; with that
 * unusable too, 24-16's no-floor outcome applies). Returns whether it was enqueued.
 */
function urgencyWithoutPrice(ctx: ChainContext, dex: DexConfig, tokenAddress: string, feeTier: number | null, state: ExitStateData): boolean {
    if (computeUrgencyMultiplier(state.urgencyStartTs, Date.now()) > 0) return false;
    const detail = 'Urgency market sell at 30min deadline | no usable price quote';
    ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
    enqueueExit({ ctx, dex, tokenAddress, feeTier, ref: stateRef(state), reason: 'urgency-market-sell', reasonDetail: detail, monitor: state });
    return true;
}

registerSingleton('exitEngine', import.meta.filename, EPOCH);

// ---------------------------------------------------------------------------
// dispatchPartialSell — NON-BLOCKING partial-sell dispatch (Phase 21.2-13 / WR-06)
// ---------------------------------------------------------------------------
//
// WR-06: executePartialSell was `await`ed INLINE on the poll tick. It calls
// sendTxWithRetry → submitWithReconciliation, which polls a bounded confirm window
// (default 45s) PER attempt, so a partial-sell trigger BLOCKED that position's
// poll cycle (and serialized on withNonceLock) for tens of seconds — reintroducing
// the overruns:true poll-loop starvation Finding C removed, for partial sells.
//
// THE FIX (mirrors the full-sell triggers' enqueue-and-return): the poll tick
// calls this and RETURNS 'continue' immediately — it never awaits the confirm
// window inline. executePartialSell runs OFF the poll critical path. Its OWN
// guarantees are unchanged and make this safe:
//   * the per-token sell lock (tryAcquireSellLock, acquired at entry / released in
//     finally) is held for the whole submit, so a later poll tick that re-detects
//     the same unfilled tier is SKIPPED while this is in flight (no duplicate
//     partial; no re-entrant self-sell).
//   * it clamps to the RE-FETCHED on-chain balance (sell only what is held) and
//     nonce-locks the submit (D-NONCE-AUTHORITY-ALL).
//   * on success it mutates the SHARED state.completedTierIndices + records the
//     trade row; the next poll tick persists the updated tiers (and stops
//     re-detecting them). On failure it leaves the position OPEN (Pitfall 6).
//
// The detached promise is given a `.catch` so a rejection can never become an
// unhandled-rejection that crashes the process (the awaited path inside already
// try/catches; this is belt-and-suspenders for the detach boundary).
export function dispatchPartialSell(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    sellAmount: bigint,
    tiers: { tier: PartialTier; index: number }[],
    state: ExitStateData,
    currentMultiple: number,
): void {
    void executePartialSell(ctx, dex, tokenAddress, feeTier, sellAmount, tiers, state, currentMultiple)
        .then((success) => {
            if (success) {
                ctx.log.info(
                    {
                        token: tokenAddress,
                        tiers: tiers.map((t) => `${t.tier.multiple}x`).join(','),
                        priceMultiple: currentMultiple.toFixed(2),
                        op: 'exit.partial.dispatched.completed',
                    },
                    'Partial sell completed (off the poll tick)',
                );
                // Persist the tier completions the partial mutated onto `state` so a
                // restart resumes with them recorded (the poll tick that fired this
                // already returned; persist here on completion). An intent-identity
                // position has no exit_state row (plan 24-10).
                persistMonitorState(state);
            }
        })
        .catch((e: unknown) => {
            ctx.log.error(
                { err: e, token: tokenAddress, op: 'exit.partial.dispatched.error' },
                'Detached partial sell rejected (position left open, will retry next cycle)',
            );
        });
}

/**
 * Format detailed exit reason for Telegram notification.
 * Per D-26: includes strategy context.
 */
export function formatExitReason(
    reason: string,
    ctx: { entryPrice: number; highWaterMark: number; currentPrice: number; priceMultiple: number; effectivePct?: number },
): string {
    const pnlPct = (((ctx.currentPrice - ctx.entryPrice) / ctx.entryPrice) * 100).toFixed(1);
    const sign = ctx.currentPrice >= ctx.entryPrice ? '+' : '';

    switch (reason) {
        case 'trailing-stop': {
            const pullback = (((ctx.highWaterMark - ctx.currentPrice) / ctx.highWaterMark) * 100).toFixed(1);
            return `Trailing stop: peak ${ctx.highWaterMark.toFixed(0)}, pullback ${pullback}% (threshold ${ctx.effectivePct?.toFixed(1)}%) | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        }
        case 'stop-loss':
            return `Fixed stop-loss at ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        case 'urgency-market-sell':
            return `Urgency market sell at 30min deadline | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        default:
            return `Exit: ${reason} at ${ctx.priceMultiple.toFixed(2)}x`;
    }
}

// ---------------------------------------------------------------------------
// Unified Poll Loop & Entry Points
// ---------------------------------------------------------------------------

/**
 * Single poll cycle for a position. Evaluates all 4 exit behaviors in deterministic order:
 * 1. Query price
 * 2. Update high-water mark + volatility tracker
 * 3. Check partial sell tiers (D-06 through D-11)
 * 4. Compute effective trailing stop % (volatility + urgency)
 * 5. Check trailing stop trigger (D-01 through D-05)
 * 6. Below 2x: fixed stop-loss check
 * 7. Urgency hard exit at 30 minutes (D-16 through D-20)
 * 8. Persist state to DB
 *
 * This is called every 5 seconds per position (D-04).
 */
function intentLogFields(state: ExitStateData): { position?: string; intentId?: number } {
    // Plan 24-10: an intent-identity position names itself on its trigger lines; a trade position's
    // lines are unchanged.
    const ref = stateRef(state);
    return ref.kind === 'intent' ? { position: positionKey(ref), intentId: ref.intentId } : {};
}

async function pollExitStrategy(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
    state: ExitStateData,
): Promise<'continue' | 'exited'> {
    // Step 1: Query price. Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): WETH wei per whole token from
    // the position's stored probe (one-thousandth of the held raw balance at arming) and decimals. Task 3
    // (AUD-EXIT-015, D-30): never the buy amount; a state with no stored probe is re-baselined first.
    void buyAmountWei;
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a closed position's monitor does nothing ('exited' clears its timer).
    if (monitorClosed(state)) return 'exited';
    const ref = stateRef(state);
    if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
    const baselined = state.entryPrice !== null && state.highWaterMark !== null;
    const probe = state.probeAmountRaw ?? probeAmountFor(state.originalTokenAmount);
    const decimals = state.tokenDecimals ?? (await readProbeDecimals(ctx, tokenAddress, ref));
    if (state.probeAmountRaw !== undefined && state.tokenDecimals === undefined && decimals !== null) {
        state.tokenDecimals = decimals;
        persistMonitorState(state);
    }
    // Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): the quote is bounded by RPC_TIMEOUT_MS; a timeout is a
    // null quote (it counts toward the D-29 streak), so a slow RPC never holds the poll for ethers' 300 s.
    const quoted = decimals === null ? null : await boundedProbePrice(ctx, dex, tokenAddress, feeTier, probe, decimals, ref);
    // AUD-EXIT-023: the position was closed while this poll awaited its reads: nothing more (no trigger, no
    // partial sell, no exit_state write for the closed trade).
    if (monitorClosed(state)) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.poll.closed-skip' },
            'Exit poll ended: the position was closed while the poll was in flight',
        );
        return 'exited';
    }
    // A NaN or Infinity price is no price (D-30); before the baseline, a 0 is not one either.
    const currentPrice = quoted !== null && Number.isFinite(quoted) && (baselined || quoted > 0) ? quoted : null;
    if (currentPrice === null) {
        if (quoted !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(quoted), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        // Plan 24-17 Task 1 (AUD-EXIT-002, D-29): counted toward the null-quote streak alert. Task 2
        // (D-30): the urgency exit still fires on schedule without a price.
        await probeQuoteNull(ctx, tokenAddress, ref, baselined);
        urgencyWithoutPrice(ctx, dex, tokenAddress, feeTier, state);
        return 'continue';
    }
    probeQuoteOk(ctx, tokenAddress, ref);

    // Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): an unbaselined monitor takes its baseline from the
    // first good quote (entry price and high-water mark both that price), persisted at once; the
    // urgency window keeps counting from the buy (urgencyStartTs is never moved).
    if (state.entryPrice === null || state.highWaterMark === null) {
        state.entryPrice = currentPrice;
        state.highWaterMark = currentPrice;
        persistMonitorState(state);
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(stateRef(state)), entryPrice: currentPrice.toFixed(0), op: 'exit.monitor.baselined' },
            'Exit monitor baselined at the first good price quote',
        );
    }
    const entryPrice = state.entryPrice;
    const priceMultiple = currentPrice / entryPrice;

    // Step 2: Update high-water mark (D-02) and volatility tracker (D-15)
    if (currentPrice > state.highWaterMark) {
        state.highWaterMark = currentPrice;
    }
    const highWaterMark = state.highWaterMark;
    state.volatilityTracker.addSample(currentPrice);

    // Step 3: Detect partial sell tiers (D-06 through D-11). WR-06: the partial
    // submit runs OFF the poll critical path (dispatchPartialSell, never awaited
    // inline). NF-02: only DETECT here and DEFER the dispatch to the END of the
    // tick (after the full-exit checks). Each full-exit trigger (trailing/stop/
    // urgency) ENQUEUES + returns 'continue' BEFORE the deferred dispatch, so a
    // same-tick full exit PREEMPTS the partial (a full exit makes the partial moot
    // — it must not be silently no-op'd by the partial holding the per-token
    // sell-lock, which was the prior same-tick behavior).
    let pendingPartial: { sellAmount: bigint; unfilledTiers: { tier: PartialTier; index: number }[] } | null = null;
    if (exitConfig.partialSellTiers.length > 0) {
        // Plan 24-17 Task 9 (AUD-EXIT-025, D-36): a legacy tier row's partial-tier sells are suspended.
        const unfilledTiers = state.tiersLegacy === true ? [] : getUnfilledTiers(exitConfig.partialSellTiers, state.completedTierIndices, priceMultiple);
        if (unfilledTiers.length > 0) {
            // D-08: combine all missed tiers into a single transaction.
            pendingPartial = {
                sellAmount: calculatePartialSellAmount(state.originalTokenAmount, unfilledTiers),
                unfilledTiers,
            };
        }
    }

    // Step 4: Compute effective trailing stop %
    const volMultiplier = state.volatilityTracker.getMultiplier();
    const urgencyMult = computeUrgencyMultiplier(state.urgencyStartTs, Date.now());
    const effectivePct = computeEffectiveTrailingPct(exitConfig.trailingStopPct, volMultiplier, urgencyMult);

    // Step 5: Check trailing stop (only active at >= 2x per D-01)
    if (state.trailingActivated) {
        const triggerPrice = highWaterMark * (1 - effectivePct / 100);
        if (currentPrice <= triggerPrice) {
            const detail = formatExitReason('trailing-stop', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
                effectivePct,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.trailing-stop' }, 'Trailing stop triggered');
            // Finding C: ENQUEUE + return immediately — never await the sell on
            // the poll critical path. The serial ExitWorker drains it (priority
            // anti-rug>urgency=stop-loss>trailing) one nonce-locked sell at a
            // time; the per-position lock skips a duplicate enqueue if this
            // position is already queued/in-flight. We return 'continue' (NOT
            // 'exited') so the interval stays armed — the position keeps polling
            // until a GENUINE close tears it down (worker/teardown, 21.2-07).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'trailing-stop',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    } else if (priceMultiple >= 2.0) {
        // D-01: Activate trailing stop at 2x
        state.trailingActivated = true;
        ctx.log.info({ token: tokenAddress, priceMultiple: priceMultiple.toFixed(2), op: 'exit.trailing.activated' }, 'Trailing stop activated at 2x');
    }

    // Step 6: Below 2x: fixed stop-loss (D-01)
    if (!state.trailingActivated) {
        const fixedStopPrice = entryPrice * (1 - exitConfig.stopLossPct / 100);
        if (currentPrice <= fixedStopPrice) {
            const detail = formatExitReason('stop-loss', {
                entryPrice: entryPrice,
                highWaterMark: highWaterMark,
                currentPrice,
                priceMultiple,
            });
            ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.stop-loss' }, 'Fixed stop-loss triggered');
            // Finding C: enqueue + return 'continue' (see trailing-stop note).
            enqueueExit({
                ctx,
                dex,
                tokenAddress,
                feeTier,
                ref: stateRef(state),
                reason: 'stop-loss',
                reasonDetail: detail,
                monitor: state,
            });
            return 'continue';
        }
    }

    // Step 7: Urgency hard exit at 30 minutes (D-17, D-20)
    if (urgencyMult <= 0.0) {
        const detail = formatExitReason('urgency-market-sell', {
            entryPrice: entryPrice,
            highWaterMark: highWaterMark,
            currentPrice,
            priceMultiple,
        });
        ctx.log.info({ token: tokenAddress, detail, ...intentLogFields(state), op: 'exit.trigger.urgency' }, 'Urgency hard exit at 30min deadline');
        // Finding C: enqueue + return 'continue' (see trailing-stop note).
        enqueueExit({
            ctx,
            dex,
            tokenAddress,
            feeTier,
            ref: stateRef(state),
            reason: 'urgency-market-sell',
            reasonDetail: detail,
            monitor: state,
        });
        return 'continue';
    }

    // NF-02: dispatch the partial NOW — reaching here means NO full exit fired this
    // tick (each full-exit trigger returns 'continue' on fire), so the partial is
    // not preempted. Runs OFF the poll critical path (WR-06); the per-token
    // sell-lock still prevents a duplicate partial while one is in flight.
    if (pendingPartial) {
        dispatchPartialSell(ctx, dex, tokenAddress, feeTier, pendingPartial.sellAmount, pendingPartial.unfilledTiers, state, priceMultiple);
    }

    // Step 8: Persist state to DB for restart resilience (D-23). An intent-identity position keeps its
    // state in memory only (plan 24-10: exit_state references trades(id)); it is seeded into exit_state
    // when the position is rebound to its trade row.
    persistMonitorState(state);

    ctx.log.debug(
        {
            token: tokenAddress,
            priceMultiple: priceMultiple.toFixed(3),
            hwm: highWaterMark.toFixed(0),
            trailing: state.trailingActivated,
            effectivePct: effectivePct.toFixed(1),
            volMult: volMultiplier.toFixed(2),
            urgencyMult: urgencyMult.toFixed(3),
        },
        'Exit engine tick',
    );

    return 'continue';
}

/**
 * Start unified exit monitoring for a position. Creates a single 5s setInterval
 * that handles all 4 exit behaviors (D-21). Replaces the 3 separate monitor calls
 * (monitorStopLoss + monitorTakeProfit + scheduleTimedSell) and their V3 variants.
 *
 * @param ctx - Chain context (provider, wallet, chain config)
 * @param dex - DEX config (V2 or V3 discriminated union)
 * @param tokenAddress - Token contract address
 * @param feeTier - V3 fee tier (null for V2)
 * @param buyAmountNative - Amount spent to buy (native currency string, e.g. '0.01')
 * @param tradeId - Trade row ID from DB for exit_state linkage
 * @param originalTokenAmount - Token amount received from buy (BigInt)
 * @param sellTaxBps - Plan 24-16 Task 1 (AUD-EXIT-001, D-28): the sell tax the buy's honeypot verdict
 *   measured (bps), carried on the position for its net-of-tax V2 sell floor; omitted when none
 */
export async function startExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
    originalTokenAmount: bigint,
    sellTaxBps?: number,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): a trade reference behaves exactly as before; an intent
    // reference (a landed buy whose trades row cannot be written yet) keeps its state in memory and
    // writes no exit_state row (it references trades(id)).
    const tradeId = asTradeId(ref) ?? 0;

    // Query initial price for entry_price baseline. Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): a
    // failed first quote no longer leaves the position unmonitored. The monitor is armed UNBASELINED
    // (entry price and high-water mark null, saved as NULL), its interval starts, stop-loss and trailing
    // wait for the first good quote, which sets the baseline, the urgency exit counts from now (the
    // buy), and EXIT_NULL_QUOTE_ALERT_COUNT consecutive null quotes (this one included) send one alert.
    // Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price is WETH wei per whole token from a probe of
    // one-thousandth of the held raw balance, with the token's decimals read once; both are kept with
    // the entry. A 0, NaN or Infinity probe price is rejected (unbaselined, re-probed next poll).
    const probeAmountRaw = probeAmountFor(originalTokenAmount);
    const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
    const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
    const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
    if (entryPrice === null) {
        if (entryQuote !== null) {
            ctx.log.warn(
                { token: tokenAddress, ...positionLogFields(ref), price: String(entryQuote), op: 'exit.baseline.rejected' },
                'Probe price rejected (0 or not finite): no baseline yet, re-probing next poll',
            );
        }
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
            'Exit monitor armed UNBASELINED: the first price quote failed; stop-loss and trailing start at the first good quote',
        );
        await probeQuoteNull(ctx, tokenAddress, ref, false);
    } else {
        probeQuoteOk(ctx, tokenAddress, ref);
    }

    // Build initial state
    const state: ExitStateData = {
        tradeId,
        ...(ref.kind === 'intent' ? { ref } : {}),
        entryPrice,
        highWaterMark: entryPrice,
        trailingActivated: false,
        completedTierIndices: new Set(),
        originalTokenAmount,
        urgencyStartTs: Date.now(),
        volatilityTracker: new VolatilityTracker(),
        ...(sellTaxBps !== undefined ? { sellTaxBps } : {}),
        probeAmountRaw,
        ...(tokenDecimals !== null ? { tokenDecimals } : {}),
    };

    // Seed volatility tracker with first sample (an unbaselined monitor's first sample is its first good quote)
    if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);

    // Persist initial state (D-23); an intent-identity state stays in memory.
    if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));
    liveExitStates.set(positionKey(ref), state);

    ctx.log.info(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            entryPrice: entryPrice === null ? null : entryPrice.toFixed(0),
            dex: dex.name,
            feeTier,
            pollMs: exitConfig.pollIntervalMs,
            trailingStopPct: exitConfig.trailingStopPct,
            tiers: exitConfig.partialSellTiers.map((t) => `${t.multiple}x:${t.percent}%`).join(',') || 'none',
            op: 'exit.monitor.started',
        },
        'Exit monitor started',
    );

    // Create the unified poll interval (D-04: 5s, D-21: single loop); plan 24-17 Task 4 (AUD-EXIT-005):
    // one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    // Register in timer registry for cleanup on shutdown/external sell
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

/**
 * Resume exit monitoring for a pending trade after bot restart.
 * Loads exit_state from DB (D-23, D-24) and resumes the poll loop.
 * If no exit_state row exists (trade was bought before Phase 7),
 * creates initial state as if the monitor just started.
 */
export async function resumeExitMonitor(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
): Promise<void> {
    const buyAmountWei = ethers.parseEther(buyAmountNative);
    const tradeId = asTradeId(ref) ?? 0;

    // Try loading persisted state. Plan 24-10 (AUD-BUY-002, D-12): an intent-identity position has
    // no exit_state row; its monitor's in-memory state (kept while its timer was cleared) resumes.
    const memory = ref.kind === 'intent' ? liveExitStates.get(positionKey(ref)) : undefined;
    const row = ref.kind === 'trade' ? (getExitState.get(ref.tradeId) as ExitStateRow | undefined) : undefined;

    let state: ExitStateData;
    if (memory) {
        state = memory;
        ctx.log.info(
            {
                token: tokenAddress,
                ...positionLogFields(ref),
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from its in-memory state',
        );
    } else if (row) {
        state = deserializeExitState(row);
        // Plan 24-17 Task 3 (AUD-EXIT-015, OD-36, D-30): resume (and the re-arm after a failed exit, which
        // comes through here) uses the stored probe, decimals and sell tax, never the current snipe
        // amount; a row with no stored probe (written before schema 13) is re-baselined unbaselined.
        if (state.probeAmountRaw === undefined) rebaselineLegacyState(ctx, tokenAddress, state);
        if (state.tiersLegacy === true) legacyTiersSuspended(ctx, tokenAddress, state);
        ctx.log.info(
            {
                token: tokenAddress,
                tradeId,
                highWaterMark: state.highWaterMark === null ? null : state.highWaterMark.toFixed(0),
                trailing: state.trailingActivated,
                completedTiers: Array.from(state.completedTierIndices),
                op: 'exit.monitor.resumed',
            },
            'Resumed exit monitor from DB state',
        );
    } else {
        // No exit_state row -- trade predates Phase 7. Start fresh. Plan 24-17 Task 1 (AUD-EXIT-002, D-29):
        // a failed quote arms the monitor unbaselined here too, never "skipping" the position. Task 2 (D-30):
        // the probe is one-thousandth of the held balance, with the decimals read once.
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const balance: bigint = await token.balanceOf(ctx.wallet.address);
        const probeAmountRaw = probeAmountFor(balance);
        const tokenDecimals = await readProbeDecimals(ctx, tokenAddress, ref);
        const entryQuote = tokenDecimals === null ? null : await probePricePerToken(ctx, dex, tokenAddress, feeTier, probeAmountRaw, tokenDecimals);
        const entryPrice = usableBaseline(entryQuote) ? entryQuote : null;
        if (entryPrice === null) {
            ctx.log.error(
                { token: tokenAddress, ...positionLogFields(ref), op: 'exit.monitor.unbaselined' },
                'Exit monitor resumed UNBASELINED: the price quote failed; stop-loss and trailing start at the first good quote',
            );
            await probeQuoteNull(ctx, tokenAddress, ref, false);
        } else {
            probeQuoteOk(ctx, tokenAddress, ref);
        }

        // The original token amount is the balance (best available approximation), read above.
        state = {
            tradeId,
            ...(ref.kind === 'intent' ? { ref } : {}),
            entryPrice,
            highWaterMark: entryPrice,
            trailingActivated: false,
            completedTierIndices: new Set(),
            originalTokenAmount: balance,
            urgencyStartTs: Date.now(),
            volatilityTracker: new VolatilityTracker(),
            probeAmountRaw,
            ...(tokenDecimals !== null ? { tokenDecimals } : {}),
        };
        if (entryPrice !== null) state.volatilityTracker.addSample(entryPrice);
        if (ref.kind === 'trade') upsertExitState.run(serializeExitState(state));

        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), entryPrice: entryPrice === null ? null : entryPrice.toFixed(0) },
            'Created fresh exit state for pre-Phase7 trade',
        );
    }

    // Start poll loop (same as startExitMonitor but using loaded/created state); plan 24-17 Task 4
    // (AUD-EXIT-005): one cycle at a time (pollTick).
    const interval: ReturnType<typeof setInterval> = setInterval(
        pollTick(ctx, dex, tokenAddress, feeTier, buyAmountWei, state, () => clearInterval(interval)),
        exitConfig.pollIntervalMs,
    );

    liveExitStates.set(positionKey(ref), state);
    // Plan 24-10 Task 8 (AUD-EXIT-018, OD-28, D-13): one monitor per position, never one per token.
    registerExitMonitor(ctx.chain.name, tokenAddress, interval, positionKey(ref));
}

// Plan 27-10 REFACTOR R1 (D-32; named import-time exception E5): bind the monitor re-arm the sell paths
// call (armResumeExitMonitor, armStartExitMonitor). It stores two function references and does no I/O;
// it comes after registerSingleton, so a refused second copy cannot rebind.
bindExitMonitorArm({ resumeExitMonitor, startExitMonitor });
