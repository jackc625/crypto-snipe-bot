// src/api/helpers/positions.ts
// Shared helper to build position data with live on-chain prices via queryPrice().
// Used by the positions API route and any other consumer needing enriched position data.

import type { ChainContext } from '../../chainRegistry';
import { getPnL, getExitState, getTradeIdForPendingToken } from '../../utils/db';
import { queryPrice, exitConfig } from '../../exitEngine';
import type { ExitStateRow } from '../../exitEngine';
import { weiToEth } from '../../utils/amounts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LivePosition {
    tradeId: number | null;
    token: string;
    chain: string;
    entryPrice: number | null;
    currentPrice: number | null;
    priceStale: boolean;
    unrealizedPnl: number | null;
    pnl: number;
    buyCost: string | null;
    buyGas: string | null;
    buyTime: number;
    poolType: string;
    feeTier: number | null;
    sellRevenue: number;
    dexName: string | null;
    /**
     * Plan 24-09 (AUD-API-001, D-23): the exit lifecycle from exit_state. A position whose last
     * exit failed while the wallet still holds it stays open (trades.status 'pending') and reads
     * 'exit_failed_held' here, with exitFailureCount its counted failed attempts; null when the
     * position has no exit_state row or no recorded exit failure.
     */
    exitStatus: string | null;
    exitFailureCount: number;
    exitState: {
        highWaterMark: number;
        trailingActivated: boolean;
        partialTiersCompleted: number[];
        urgencyStartTs: number;
        urgencyPct: number;
        originalTokenAmount: string;
        volatilitySamples: number[];
    } | null;
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

/**
 * Fetch all open positions, enrich each with a live on-chain price via queryPrice(),
 * and compute unrealized P&L. Queries are issued in parallel across all positions.
 *
 * If queryPrice fails or returns null for a position, falls back to the exitState
 * highWaterMark and sets priceStale = true.
 */
export async function buildPositionsWithLivePrices(contexts: ChainContext[]): Promise<LivePosition[]> {
    // 1. Fetch open trades
    const allTrades = getPnL();
    const openTrades = allTrades.filter(t => t.buy_status === 'pending');

    // 2. Process each trade in parallel (D-02)
    const positions = await Promise.all(openTrades.map(async (trade): Promise<LivePosition> => {
        // 3. Resolve ChainContext per trade (D-04)
        const ctx = contexts.find(c => c.chain.name === trade.chain);

        // 4. Resolve DexConfig per trade using dex_name when available (D-02, D-03)
        const dex = ctx?.chain.dexes.find(d => {
            if (d.dexType !== trade.pool_type) return false;
            // When dex_name is available (new trades), require exact match (D-02)
            if (trade.dex_name) return d.name === trade.dex_name;
            // Legacy trades (dex_name NULL): fall back to first-match (D-03)
            return true;
        }) ?? null;

        // 5. Look up trade ID and exit state
        const tradeIdRow = getTradeIdForPendingToken.get(trade.token, trade.chain) as { id: number } | undefined;
        const tradeId = tradeIdRow?.id ?? null;

        let exitState: LivePosition['exitState'] = null;
        let exitStatus: string | null = null;
        let exitFailureCount = 0;

        if (tradeId !== null) {
            const row = getExitState.get(tradeId) as (ExitStateRow & { exit_status?: string | null; exit_failure_count?: number }) | undefined;
            if (row) {
                exitStatus = row.exit_status ?? null;
                exitFailureCount = row.exit_failure_count ?? 0;
                let partialTiersCompleted: number[] = [];
                try { partialTiersCompleted = JSON.parse(row.partial_tiers_completed); } catch { /* empty */ }

                let volatilitySamples: number[] = [];
                try { volatilitySamples = JSON.parse(row.volatility_samples); } catch { /* empty */ }

                const elapsed = Date.now() - row.urgency_start_ts;
                const urgencyPct = Math.min(1, elapsed / exitConfig.urgencyWindowMs) * 100;

                exitState = {
                    highWaterMark: row.high_water_mark,
                    trailingActivated: row.trailing_activated === 1,
                    partialTiersCompleted,
                    urgencyStartTs: row.urgency_start_ts,
                    urgencyPct: Math.round(urgencyPct * 100) / 100,
                    originalTokenAmount: row.original_token_amount,
                    volatilitySamples,
                };
            }
        }

        // 6. Query live price (D-01, D-02)
        let currentPrice: number | null = null;
        let priceStale = false;

        // If chain exists but dex resolution failed (removed/renamed dex), mark stale
        if (ctx && !dex) {
            priceStale = true;
        }

        // Phase 21.4 display fix: quote the ACTUAL held token amount (originalTokenAmount)
        // so currentPrice is the position's real liquidation value in WETH wei. The prior
        // code passed parseEther(buy_cost) — an ETH value in wei — as queryPrice's
        // token-amount arg, producing a fixed ~4053-wei micro-quote that rendered
        // "Current 0.0000" + a full-loss P&L on the dashboard. The engine's exit triggers
        // are UNAFFECTED: they call queryPrice as a self-cancelling ratio internally
        // (exitEngine.ts); this is a display-only correction. NOTE: originalTokenAmount is
        // the bought amount, so after partial sells it can slightly overstate the remaining
        // holding (acceptable for an informational dashboard; an on-chain balanceOf would
        // be exact if precision is ever needed).
        if (ctx && dex) {
            try {
                // Held amount: the exit-state original token amount; fall back to the
                // (imperfect) buy-cost reference only when no exit_state row exists — rare,
                // since post-21.3 every landed buy arms an exit monitor.
                // Plan 24-09 Task 8 (AUD-DB-002): the buy cost is stored in wei (buy_cost_wei), the same
                // value parseEther(buy_cost) gave before; the fallback itself is plan 24-09 Task 11's.
                const quoteAmountWei = exitState
                    ? BigInt(exitState.originalTokenAmount)
                    : (trade.buy_cost_wei ? BigInt(trade.buy_cost_wei) : null);
                if (quoteAmountWei !== null && quoteAmountWei > 0n) {
                    currentPrice = await queryPrice(ctx, dex, trade.token, trade.fee_tier, quoteAmountWei);
                }
            } catch {
                // queryPrice catches its own errors; guard BigInt()/parseEther here too
            }
        }

        // 7. Fallback to highWaterMark (D-03)
        if (currentPrice === null && exitState) {
            currentPrice = exitState.highWaterMark;
            priceStale = true;
        }

        // 8. Compute unrealized P&L (D-05)
        // currentPrice from queryPrice is in wei (Number), divide by 1e18 for ETH
        // Formula: unrealizedPnl = (currentPrice/1e18) + sell_revenue - buy_cost - sell_gas, every term
        // in ETH (plan 24-09 Task 8, AUD-DB-002: getPnL reads the stored wei through
        // src/utils/amounts.ts; sell_revenue and sell_gas were wei numbers before, beside an ETH cost).
        const buyCostEth = trade.buy_cost_wei ? weiToEth(BigInt(trade.buy_cost_wei)) : null;
        const unrealizedPnl = currentPrice !== null
            ? (currentPrice / 1e18) + trade.sell_revenue - (buyCostEth ?? 0) - trade.sell_gas
            : null;

        // 9. Return enriched position
        return {
            tradeId,
            token: trade.token,
            chain: trade.chain,
            // Phase 21.4: "Entry" is the ETH cost basis — a consistent ETH unit with the
            // liquidation-value currentPrice below. (Previously the engine's internal price
            // reference, which the dashboard mis-rendered as e.g. "4053 ETH" via formatEth.)
            entryPrice: buyCostEth,
            currentPrice: currentPrice !== null ? currentPrice / 1e18 : null,
            priceStale,
            unrealizedPnl,
            pnl: trade.realized_pnl,
            buyCost: trade.buy_cost,
            buyGas: trade.buy_gas,
            buyTime: trade.buy_time,
            poolType: trade.pool_type,
            feeTier: trade.fee_tier,
            sellRevenue: trade.sell_revenue,
            dexName: trade.dex_name ?? null,
            exitStatus,
            exitFailureCount,
            exitState,
        };
    }));

    return positions;
}
