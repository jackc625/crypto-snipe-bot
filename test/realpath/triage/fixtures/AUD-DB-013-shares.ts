// test/realpath/triage/fixtures/AUD-DB-013-shares.ts
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21): the readers and chain facts the AUD-DB-013
// claims need, beside their test. Nothing here mocks anything; the only rows it writes are the
// "old build" rows of the repeat-token claim (seedOldBuildPosition), written with the same columns
// the bot's own insert sites fill.
//
// - riskWeiReaders: the daily-loss and per-chain exposure readers canSnipe uses, in wei. Plan 24-09
//   Task 8 put them in src/utils/db.ts (dailyRealizedLossWei, exposureWeiByChain); Task 9 moves the
//   risk formulas into src/riskManager.ts (one share function). The reader takes the risk manager's
//   functions when the loaded module exports them and the database module's otherwise, so a claim
//   reaches its marker on the tree before the fix (the R2 proof reverts src/ only) and after it.
// - buyGasFromChain: what the buy really paid for gas, gasUsed x effectiveGasPrice from its own
//   receipt (ethers' receipt.fee), read through the bot's provider.
// - expectedCostBasisLoss: the D-21 daily loss of one position's sell-side rows, computed here from
//   the rows' stored amounts: each row is charged its share of the cost and of the buy gas (the row's
//   sold token units over the position's total, cost multiplied first so nothing rounds to 0; the
//   position's closing row takes what is left), plus its own gas, minus its proceeds; a row that lost
//   adds its loss (the result is zero or negative, as the bot's reader returns it).

import type { Scenario } from '../../harness/world.ts';
import { stepUntil } from '../../harness/world.ts';
import { graphRisk } from './AUD-DB-002-risk.ts';

export interface RiskWeiReaders {
    dailyRealizedLossWei(chainName: string, sinceSec: number): bigint;
    exposureWeiByChain(): Record<string, bigint>;
}

/** The bot's own wei risk readers (see the file header). */
export async function riskWeiReaders(sc: Scenario): Promise<RiskWeiReaders> {
    const risk = (await graphRisk()) as unknown as Partial<RiskWeiReaders>;
    if (typeof risk.dailyRealizedLossWei === 'function' && typeof risk.exposureWeiByChain === 'function') return risk as RiskWeiReaders;
    return sc.graph.dbModule as unknown as RiskWeiReaders;
}

/** The daily loss canSnipe reads for the scenario chain over its rolling 24 hours, in wei. */
export async function dailyLoss24hWei(sc: Scenario): Promise<bigint> {
    const readers = await riskWeiReaders(sc);
    return readers.dailyRealizedLossWei(sc.ctx.chain.name, Math.floor(Date.now() / 1000) - 86400);
}

/** gasUsed x effectiveGasPrice of a mined transaction, from its receipt. */
export async function buyGasFromChain(sc: Scenario, hash: string): Promise<bigint> {
    const receipt = await stepUntil(sc.ctx.httpProvider.getTransactionReceipt(hash));
    if (!receipt) throw new Error(`buyGasFromChain: no receipt for ${hash}`);
    return receipt.gasUsed * receipt.gasPrice;
}

export interface SellSideAmounts {
    /** Token base units sold (null: unknown, e.g. a zero-balance close with no exit_state). */
    units: bigint | null;
    proceeds: bigint;
    gas: bigint;
}

/**
 * The D-21 cost-basis daily loss of one position (see the file header). `closed` says whether the
 * last row is the position's closing row (it takes the remaining share).
 */
export function expectedCostBasisLoss(opts: { cost: bigint; buyGas: bigint; totalUnits: bigint; rows: SellSideAmounts[]; closed: boolean }): bigint {
    let chargedCost = 0n;
    let chargedGas = 0n;
    let loss = 0n;
    opts.rows.forEach((r, i) => {
        const closing = opts.closed && i === opts.rows.length - 1;
        let cost: bigint;
        let gas: bigint;
        if (closing || r.units === null) {
            cost = opts.cost - chargedCost;
            gas = opts.buyGas - chargedGas;
        } else {
            cost = (opts.cost * r.units) / opts.totalUnits;
            gas = (opts.buyGas * r.units) / opts.totalUnits;
            if (chargedCost + cost > opts.cost) cost = opts.cost - chargedCost;
            if (chargedGas + gas > opts.buyGas) gas = opts.buyGas - chargedGas;
        }
        chargedCost += cost;
        chargedGas += gas;
        const pnl = r.proceeds - cost - gas - r.gas;
        if (pnl < 0n) loss += pnl;
    });
    return loss;
}

export interface SellSideRow {
    id: number;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    tx_hash: string | null;
}

/** The scenario token's sell-side rows on its chain, in id order, as the real insert sites wrote them. */
export function sellSideRows(sc: Scenario, token: string = sc.token): SellSideRow[] {
    return sc.graph.db
        .prepare(
            "SELECT id, action, amount_in, amount_out, gas_cost, tx_hash FROM trades WHERE token = ? AND chain = ? AND action IN ('sell', 'partial_sell') ORDER BY id",
        )
        .all(token.toLowerCase(), sc.ctx.chain.name) as SellSideRow[];
}

/** A stored sell-side row's amounts as the cost-basis rule reads them. */
export function amountsOf(row: SellSideRow): SellSideAmounts {
    return { units: row.amount_in === null ? null : BigInt(row.amount_in), proceeds: BigInt(row.amount_out ?? '0'), gas: BigInt(row.gas_cost ?? '0') };
}

/**
 * The rows a build before the cost-basis fix would have left for a second position of the same
 * token: a pending buy row, its exit_state row and one partial sell, written with exactly the
 * columns the old insert sites fill (src/bot.ts buy insert, src/exitEngine.ts partial insert and
 * exit_state seed), amounts in the wei and token units of schema version 10.
 */
export function seedOldBuildPosition(
    sc: Scenario,
    opts: {
        token: string;
        buyHash: string;
        sellHash: string;
        atSec: number;
        cost: bigint;
        totalUnits: bigint;
        soldUnits: bigint;
        proceeds: bigint;
        sellGas: bigint;
    },
): { buyId: number; sellId: number } {
    const db = sc.graph.db;
    const buyId = Number(
        db
            .prepare(
                `INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name)
                 VALUES (?, ?, 'buy', ?, NULL, ?, ?, NULL, NULL, NULL, 'pending', 'v2', NULL, ?)`,
            )
            .run(opts.token.toLowerCase(), sc.ctx.chain.name, opts.buyHash, opts.atSec, opts.cost.toString(), sc.dex.name).lastInsertRowid,
    );
    db.prepare(
        `INSERT INTO exit_state (trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples)
         VALUES (?, 1, 1, 0, '[0]', ?, ?, '[]')`,
    ).run(buyId, opts.totalUnits.toString(), opts.atSec * 1000);
    const sellId = Number(
        db
            .prepare(
                `INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name)
                 VALUES (?, ?, 'partial_sell', ?, NULL, ?, ?, ?, ?, NULL, 'sold', 'v2', NULL, ?)`,
            )
            .run(
                opts.token.toLowerCase(),
                sc.ctx.chain.name,
                opts.sellHash,
                opts.atSec,
                opts.soldUnits.toString(),
                opts.proceeds.toString(),
                opts.sellGas.toString(),
                sc.dex.name,
            ).lastInsertRowid,
    );
    return { buyId, sellId };
}
