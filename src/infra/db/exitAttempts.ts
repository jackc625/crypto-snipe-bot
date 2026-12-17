import { preparedStatement, requireDb } from './connection.ts';
import { type InsertTradeParams, insertTrade } from './trades.ts';
import { deleteExitState } from './exitState.ts';

// ---------------------------------------------------------------------------
// Exit attempts (Phase 24 plan 24-17 Task 10, AUD-EXIT-017; OD-42, D-36; schema version 15)
//
// One row per exit sell attempt, written synchronously when its first transaction is signed and before
// any send (src/exitEngine.ts ExitAttemptRecorder), so every exit transaction has a durable identity
// before it can reach the chain. Each later signed hash (a replacement, a takeover of its nonce) is
// appended before its own send. An attempt is resolved once: live when its outcome is known, else by
// chain truth (reconcileExitAttempts at boot and its per-block re-check). Its landed record (the sell-side
// trades row, a partial sell's tier completion) is written in ONE transaction with its resolution, keyed
// by the transaction hash, so a second write of the same hash is a no-op.
// ---------------------------------------------------------------------------

export type ExitAttemptKind = 'full' | 'partial' | 'fallback' | 'antirug';
export type ExitAttemptState = 'signed' | 'landed' | 'reverted' | 'not-landed' | 'preempted-by-antirug' | 'reorged-out';

/** One element of exit_attempts.signed_hashes. */
export interface ExitAttemptHash {
    hash: string;
    nonce: number;
    /** A Flashbots bundle's last target block (it cannot land after it). */
    lastTargetBlock?: number;
    /** An upper bound of the signed swap deadline (unix seconds). */
    deadlineTs?: number;
    /** D-57: an anti-rug transaction that took this attempt's settling nonce over (extends no window). */
    takeover?: { by: string };
    /** D-57: a stuck transaction of another op this taker attempt races at the same nonce (not ours to record). */
    contested?: true;
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer, never this attempt's sale. */
    cancel?: true;
}

/** An exit_attempts row as stored. */
export interface ExitAttemptRow {
    id: number;
    trade_id: number | null;
    intent_id: number | null;
    kind: ExitAttemptKind;
    tier_target: string | null;
    amount_raw: string;
    nonce: number | null;
    signed_hashes: string;
    state: ExitAttemptState;
    created_block: number;
    created_at: number;
    resolved_at: number | null;
    outcome_json: string | null;
}

/** An unresolved attempt with its position's chain and token (from its trades row or its buy intent). */
export interface UnresolvedExitAttempt extends ExitAttemptRow {
    chain: string;
    token: string;
}

const insertExitAttemptStmt = preparedStatement(`
    INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at)
    VALUES (@tradeId, @intentId, @kind, @tierTarget, @amountRaw, @nonce, @signedHashes, 'signed', @createdBlock, @createdAt)
`);
const getExitAttemptStmt = preparedStatement(`SELECT * FROM exit_attempts WHERE id = ?`);
const setExitAttemptHashesStmt = preparedStatement(`UPDATE exit_attempts SET signed_hashes = @signedHashes WHERE id = @id AND resolved_at IS NULL`);
const resolveExitAttemptStmt = preparedStatement(`
    UPDATE exit_attempts SET state = @state, outcome_json = @outcome, resolved_at = @resolvedAt WHERE id = @id AND resolved_at IS NULL
`);
const markExitAttemptReorgedOutStmt = preparedStatement(`
    UPDATE exit_attempts SET state = 'reorged-out', outcome_json = @outcome, resolved_at = @resolvedAt WHERE id = @id AND state = 'landed'
`);
const selectUnresolvedExitAttemptsStmt = preparedStatement(`
    SELECT a.*, COALESCE(t.chain, i.chain) AS chain, COALESCE(t.token, i.token) AS token
    FROM exit_attempts a
    LEFT JOIN trades t ON t.id = a.trade_id
    LEFT JOIN buy_intents i ON i.id = a.intent_id
    WHERE a.resolved_at IS NULL ORDER BY a.id
`);
const countUnresolvedExitAttemptsForTradeStmt = preparedStatement(`SELECT COUNT(*) AS n FROM exit_attempts WHERE trade_id = ? AND resolved_at IS NULL`);
const countUnresolvedExitAttemptsForIntentStmt = preparedStatement(`SELECT COUNT(*) AS n FROM exit_attempts WHERE intent_id = ? AND resolved_at IS NULL`);
const selectAttemptsAtNonceStmt = preparedStatement(`
    SELECT a.* FROM exit_attempts a
    LEFT JOIN trades t ON t.id = a.trade_id
    LEFT JOIN buy_intents i ON i.id = a.intent_id
    WHERE a.id <> @id AND COALESCE(t.chain, i.chain) = @chain AND a.created_block >= @fromBlock ORDER BY a.id
`);
const sellRowByHashStmt = preparedStatement(
    `SELECT id FROM trades WHERE tx_hash = ? COLLATE NOCASE AND action IN ('sell', 'partial_sell') ORDER BY id LIMIT 1`,
);
// Plan 24-10 Task 4's rebind and closed-before-row writer move an intent-identity position's attempts to its
// trades row in the same transaction that links the intent (the CHECK allows exactly one of the two).
export const relinkExitAttemptsStmt = preparedStatement(`UPDATE exit_attempts SET trade_id = @tradeId, intent_id = NULL WHERE intent_id = @intentId`);

/** Parse an attempt's signed_hashes (throws on a value that is not a JSON array). */
export function parseExitAttemptHashes(row: Pick<ExitAttemptRow, 'id' | 'signed_hashes'>): ExitAttemptHash[] {
    const v: unknown = JSON.parse(row.signed_hashes);
    if (!Array.isArray(v)) throw new Error(`exit_attempts row ${row.id}: signed_hashes is not a JSON array`);
    return v as ExitAttemptHash[];
}

/** The named parameters of insertExitAttempt. */
export interface InsertExitAttemptParams {
    tradeId: number | null;
    intentId: number | null;
    kind: ExitAttemptKind;
    tierTarget: string | null;
    amountRaw: string;
    nonce: number | null;
    hashes: readonly ExitAttemptHash[];
    createdBlock: number;
}

/** Insert one attempt (state 'signed', with its first hashes); returns its id. */
export function insertExitAttempt(p: InsertExitAttemptParams, nowSec: number = Math.floor(Date.now() / 1000)): number {
    return Number(
        insertExitAttemptStmt.run({
            tradeId: p.tradeId,
            intentId: p.intentId,
            kind: p.kind,
            tierTarget: p.tierTarget,
            amountRaw: p.amountRaw,
            nonce: p.nonce,
            signedHashes: JSON.stringify(p.hashes),
            createdBlock: p.createdBlock,
            createdAt: nowSec,
        }).lastInsertRowid,
    );
}

/** Append one signed hash to an unresolved attempt (synchronous, before the hash is sent). */
export function appendExitAttemptHash(id: number, h: ExitAttemptHash): void {
    requireDb().transaction(() => {
        const row = getExitAttemptStmt.get(id) as ExitAttemptRow | undefined;
        if (!row) throw new Error(`appendExitAttemptHash: exit attempt ${id} does not exist`);
        if (row.resolved_at !== null) throw new Error(`appendExitAttemptHash: exit attempt ${id} is already resolved (${row.state})`);
        const hashes = parseExitAttemptHashes(row);
        if (hashes.some((x) => x.hash.toLowerCase() === h.hash.toLowerCase())) return;
        hashes.push(h);
        setExitAttemptHashesStmt.run({ id, signedHashes: JSON.stringify(hashes) });
    })();
}

/** Resolve an unresolved attempt; returns false (writing nothing) when it was already resolved. */
export function resolveExitAttempt(
    id: number,
    state: Exclude<ExitAttemptState, 'signed'>,
    outcome: Record<string, unknown>,
    nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
    return resolveExitAttemptStmt.run({ id, state, outcome: JSON.stringify(outcome), resolvedAt: nowSec }).changes === 1;
}

/** A landed attempt whose sell was reorged out and can no longer land (its sell row removed). */
export function markExitAttemptReorgedOut(id: number, outcome: Record<string, unknown>, nowSec: number = Math.floor(Date.now() / 1000)): boolean {
    return markExitAttemptReorgedOutStmt.run({ id, outcome: JSON.stringify(outcome), resolvedAt: nowSec }).changes === 1;
}

export function getExitAttempt(id: number): ExitAttemptRow | undefined {
    return getExitAttemptStmt.get(id) as ExitAttemptRow | undefined;
}

export function selectUnresolvedExitAttempts(): UnresolvedExitAttempt[] {
    return selectUnresolvedExitAttemptsStmt.all() as UnresolvedExitAttempt[];
}

/** True while the position (its trades row or its buy intent) has an unresolved exit attempt. */
export function hasUnresolvedExitAttempt(ref: { kind: 'trade'; tradeId: number } | { kind: 'intent'; intentId: number }): boolean {
    const r = (
        ref.kind === 'trade' ? countUnresolvedExitAttemptsForTradeStmt.get(ref.tradeId) : countUnresolvedExitAttemptsForIntentStmt.get(ref.intentId)
    ) as { n: number };
    return Number(r.n) > 0;
}

// Plan 24-27 Task 3 (AUD-EXIT-043, 24-REVIEW.md IN-10): a sold trade's exit_state row is kept until its landed
// sell is final at the confirmation depth (AUD-EXIT-020), by an in-memory re-check a restart loses; the resume
// selects pending buys only, so the row would stay for good. At boot, before the exit attempts are decided, the
// exit_state row of every buy that is no longer pending and has a landed exit attempt and no unresolved one is
// deleted (a resume zero-balance close's 'closed_zero_balance' row is kept). A plain boot-time cleanup, no
// schema change.
const selectClosedTradeExitStatesStmt = preparedStatement(`
    SELECT e.trade_id AS tradeId, t.status AS status
    FROM exit_state e
    JOIN trades t ON t.id = e.trade_id
    WHERE t.action = 'buy' AND t.status <> 'pending'
      AND (e.exit_status IS NULL OR e.exit_status <> 'closed_zero_balance')
      AND EXISTS (SELECT 1 FROM exit_attempts a WHERE a.trade_id = t.id AND a.state = 'landed')
      AND NOT EXISTS (SELECT 1 FROM exit_attempts u WHERE u.trade_id = t.id AND u.resolved_at IS NULL)
    ORDER BY e.trade_id
`);

/** Delete the exit_state rows of closed trades (see the statement above); returns the rows deleted. */
export function deleteClosedTradeExitStates(): Array<{ tradeId: number; status: string }> {
    return requireDb().transaction(() => {
        const rows = selectClosedTradeExitStatesStmt.all() as Array<{ tradeId: number; status: string }>;
        for (const r of rows) deleteExitState.run(r.tradeId);
        return rows;
    })();
}

/** The other attempts of the chain created at or after `fromBlock` (a nonce-identity check of our own transactions). */
export function selectOtherExitAttemptsOnChain(id: number, chain: string, fromBlock: number): ExitAttemptRow[] {
    return selectAttemptsAtNonceStmt.all({ id, chain, fromBlock }) as ExitAttemptRow[];
}

/** The id of the sell-side trades row that records this transaction hash, if one does. */
export function sellRowIdByHash(hash: string): number | null {
    const r = sellRowByHashStmt.get(hash) as { id: number } | undefined;
    return r ? Number(r.id) : null;
}

/**
 * A landed exit sell's records in ONE transaction, keyed by its transaction hash: its sell-side trades row
 * (inserted only when no sell-side row records that hash yet), then `alsoInTransaction` (a partial sell's
 * tier completion, a closed position's buy row), then the attempt's resolution 'landed' (when an attempt is
 * named and still unresolved). A second call for the same hash inserts nothing. Returns the sell row's id
 * and whether this call inserted it.
 */
export function recordLandedExitSell(
    attemptId: number | null,
    row: InsertTradeParams,
    alsoInTransaction?: (rowId: number, inserted: boolean) => void,
    nowSec: number = Math.floor(Date.now() / 1000),
): { rowId: number; inserted: boolean } {
    if (!row.txHash) throw new Error('recordLandedExitSell: a landed sell has a transaction hash');
    const hash = row.txHash;
    return requireDb().transaction((): { rowId: number; inserted: boolean } => {
        const existing = sellRowIdByHash(hash);
        const rowId = existing ?? Number(insertTrade.run(row).lastInsertRowid);
        alsoInTransaction?.(rowId, existing === null);
        if (attemptId !== null)
            resolveExitAttemptStmt.run({
                id: attemptId,
                state: 'landed',
                outcome: JSON.stringify({ hash, sellRowId: rowId, action: row.action }),
                resolvedAt: nowSec,
            });
        return { rowId, inserted: existing === null };
    })();
}
