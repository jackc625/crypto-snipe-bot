// src/utils/db.ts
// SQLite database singleton with WAL mode, schema migrations, and prepared statements.
// Plan 27-18 (D-08, D-16): nothing opens at load; the entry calls initDb (the DB_PATH setting and the Vitest flag it
// passes), requireDb() is the open connection, and every statement below is a stand-in prepared by initDb.
export {
    initDb,
    isDbInitialized,
    requireDb,
    runInTransaction,
    normalizeLegacyMainnetRows,
    closeDb,
    getDbFilePath,
    forceWalCheckpoint,
    claimOrCheckDbOwner,
} from './connection.ts';
export type { DbOwnerResult } from './connection.ts';
export {
    insertTrade,
    updateTradeStatus,
    updateTradeStatusById,
    updateTradeBlockById,
    getTradeById,
    deleteTradeById,
    isTokenSniped,
    // Phase 24 plan 24-13 (D-70): an open buy row of a token refuses a deliberate buy of it
    selectOpenBuyOfToken,
    getOpenPositionCount,
    // Phase 24 plan 24-09 Task 9 (AUD-DB-013): a landed buy's receipt gas
    setBuyGasWei,
    getTradeIdForPendingToken,
    // WR-06: cached query for preflight checkStaleData
    getStaleTradesQuery,
    // Phase 21.2 / Plan 21.2-11 / STOP-THE-LINE-04-D / S-1 — restart-resume read side
    getResumeExitMonitorTrades,
    getResumeAntiRugTrades,
    makeIsTokenSnipedStmt,
} from './trades.ts';
export type { InsertTradeParams } from './trades.ts';
export { positionsForRisk, getPnL } from './pnl.ts';
export type { RiskBuyRow, RiskSellRow, RiskPosition, PnLResult } from './pnl.ts';
export {
    upsertExitState,
    rebaselineExitState,
    getExitState,
    // Phase 21.2 / Plan 21.2-03 / D-PERSIST-FAILED-HELD
    markExitFailedHeld,
    resetExitFailures,
    deleteExitState,
    closeZeroBalancePosition,
} from './exitState.ts';
export type { ExitStateParams, ZeroBalanceCloseResult } from './exitState.ts';
export {
    // Phase 24 plan 24-10 Task 2 (D-12): the write-ahead buy intents (schema version 12)
    insertBuyIntent,
    appendIntentHash,
    resolveBuyIntent,
    selectUnresolvedIntents,
    getBuyIntent,
    // Plan 24-10 Task 3 (D-12, AUD-DB-004): the landed buy's row and its intent link, one transaction each
    insertTradeAndLinkIntent,
    insertTradeAndHoldIntent,
    resolveHeldIntentLanded,
    // Plan 24-10 Task 5 (AUD-BUY-020, D-12, D-66): a landed buy's row with its gas and LP baseline, one transaction
    insertTradeInTransaction,
    // Plan 24-10 Task 5 (AUD-ANTIRUG-027, D-66): the pool a trade's buy intent recorded
    getIntentPoolForTrade,
    // Plan 24-10 Task 4 (AUD-BUY-002, D-12): positions closed before their trades row was written
    selectClosedBeforeRowIntents,
    writeClosedBeforeRowRecords,
    UNRESOLVED_INTENT_STATES,
    parseIntentHashes,
    ownIntentHashes,
} from './buyIntents.ts';
export type {
    BuyIntentState,
    ResolvedIntentState,
    IntentSignedHash,
    BuyIntentRow,
    InsertBuyIntentParams,
    ResolveBuyIntentParams,
    ClosedSellRecord,
} from './buyIntents.ts';
export {
    // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): anti-rug circuit breaker state (schema version 16)
    recordBreakerTrip,
    updateBreakerTripEvents,
    recordBreakerReset,
    selectTrippedBreakers,
    getBreakerRow,
    // Plan 24-19 Task 10 (AUD-DASH-003, D-45): anti-rug dry-run evidence (schema version 17)
    insertDryRunEvent,
    selectPendingDryRunEvents,
    writeDryRunOutcome,
    selectDryRunEvents,
    getDryRunPositionFacts,
    // Phase 19 / ANTIRUG-04 / ANTIRUG-16
    upsertLpBaseline,
    getLpBaseline,
    deleteLpBaseline,
    upsertChainState,
    getChainState,
    setAntirugDryRunStarted,
    getAntirugDryRunStarted,
} from './antiRug.ts';
export type { AntiRugBreakerRow, DryRunEventRow, DryRunEventInsert } from './antiRug.ts';
export {
    // Phase 20 / Plan 20-01 / OPS-LIVE-09 / D-PAUSE-STORAGE + D-ANTIRUG-LIVE-GATE-CODE
    getPauseState,
    listChainStops,
    insertChainStop,
    deleteChainStop,
    setPauseState,
    clearPauseState,
} from './controlState.ts';
export {
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): exit attempts (schema version 15)
    insertExitAttempt,
    appendExitAttemptHash,
    resolveExitAttempt,
    markExitAttemptReorgedOut,
    getExitAttempt,
    selectUnresolvedExitAttempts,
    hasUnresolvedExitAttempt,
    selectOtherExitAttemptsOnChain,
    // Plan 24-27 Task 3 (AUD-EXIT-043, IN-10): the boot cleanup of closed trades' exit_state rows
    deleteClosedTradeExitStates,
    sellRowIdByHash,
    recordLandedExitSell,
    parseExitAttemptHashes,
} from './exitAttempts.ts';
export type { ExitAttemptKind, ExitAttemptState, ExitAttemptHash, ExitAttemptRow, UnresolvedExitAttempt, InsertExitAttemptParams } from './exitAttempts.ts';
