// src/anti-rug/lpBaseline.ts
// Phase 19 / Plan 19-03 Task 3 — LP-baseline snapshot, load, and clear
// helpers for the anti-rug detector.
//
// Exports:
//   - snapshotLpBaseline(ctx, dex, tradeId, pairOrPoolAddress, feeTier)
//       Called from Plan 19-05's V2/V3 buy-success branches parallel to
//       startExitMonitor. Reads on-chain state (V2: reserves + totalSupply;
//       V3: active liquidity + tick) and persists a row to lp_baseline via
//       Plan 19-01's `upsertLpBaseline` prepared statement.
//
//   - loadLpBaseline(tradeId): LpBaselineRow | null
//       Read-side for Plan 19-05's restart-resume path. Maps the
//       snake_case DB columns to the camelCase LpBaselineRow domain shape.
//
//   - clearLpBaseline(tradeId): number
//       Cleanup hook for Plan 19-05's exitEngine.ts:504 integration point
//       (full-close `unsubscribeAntiRug` flow). Returns the number of rows
//       deleted (0 or 1) so callers can log the outcome.
//
// Design decisions:
//
//   - V2 vs V3 dispatch on `dex.dexType` — single discriminator branch with
//     no per-chain logic. The ChainConfig dex registry shape (Plan 17+18)
//     guarantees every DexConfig carries the tag, so Plan 19 inherits the
//     branch-free dispatch with the existing isDexV2/isDexV3 idiom (or in
//     this case a simple `if (dex.dexType === 'v2')`).
//
//   - Errors from getReserves/totalSupply/liquidity/slot0 PROPAGATE. Buy-
//     success without a recorded baseline = the detector cannot evaluate
//     signal-1 (LP-removed %) for this position. Failing loudly here forces
//     the caller (Plan 19-05's buy-success branch) to surface the failure
//     via its existing error-emission path; silently swallowing would
//     produce an "unmonitored" position with NO operator awareness.
//
//   - `pair_or_pool_address` is lowercased before persisting. The
//     lp_baseline table column carries `COLLATE NOCASE` (Plan 19-01) so the
//     DB will lookup either way; lowercasing on write keeps the stored
//     form canonical and matches the existing `trades.token` convention
//     (Phase 4 storage layer).
//
//   - `v3PositionNftId` stays NULL on every insert in v6.17 per Research
//     Open Question #3 / Plan 19-01 decision — V3 baseline is pool-only.
//     The column exists for forward compatibility with v6.18+ NFT tracking.
//
// References:
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md
//       §"src/anti-rug/lpBaseline.ts" (lines 282-348)
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-01-SUMMARY.md
//       (upsertLpBaseline / getLpBaseline / deleteLpBaseline shapes)

import type { ChainContext, DexConfig } from '../chain/index.ts';
import { PAIR_ABI, V3_POOL_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { upsertLpBaseline, getLpBaseline, deleteLpBaseline } from '../infra/db/index.ts';
import type { LpBaselineRow } from './types.ts';
import { logger } from '../infra/logger.ts';

const log = logger.child({ module: 'antiRug:lpBaseline' });

// ---------------------------------------------------------------------------
// snapshotLpBaseline
// ---------------------------------------------------------------------------

/**
 * Snapshot the LP baseline for a trade at buy success.
 *
 * V2 path (dex.dexType === 'v2'):
 *   - Reads `pair.getReserves()` (returns [reserve0, reserve1, ts]) and
 *     `pair.totalSupply()` in parallel via Promise.all.
 *   - Persists with poolType='v2', V2 fields populated, V3 fields explicitly
 *     null.
 *
 * V3 path (dex.dexType === 'v3'):
 *   - Reads `pool.liquidity()` (uint128 active liquidity at current tick)
 *     and `pool.slot0()` (returns tuple where index 1 is the int24 tick) in
 *     parallel via Promise.all.
 *   - Persists with poolType='v3', V3 fields populated (v3FeeTier from
 *     argument; v3PositionNftId=null per v6.17 Open Question #3), V2 fields
 *     explicitly null.
 *
 * Common fields written on every call:
 *   - `snapshot_block` = `ctx.httpProvider.getBlockNumber()` at call time.
 *   - `snapshot_ts`    = Unix epoch seconds at call time.
 *   - `pair_or_pool_address` lowercased.
 *
 * Emits exactly one structured pino info line on success:
 *     { tradeId, pool, snapshotBlock, op: 'antirug.lp-baseline.snapshot' }
 *
 * Errors from the on-chain calls propagate to the caller — buy-success
 * without a baseline is a fail-loud condition for the anti-rug monitor.
 *
 * @param ctx                ChainContext (httpProvider + chain.name for log fields).
 * @param dex                DexConfig (v2 or v3 via dexType discriminator).
 * @param tradeId            trades.id of the just-completed buy.
 * @param pairOrPoolAddress  Pair address (V2) or pool address (V3).
 * @param feeTier            V3 fee tier (e.g. 3000); null for V2.
 */
export async function snapshotLpBaseline(ctx: ChainContext, dex: DexConfig, tradeId: number, pairOrPoolAddress: string, feeTier: number | null): Promise<void> {
    // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): the snapshot is the chain read
    // (readLpBaseline) and the write (persistLpBaseline) in sequence, unchanged for a trade id.
    persistLpBaseline(tradeId, await readLpBaseline(ctx, dex, pairOrPoolAddress, feeTier));
}

/**
 * An LP baseline read from the chain and not stored: the lp_baseline row without its trade id.
 * Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): a landed buy whose trades row cannot be
 * written yet (lp_baseline.trade_id references trades(id)) is registered with anti-rug against this
 * in-memory baseline, and the same reading is stored, its snapshot_block kept, once the row exists.
 */
export type LpBaselineReading = Omit<LpBaselineRow, 'tradeId'>;

/**
 * The chain reads of a baseline snapshot, with no database write: V2 getReserves() and
 * totalSupply(), V3 liquidity() and slot0(), the head block and the time. Errors from the on-chain
 * calls propagate to the caller.
 */
export async function readLpBaseline(ctx: ChainContext, dex: DexConfig, pairOrPoolAddress: string, feeTier: number | null): Promise<LpBaselineReading> {
    const block = await ctx.httpProvider.getBlockNumber();
    const ts = Math.floor(Date.now() / 1000);
    const lcAddress = pairOrPoolAddress.toLowerCase();

    if (dex.dexType === 'v2') {
        // Plan 28-07 (QUAL-03): the pair of a held token, read through readContract (role held).
        const pair = { address: pairOrPoolAddress, abi: PAIR_ABI, args: [], runner: ctx.httpProvider, role: 'held' } as const;
        const [reserves, totalSupply] = await Promise.all([
            readContract(ctx, { ...pair, fn: 'getReserves' }),
            readContract(ctx, { ...pair, fn: 'totalSupply' }),
        ]);
        return {
            poolType: 'v2',
            pairOrPoolAddress: lcAddress,
            v2Token0Reserve: reserves[0].toString(),
            v2Token1Reserve: reserves[1].toString(),
            v2LpTotalSupply: totalSupply.toString(),
            v3ActiveLiquidity: null,
            v3TickAtSnapshot: null,
            v3PositionNftId: null,
            v3FeeTier: null,
            snapshotBlock: block,
            snapshotTs: ts,
        };
    }
    // V3 path
    // Plan 28-07 (QUAL-03): the pool of a held token, read through readContract (role held).
    const pool = { address: pairOrPoolAddress, abi: V3_POOL_ABI, args: [], runner: ctx.httpProvider, role: 'held' } as const;
    const [liquidity, slot0] = await Promise.all([readContract(ctx, { ...pool, fn: 'liquidity' }), readContract(ctx, { ...pool, fn: 'slot0' })]);
    return {
        poolType: 'v3',
        pairOrPoolAddress: lcAddress,
        v2Token0Reserve: null,
        v2Token1Reserve: null,
        v2LpTotalSupply: null,
        v3ActiveLiquidity: liquidity.toString(),
        v3TickAtSnapshot: Number(slot0[1]),
        v3PositionNftId: null, // Pool-only baseline in v6.17 — Research Open Q #3
        v3FeeTier: feeTier,
        snapshotBlock: block,
        snapshotTs: ts,
    };
}

/**
 * Store a baseline reading for a trade id (its snapshot_block and snapshot_ts kept as read) and log
 * op antirug.lp-baseline.snapshot, as the snapshot always did. Synchronous (better-sqlite3), so a
 * caller can make it part of one db.transaction.
 */
export function persistLpBaseline(tradeId: number, reading: LpBaselineReading): void {
    upsertLpBaseline.run({
        tradeId,
        poolType: reading.poolType,
        pairOrPoolAddress: reading.pairOrPoolAddress,
        v2Token0Reserve: reading.v2Token0Reserve,
        v2Token1Reserve: reading.v2Token1Reserve,
        v2LpTotalSupply: reading.v2LpTotalSupply,
        v3ActiveLiquidity: reading.v3ActiveLiquidity,
        v3TickAtSnapshot: reading.v3TickAtSnapshot,
        v3PositionNftId: reading.v3PositionNftId,
        v3FeeTier: reading.v3FeeTier,
        snapshotBlock: reading.snapshotBlock,
        snapshotTs: reading.snapshotTs,
    });

    log.info(
        {
            tradeId,
            pool: reading.pairOrPoolAddress,
            snapshotBlock: reading.snapshotBlock,
            op: 'antirug.lp-baseline.snapshot',
        },
        'Anti-rug LP baseline snapshot recorded',
    );
}

// ---------------------------------------------------------------------------
// loadLpBaseline
// ---------------------------------------------------------------------------

/**
 * Internal: shape of a row returned by `getLpBaseline.get(tradeId)`. The
 * better-sqlite3 prepared statement returns snake_case column names because
 * the SQL schema uses them; the domain LpBaselineRow uses camelCase. This
 * type captures the wire shape so the field-name mapping is auditable.
 */
interface LpBaselineDbRow {
    trade_id: number;
    pool_type: 'v2' | 'v3';
    pair_or_pool_address: string;
    v2_token0_reserve: string | null;
    v2_token1_reserve: string | null;
    v2_lp_total_supply: string | null;
    v3_active_liquidity: string | null;
    v3_tick_at_snapshot: number | null;
    v3_position_nft_id: string | null;
    v3_fee_tier: number | null;
    snapshot_block: number;
    snapshot_ts: number;
}

/**
 * Load the LP baseline for a trade.
 *
 * Returns null when no row exists for the given tradeId (e.g., the trade
 * predates Phase 19 and never had a baseline snapshot, or the row was
 * already cleared on full close). Otherwise returns the camelCase domain
 * shape with all fields mapped from the snake_case DB columns.
 *
 * @param tradeId  trades.id PRIMARY KEY.
 * @returns LpBaselineRow on hit; null on miss.
 */
export function loadLpBaseline(tradeId: number): LpBaselineRow | null {
    const row = getLpBaseline.get(tradeId) as LpBaselineDbRow | undefined;
    if (!row) return null;
    return {
        tradeId: row.trade_id,
        poolType: row.pool_type,
        pairOrPoolAddress: row.pair_or_pool_address,
        v2Token0Reserve: row.v2_token0_reserve,
        v2Token1Reserve: row.v2_token1_reserve,
        v2LpTotalSupply: row.v2_lp_total_supply,
        v3ActiveLiquidity: row.v3_active_liquidity,
        v3TickAtSnapshot: row.v3_tick_at_snapshot,
        v3PositionNftId: row.v3_position_nft_id,
        v3FeeTier: row.v3_fee_tier,
        snapshotBlock: row.snapshot_block,
        snapshotTs: row.snapshot_ts,
    };
}

// ---------------------------------------------------------------------------
// clearLpBaseline
// ---------------------------------------------------------------------------

/**
 * Clear the LP baseline for a trade. Called from the exitEngine's full-close
 * cleanup hook (Plan 19-05 wires this at exitEngine.ts:504, right after
 * `deleteExitState.run(tradeId)`).
 *
 * Returns the number of rows deleted (0 if no row existed, 1 if cleared).
 * Callers can log the outcome — a 0-changes result is non-fatal (the row
 * may have been cleared by an earlier path) but worth structured logging.
 *
 * @param tradeId  trades.id whose baseline should be cleared.
 * @returns The changes count from the underlying DELETE.
 */
export function clearLpBaseline(tradeId: number): number {
    const result = deleteLpBaseline.run(tradeId) as { changes: number };
    return result.changes;
}
