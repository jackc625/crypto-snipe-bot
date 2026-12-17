// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { ethers, Contract } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { registerExitMonitor } from '../infra/concurrency/exitManager.ts';
import { upsertExitState, getExitState } from '../infra/db/index.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
import { asTradeId, positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { bindExitMonitorArm } from './monitorArm.ts';
import { exitConfig } from './config.ts';
import { probeAmountFor, probePricePerToken } from './pricing.ts';
import { type ExitStateData, type ExitStateRow, VolatilityTracker, stateRef, serializeExitState, deserializeExitState } from './strategyMath.ts';
import { liveExitStates } from './liveState.ts';
import { probeQuoteNull, probeQuoteOk } from './sellFloor.ts';
import { readProbeDecimals, usableBaseline } from './positionMemory.ts';
import { legacyTiersSuspended, rebaselineLegacyState, pollExitStrategy } from './pollStrategy.ts';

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
export { dispatchPartialSell, formatExitReason } from './pollStrategy.ts';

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

registerSingleton('exitEngine', import.meta.filename, EPOCH);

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
