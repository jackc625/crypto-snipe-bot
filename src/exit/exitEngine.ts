// src/exitEngine.ts
// Unified exit engine for smart position management (Phase 7).
// Handles trailing stops, partial sells, volatility adaptation, and time-weighted urgency.

import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';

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
export { tierTargetKey, parsePartialSellTargets, buildExitConfig, exitConfig, initExitConfig } from './config.ts';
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
export type { ExitStateData, ExitStateRow, ExitLastQuote } from './strategyMath.ts';
export { buildV2SellTx, buildV3SellTx, ExitPreemptedByAntiRug, exitLegForReason, ensureApproval, submitPrivateSell } from './sellTx.ts';
export type { ExitSettleOpts, PrivateSellUpgrade } from './sellTx.ts';
export { registerIntentPosition, liveExitState, lastExitQuote } from './liveState.ts';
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
export { startExitMonitor, resumeExitMonitor } from './monitor.ts';

registerSingleton('exitEngine', import.meta.filename, EPOCH);
