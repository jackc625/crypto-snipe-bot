import { buyCostWei, buyGasWei, gasWei, positionTokenUnits, sellProceedsWei, soldTokenUnits, weiToEth, weiToEthText } from '../amounts.ts';
import { preparedStatement } from './connection.ts';

// --- P&L and risk readers (DB-04: computed on query, not stored) ---
//
// Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): every stored native amount is a wei integer
// string (schema version 10) and every reader reads it through src/utils/amounts.ts, loading the rows
// and computing in BigInt (no SQL arithmetic over amount text, no SQLite SUM over wei). The API JSON
// keeps its ETH-number contract through weiToEth.
//
// Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): a sell-side row belongs to
// the buy row its buy_trade_id names (written by every sell-side insert, backfilled by version 11),
// never to every earlier buy of the same token and chain. The cost-basis risk formulas (daily loss,
// exposure, the dashboard P&L series) live in src/riskManager.ts with its one share function,
// positionCostShares; this module only loads the rows (positionsForRisk) and the per-position P&L.

/** A buy row as the risk and P&L readers load it. */
export interface RiskBuyRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    buy_gas_wei: string | null;
    position_token_units: string | null;
    timestamp: number;
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null;
    status: string;
}

/** A sell-side row ('sell', 'partial_sell', the zero-balance close) as the risk and P&L readers load it. */
export interface RiskSellRow {
    id: number;
    token: string;
    chain: string;
    action: string;
    amount_in: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    timestamp: number;
    close_kind: string | null;
    buy_trade_id: number | null;
}

const BUY_COLUMNS =
    'id, token, chain, action, amount_in, amount_out, gas_cost, buy_gas_wei, position_token_units, timestamp, pool_type, fee_tier, dex_name, status';

const pnlBuyRows = preparedStatement(`
    SELECT ${BUY_COLUMNS} FROM trades b
    WHERE b.action = 'buy'
      AND (? IS NULL OR b.token = ?)
      AND (? IS NULL OR b.chain = ?)
      AND (? IS NULL OR b.timestamp >= ?)
      AND (? IS NULL OR b.timestamp <= ?)
    ORDER BY b.timestamp DESC, b.id ASC
`);
const allBuyRows = preparedStatement(`SELECT ${BUY_COLUMNS} FROM trades WHERE action = 'buy' ORDER BY id`);
// Sell order: a position's sell-side rows are inserted in the order they happened, so id order.
const allSellSideRows = preparedStatement(`
    SELECT id, token, chain, action, amount_in, amount_out, gas_cost, timestamp, close_kind, buy_trade_id
    FROM trades WHERE action IN ('sell', 'partial_sell') ORDER BY id
`);

/** Every sell-side row, grouped by the buy row it is linked to (buy_trade_id), in sell (id) order; unlinked rows apart. */
function sellSideByBuy(): { byBuy: Map<number, RiskSellRow[]>; unlinked: RiskSellRow[] } {
    const byBuy = new Map<number, RiskSellRow[]>();
    const unlinked: RiskSellRow[] = [];
    for (const r of allSellSideRows.all() as RiskSellRow[]) {
        if (r.buy_trade_id === null) {
            unlinked.push(r);
            continue;
        }
        const list = byBuy.get(r.buy_trade_id);
        if (list) list.push(r);
        else byBuy.set(r.buy_trade_id, [r]);
    }
    return { byBuy, unlinked };
}

/** One position: its buy row and the sell-side rows linked to it, in sell order. */
export interface RiskPosition {
    buy: RiskBuyRow;
    sells: RiskSellRow[];
}

/**
 * Every position (each buy row with its linked sell-side rows, buy id order) and the sell-side rows
 * linked to no buy (a sell the version 11 backfill found no earlier landed buy for), for the risk
 * formulas in src/riskManager.ts.
 */
export function positionsForRisk(): { positions: RiskPosition[]; unlinked: RiskSellRow[] } {
    const { byBuy, unlinked } = sellSideByBuy();
    const positions = (allBuyRows.all() as RiskBuyRow[]).map((buy) => ({ buy, sells: byBuy.get(buy.id) ?? [] }));
    return { positions, unlinked };
}

export interface PnLResult {
    buy_id: number;
    token: string;
    chain: string;
    /** The buy's cost as decimal ETH/BNB text (formatted from its stored wei), or null. */
    buy_cost: string | null;
    /** The buy's cost in wei (integer text), or null. */
    buy_cost_wei: string | null;
    /** The buy's own gas (buy_gas_wei) as decimal ETH/BNB text, or null when not recorded. */
    buy_gas: string | null;
    sell_revenue: number; // ETH/BNB, the sum of its sell-side rows' proceeds (0 when none)
    sell_revenue_wei: string;
    sell_gas: number; // ETH/BNB
    sell_gas_wei: string;
    realized_pnl: number; // ETH/BNB: proceeds - cost - buy gas - sell gas (negative when no sells)
    realized_pnl_wei: string;
    buy_time: number;
    sell_time: number | null;
    sell_count: number; // D-02: count of sell + partial_sell events
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null; // DEX identity for multi-dex resolution (Phase 12)
    buy_status: string; // 'pending' | 'sold' | 'failed' -- for open/closed detection
    /**
     * Plan 24-09 Task 11 (AUD-API-016, D-21): the token base units the position still holds, its
     * position_token_units minus every linked sell-side row's sold units (integer text, never below
     * 0), or null when the total or a sold amount is unknown.
     */
    held_token_units: string | null;
}

/** One row per buy (the position), over the sell-side rows linked to it by buy_trade_id. */
export function getPnL(filters?: { token?: string; chain?: string; fromTimestamp?: number; toTimestamp?: number }): PnLResult[] {
    const token = filters?.token?.toLowerCase() ?? null;
    const chain = filters?.chain ?? null;
    const from = filters?.fromTimestamp ?? null;
    const to = filters?.toTimestamp ?? null;
    const buys = pnlBuyRows.all(token, token, chain, chain, from, from, to, to) as RiskBuyRow[];
    const { byBuy } = sellSideByBuy();
    return buys.map((b): PnLResult => {
        const own = byBuy.get(b.id) ?? [];
        const cost = b.amount_in === null ? null : buyCostWei(b);
        const buyGas = buyGasWei(b);
        let revenue = 0n;
        let sellGas = 0n;
        let sellTime: number | null = null;
        for (const s of own) {
            revenue += sellProceedsWei(s) ?? 0n;
            sellGas += gasWei(s);
            sellTime = sellTime === null || s.timestamp > sellTime ? s.timestamp : sellTime;
        }
        const pnl = revenue - (cost ?? 0n) - buyGas - sellGas;
        const total = positionTokenUnits(b);
        let held: bigint | null = total;
        for (const s of own) {
            const sold = soldTokenUnits(s);
            held = held === null || sold === null ? null : held - sold;
        }
        return {
            buy_id: b.id,
            token: b.token,
            chain: b.chain,
            buy_cost: cost === null ? null : weiToEthText(cost),
            buy_cost_wei: cost === null ? null : cost.toString(),
            buy_gas: b.buy_gas_wei === null ? null : weiToEthText(buyGas),
            sell_revenue: weiToEth(revenue),
            sell_revenue_wei: revenue.toString(),
            sell_gas: weiToEth(sellGas),
            sell_gas_wei: sellGas.toString(),
            realized_pnl: weiToEth(pnl),
            realized_pnl_wei: pnl.toString(),
            buy_time: b.timestamp,
            sell_time: sellTime,
            sell_count: own.length,
            pool_type: b.pool_type,
            fee_tier: b.fee_tier,
            dex_name: b.dex_name,
            buy_status: b.status,
            held_token_units: held === null ? null : (held > 0n ? held : 0n).toString(),
        };
    });
}
