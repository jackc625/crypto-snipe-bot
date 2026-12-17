import type { ChainContext, DexConfig } from '../chain/index.ts';
import { rebaselineExitState } from '../infra/db/index.ts';
import { positionKey, positionLogFields } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { type PartialTier, exitConfig } from './config.ts';
import { probeAmountFor, boundedProbePrice } from './pricing.ts';
import {
    type ExitStateData,
    VolatilityTracker,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    stateRef,
} from './strategyMath.ts';
import { monitorClosed, persistMonitorState } from './liveState.ts';
import { probeQuoteNull, probeQuoteOk } from './sellFloor.ts';
import { readProbeDecimals } from './positionMemory.ts';
import { executePartialSell } from './partialSell.ts';
import { enqueueExit } from './worker.ts';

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
export function legacyTiersSuspended(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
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

export function rebaselineLegacyState(ctx: ChainContext, tokenAddress: string, state: ExitStateData): void {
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

export async function pollExitStrategy(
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
    // Plan 27-21 (AUD-API-012, D-22): keep this poll's price in memory for the dashboard broadcast (no read of its own;
    // a good price implies the decimals it was computed with).
    if (decimals !== null) state.lastQuote = { pricePerToken: currentPrice, decimals, at: Date.now() };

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
