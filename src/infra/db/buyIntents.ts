import Database from 'better-sqlite3';
import { preparedStatement, requireDb } from './connection.ts';
import { type InsertTradeParams, insertTrade, setBuyGasWei } from './trades.ts';
import { insertZeroBalanceCloseRow } from './exitState.ts';
import { relinkExitAttemptsStmt } from './exitAttempts.ts';

// --- Buy intents (Phase 24 plan 24-10 Task 2, D-12, OD-18, OD-27; schema version 12) ---
//
// The write-ahead record of a buy (src/utils/dbSchema.ts version 12 explains every column). An intent is
// inserted 'claimed' inside the wallet's nonce lock before the buy strategy runs; each signed hash is
// appended BEFORE its send (state 'signed'); it is resolved to one of the four terminal states, or moved
// to 'held-receipt-pending', from chain truth. better-sqlite3 writes are synchronous, so a row is
// committed before the next line runs.

/** Every state a buy intent can hold (the table's CHECK list). */
export type BuyIntentState = 'claimed' | 'signed' | 'held-receipt-pending' | 'landed' | 'not-landed' | 'reverted' | 'landed-not-ours';
/** The unresolved states: an intent in one of them counts in the risk gate and holds its chain:token claim. */
export const UNRESOLVED_INTENT_STATES: readonly BuyIntentState[] = ['claimed', 'signed', 'held-receipt-pending'];
/** The terminal states a resolution writes. */
export type ResolvedIntentState = 'landed' | 'not-landed' | 'reverted' | 'landed-not-ours';

/** One element of buy_intents.signed_hashes. */
export interface IntentSignedHash {
    hash: string;
    nonce: number;
    /** A Flashbots bundle: its last target block. */
    lastTargetBlock?: number;
    /** A public transaction: its swap deadline, unix seconds. */
    deadlineTs?: number;
    /** An anti-rug transaction that took the intent's stuck nonce over (plan 24-12, D-57/D-58): extends no window. */
    takeover?: { by: string };
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer, never a buy hash: extends no window. */
    cancel?: true;
}

/** A buy_intents row as stored (signed_hashes is JSON text). */
export interface BuyIntentRow {
    id: number;
    chain: string;
    token: string;
    wallet: string;
    source: string | null;
    pool_type: string | null;
    dex_name: string | null;
    fee_tier: number | null;
    pair_or_pool: string | null;
    amount_in_wei: string;
    nonce: number | null;
    signed_hashes: string;
    state: BuyIntentState;
    resolution_reason: string | null;
    trade_id: number | null;
    created_block: number;
    valid_until_block: number | null;
    valid_until_ts: number | null;
    created_ts: number;
    resolved_ts: number | null;
}

/** The named parameters of insertBuyIntent.run. */
export interface InsertBuyIntentParams {
    chain: string;
    token: string;
    wallet: string;
    source?: string | null;
    poolType?: string | null;
    dexName?: string | null;
    feeTier?: number | null;
    pairOrPool?: string | null;
    amountInWei: string;
    createdBlock: number;
    createdTs?: number;
}

const insertBuyIntentStmt = preparedStatement(`
    INSERT INTO buy_intents (chain, token, wallet, source, pool_type, dex_name, fee_tier, pair_or_pool, amount_in_wei, state, created_block, created_ts)
    VALUES (@chain, @token, @wallet, @source, @poolType, @dexName, @feeTier, @pairOrPool, @amountInWei, 'claimed', @createdBlock, @createdTs)
`);
const getBuyIntentStmt = preparedStatement(`SELECT * FROM buy_intents WHERE id = ?`);
const setIntentHashesStmt = preparedStatement(`
    UPDATE buy_intents SET signed_hashes = @signedHashes, nonce = @nonce, state = @state, valid_until_block = @validUntilBlock, valid_until_ts = @validUntilTs
    WHERE id = @id
`);
const resolveBuyIntentStmt = preparedStatement(`
    UPDATE buy_intents SET state = @state, resolution_reason = @reason, trade_id = COALESCE(@tradeId, trade_id), resolved_ts = @resolvedTs
    WHERE id = @id AND state IN ('claimed', 'signed', 'held-receipt-pending')
`);
const selectUnresolvedIntentsStmt = preparedStatement(`
    SELECT * FROM buy_intents WHERE state IN ('claimed', 'signed', 'held-receipt-pending') ORDER BY id
`);

/** Inserts an intent in state 'claimed'; the row id is `lastInsertRowid`. */
export const insertBuyIntent = {
    run(params: InsertBuyIntentParams): Database.RunResult {
        return insertBuyIntentStmt.run({
            chain: params.chain,
            token: params.token.toLowerCase(),
            wallet: params.wallet.toLowerCase(),
            source: params.source ?? null,
            poolType: params.poolType ?? null,
            dexName: params.dexName ?? null,
            feeTier: params.feeTier ?? null,
            pairOrPool: params.pairOrPool ? params.pairOrPool.toLowerCase() : null,
            amountInWei: params.amountInWei,
            createdBlock: params.createdBlock,
            createdTs: params.createdTs ?? Math.floor(Date.now() / 1000),
        });
    },
};

/** The parsed signed_hashes of a row (a malformed value reads as an error, never as no hashes). */
export function parseIntentHashes(row: Pick<BuyIntentRow, 'id' | 'signed_hashes'>): IntentSignedHash[] {
    const v: unknown = JSON.parse(row.signed_hashes);
    if (!Array.isArray(v)) throw new Error(`buy_intents row ${row.id}: signed_hashes is not a JSON array`);
    return v as IntentSignedHash[];
}

/**
 * The intent's own buy hashes: every signed hash but an anti-rug takeover of its nonce (D-57) and the bloXroute
 * nonce cancel's transfer (plan 24-30, D-600). Only these can be the buy itself.
 */
export function ownIntentHashes(row: Pick<BuyIntentRow, 'id' | 'signed_hashes'>): IntentSignedHash[] {
    return parseIntentHashes(row).filter((h) => !h.takeover && !h.cancel);
}

/**
 * Appends one signed hash to an unresolved intent, in one transaction, BEFORE its send: the state becomes
 * 'signed' (a 'held-receipt-pending' intent keeps its state), `nonce` the element's nonce, and the
 * window columns the latest lastTargetBlock / deadlineTs over the elements that are neither a takeover nor a cancel. Refuses (throws)
 * when the intent does not exist or is already resolved, so a hash is never attached to a closed record.
 */
export const appendIntentHash = {
    run(id: number, entry: IntentSignedHash): Database.RunResult {
        return requireDb().transaction((): Database.RunResult => {
            const row = getBuyIntentStmt.get(id) as BuyIntentRow | undefined;
            if (!row) throw new Error(`appendIntentHash: no buy intent ${id}`);
            if (!(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state))
                throw new Error(`appendIntentHash: buy intent ${id} is already resolved (${row.state})`);
            const hashes = parseIntentHashes(row);
            hashes.push(entry);
            let validUntilBlock: number | null = null;
            let validUntilTs: number | null = null;
            for (const h of hashes) {
                if (h.takeover || h.cancel) continue;
                if (typeof h.lastTargetBlock === 'number') validUntilBlock = Math.max(validUntilBlock ?? h.lastTargetBlock, h.lastTargetBlock);
                if (typeof h.deadlineTs === 'number') validUntilTs = Math.max(validUntilTs ?? h.deadlineTs, h.deadlineTs);
            }
            return setIntentHashesStmt.run({
                id,
                signedHashes: JSON.stringify(hashes),
                nonce: entry.nonce,
                state: row.state === 'held-receipt-pending' ? 'held-receipt-pending' : 'signed',
                validUntilBlock,
                validUntilTs,
            });
        })();
    },
};

/** The named parameters of resolveBuyIntent.run. */
export interface ResolveBuyIntentParams {
    id: number;
    state: ResolvedIntentState;
    reason: string | null;
    tradeId?: number | null;
    resolvedTs?: number;
}

/** Moves an unresolved intent to a terminal state (a resolved intent is left as it is: changes 0). */
export const resolveBuyIntent = {
    run(params: ResolveBuyIntentParams): Database.RunResult {
        return resolveBuyIntentStmt.run({
            id: params.id,
            state: params.state,
            reason: params.reason,
            tradeId: params.tradeId ?? null,
            resolvedTs: params.resolvedTs ?? Math.floor(Date.now() / 1000),
        });
    },
};

/** Every unresolved intent (claimed, signed, held-receipt-pending), oldest first. */
export const selectUnresolvedIntents = {
    all(): BuyIntentRow[] {
        return selectUnresolvedIntentsStmt.all() as BuyIntentRow[];
    },
};

const markIntentHeldStmt = preparedStatement(`
    UPDATE buy_intents SET state = 'held-receipt-pending', trade_id = @tradeId WHERE id = @id AND state IN ('claimed', 'signed')
`);
const linkHeldIntentStmt = preparedStatement(`
    UPDATE buy_intents SET state = 'landed', resolution_reason = @reason, resolved_ts = @resolvedTs WHERE id = @id AND state = 'held-receipt-pending'
`);

/**
 * Plan 24-10 Task 3 (D-12, AUD-DB-004): the landed buy's trades row and its intent link in ONE
 * transaction: the row is inserted and the intent resolved 'landed' with its trade_id, or neither
 * happens (a failed insert leaves the intent unresolved for chain-truth reconciliation). Returns the
 * inserted row id. The intent must be unresolved; otherwise nothing is written (throws).
 */
export function insertTradeAndLinkIntent(intentId: number, params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return requireDb().transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        const linked = resolveBuyIntentStmt.run({ id: intentId, state: 'landed', reason: null, tradeId, resolvedTs: Math.floor(Date.now() / 1000) });
        if (linked.changes !== 1) throw new Error(`insertTradeAndLinkIntent: buy intent ${intentId} is not unresolved; no trades row written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): the rebind of a position armed under its intent
        // identity seeds its exit_state and stores its LP baseline here, in the same transaction.
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

/**
 * Plan 24-10 Task 3 (D-12, AUD-DB-004; review L242@0b6e6a0): a buy whose nonce is consumed and whose
 * token is held while no receipt of its recorded hashes is visible yet. The trades row is written from
 * chain truth (the balance) and the intent moves to 'held-receipt-pending' with that trade_id, in one
 * transaction; it stays unresolved until a receipt confirms or refutes it. Returns the row id.
 */
export function insertTradeAndHoldIntent(intentId: number, params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return requireDb().transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        const held = markIntentHeldStmt.run({ id: intentId, tradeId });
        if (held.changes !== 1) throw new Error(`insertTradeAndHoldIntent: buy intent ${intentId} is not claimed or signed; no trades row written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

/**
 * Plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): the pair or pool a trades row's buy intent
 * recorded, for the anti-rug resume's re-baseline of an open position with no lp_baseline row. Undefined
 * when no intent row is linked to the trade (a deliberate buy, or a row older than schema 12).
 */
export const getIntentPoolForTrade = preparedStatement(`SELECT pair_or_pool FROM buy_intents WHERE trade_id = ? ORDER BY id DESC LIMIT 1`);

/**
 * Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): a landed buy with no intent row
 * (the deliberate buy until 24-13 moves it onto the intent path) writes its trades row and the writes
 * that belong with it (its buy gas, its LP baseline) in ONE transaction, and every later link uses the
 * id this insert returns. Returns the inserted row id; a failed write leaves nothing behind.
 */
export function insertTradeInTransaction(params: InsertTradeParams, alsoInTransaction?: (tradeId: number) => void): number {
    return requireDb().transaction((): number => {
        const tradeId = Number(insertTrade.run(params).lastInsertRowid);
        alsoInTransaction?.(tradeId);
        return tradeId;
    })();
}

// Plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12; plan check rounds 2-3): a position that closed while it
// was monitored under its intent identity (no trades row could be written) has its intent resolved
// 'landed' with reason 'closed-before-row: <sell hash> [partials=<hash>,...]' and trade_id NULL until
// its closed records are written. These intents are not unresolved (selectUnresolvedIntents never
// returns them), so boot reconciliation reads them with their own statement.
const selectClosedBeforeRowIntentsStmt = preparedStatement(`
    SELECT * FROM buy_intents WHERE state = 'landed' AND resolution_reason LIKE 'closed-before-row:%' AND trade_id IS NULL ORDER BY id
`);
const linkClosedIntentStmt = preparedStatement(`
    UPDATE buy_intents SET trade_id = @tradeId WHERE id = @id AND state = 'landed' AND resolution_reason LIKE 'closed-before-row:%' AND trade_id IS NULL
`);
const setClosedBuyUnitsStmt = preparedStatement(`
    UPDATE trades SET position_token_units = @units WHERE id = @tradeId AND action = 'buy'
`);
const linkSellRowStmt = preparedStatement(`
    UPDATE trades SET buy_trade_id = @buyTradeId WHERE id = @id AND buy_trade_id IS NULL
`);

/** Every closed-before-row intent whose closed records are not written yet, oldest first. */
export const selectClosedBeforeRowIntents = {
    all(): BuyIntentRow[] {
        return selectClosedBeforeRowIntentsStmt.all() as BuyIntentRow[];
    },
};

/** A sell-side row of a closed-before-row position: the row to insert, or the id of one already written. */
export interface ClosedSellRecord {
    row: InsertTradeParams;
    rowId: number | null;
}

/**
 * The closed records of a position that closed before its trades row could be written, in ONE
 * transaction: its buy row with status 'sold' (never 'pending'), its buy gas and position_token_units,
 * every sell-side row with buy_trade_id the new buy row's id (a row the exit already wrote is linked,
 * the others inserted), and the intent's trade_id. Throws, writing nothing, when the intent is not a
 * closed-before-row intent without a trade_id (so a second writer, or a second boot, writes nothing).
 * Returns the buy row id.
 */
export function writeClosedBeforeRowRecords(
    intentId: number,
    buyRow: InsertTradeParams,
    buyGasWei: string | null,
    positionTokenUnits: string,
    sells: readonly ClosedSellRecord[],
): number {
    return requireDb().transaction((): number => {
        const tradeId = Number(insertTrade.run({ ...buyRow, status: 'sold', buyTradeId: null }).lastInsertRowid);
        if (buyGasWei !== null) setBuyGasWei.run(buyGasWei, tradeId);
        setClosedBuyUnitsStmt.run({ tradeId, units: positionTokenUnits });
        for (const sell of sells) {
            if (sell.rowId !== null) linkSellRowStmt.run({ id: sell.rowId, buyTradeId: tradeId });
            else insertTrade.run({ ...sell.row, buyTradeId: tradeId });
        }
        // A position that closed with no sell of its own (its balance read zero) is closed as 24-09 closes a
        // zero-balance position: one zero-proceeds sell row, so the risk accounting charges its full cost.
        if (sells.length === 0) {
            insertZeroBalanceCloseRow.run({
                token: buyRow.token,
                chain: buyRow.chain,
                timestamp: buyRow.timestamp,
                amountIn: positionTokenUnits,
                poolType: buyRow.poolType,
                feeTier: buyRow.feeTier,
                dexName: buyRow.dexName,
                buyTradeId: tradeId,
            });
        }
        const linked = linkClosedIntentStmt.run({ id: intentId, tradeId });
        if (linked.changes !== 1)
            throw new Error(`writeClosedBeforeRowRecords: buy intent ${intentId} is not a closed-before-row intent without a trade row; nothing written`);
        // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the position's exit attempts move to its trades row.
        relinkExitAttemptsStmt.run({ tradeId, intentId });
        return tradeId;
    })();
}

/** A held-receipt-pending intent whose receipt is now visible: resolved 'landed' (its trade_id stays). */
export const resolveHeldIntentLanded = {
    run(id: number, reason: string | null, resolvedTs: number = Math.floor(Date.now() / 1000)): Database.RunResult {
        return linkHeldIntentStmt.run({ id, reason, resolvedTs });
    },
};

/** One intent by id. */
export const getBuyIntent = {
    get(id: number): BuyIntentRow | undefined {
        return getBuyIntentStmt.get(id) as BuyIntentRow | undefined;
    },
};
