import { upsertExitState, getExitState } from '../infra/db/index.ts';
import { positionKey, type PositionRef } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { type ExitStateData, type ExitStateRow, type ExitLastQuote, stateRef, serializeExitState } from './strategyMath.ts';

/**
 * Read the position's original token amount from the persisted exit_state row.
 * Returns 0n if the row is absent (the dust threshold then falls back to its
 * decimals-scaled floor — see computeDustThreshold).
 */
export function readOriginalTokenAmount(ref: PositionRef): bigint {
    // Plan 24-10 (AUD-BUY-002): an intent-identity position has no exit_state row; its monitor's
    // in-memory state holds the original amount.
    if (ref.kind === 'intent') return liveExitStates.get(positionKey(ref))?.originalTokenAmount ?? 0n;
    try {
        const row = getExitState.get(ref.tradeId) as ExitStateRow | undefined;
        if (row && row.original_token_amount) return BigInt(row.original_token_amount);
    } catch {
        /* fall through to 0n */
    }
    return 0n;
}

// ---------------------------------------------------------------------------
// Positions monitored under their buy intent (Phase 24 plan 24-10 Task 4, AUD-BUY-002, OD-27, OD-6,
// D-12; review L243@0b6e6a0, plan check rounds 1-2)
//
// A landed buy whose trades row cannot be written (a persistent SQLite fault) is armed under its
// intent identity by src/bot.ts: the exit monitor keeps its state here in memory (no exit_state row),
// anti-rug holds its LP baseline in memory. Every tradeId-keyed step of an exit has an in-memory
// counterpart for such a position: its original amount and exit-failed state live in its monitor
// state and in this registry; the sell rows it produces are attempted as always and kept here as
// well, because a trades-only fault refuses them; its genuine close resolves the buy intent
// closed-before-row through the hook bot.ts registered, which also writes the closed records once
// the trades table accepts them. src/bot.ts rebinds the position to its trade id when the delayed
// trades insert succeeds (rebindExitPosition).
// ---------------------------------------------------------------------------

/** The live state of every monitored position, keyed by positionKey (both identities). */
export const liveExitStates = new Map<string, ExitStateData>();

/**
 * Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the monitor states whose position was closed (a genuine
 * close, a close pending at the confirmation depth, a reorged-out buy). The mark is on the state object, so
 * it is per monitor: a position restored as held after a reorg is re-armed with a fresh state, which is
 * not marked. A poll in flight across the close, an exit queued by that monitor and a detached partial
 * sell of it check the mark and do nothing for the closed position (no sale, no exit_state write).
 */
const closedMonitors = new WeakSet<ExitStateData>();

/** Mark the position's current monitor closed (AUD-EXIT-023). */
export function markMonitorClosed(ref: PositionRef): void {
    const state = liveExitStates.get(positionKey(ref));
    if (state) closedMonitors.add(state);
}

/** True when this monitor's position was closed (AUD-EXIT-023). */
export function monitorClosed(state: ExitStateData): boolean {
    return closedMonitors.has(state);
}

/**
 * Persist a monitor's state to exit_state (D-23): a trade position's monitor that is not closed. An
 * intent-identity position keeps its state in memory (plan 24-10); a closed monitor never writes its
 * closed position's row back (AUD-EXIT-023).
 */
export function persistMonitorState(state: ExitStateData): void {
    if (stateRef(state).kind === 'trade' && !monitorClosed(state)) upsertExitState.run(serializeExitState(state));
}

/** A sell an intent-identity position produced, kept for its closed records (the row it tried to write). */
export interface IntentSellRecord {
    row: InsertTradeParams;
    /** The trades row id when the insert itself succeeded (the closed-record writer links it), else null. */
    rowId: number | null;
}

interface IntentPosition {
    /** Called once, in the close's synchronous step, with every sell the position produced. */
    onClosed: (sells: IntentSellRecord[]) => void;
    sells: IntentSellRecord[];
    /** The in-memory exit_failure_count (exit_state's counter) of a failed-held exit. */
    failureCount: number;
}

export const intentPositions = new Map<number, IntentPosition>();

/**
 * src/bot.ts: a position is now monitored under its intent identity; `onClosed` is its genuine-close
 * hook (cancel the trades-insert retry, resolve the intent closed-before-row, start the closed-record
 * writer), called synchronously from the close.
 */
export function registerIntentPosition(intentId: number, onClosed: (sells: IntentSellRecord[]) => void): void {
    intentPositions.set(intentId, { onClosed, sells: [], failureCount: 0 });
}

/** The live in-memory exit state of a position, if its monitor has one. */
/**
 * Plan 27-21 (AUD-API-012, D-22): the last probe price the live exit monitor of trade `tradeId` computed
 * (ExitStateData.lastQuote), or null when the trade has no live monitor or its poll has not priced it yet.
 */
export function lastExitQuote(tradeId: number): ExitLastQuote | null {
    return liveExitState({ kind: 'trade', tradeId })?.lastQuote ?? null;
}

export function liveExitState(ref: PositionRef): ExitStateData | undefined {
    const state = liveExitStates.get(positionKey(ref));
    // AUD-EXIT-023: a closed monitor's state is not live.
    return state !== undefined && !monitorClosed(state) ? state : undefined;
}

/** Keep a sell of an intent-identity position for its closed records (before its row write is tried). */
export function recordIntentSell(ref: PositionRef, row: InsertTradeParams): IntentSellRecord | null {
    if (ref.kind !== 'intent') return null;
    const pos = intentPositions.get(ref.intentId);
    const record: IntentSellRecord = { row, rowId: null };
    pos?.sells.push(record);
    return record;
}
