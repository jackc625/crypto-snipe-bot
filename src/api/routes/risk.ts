// src/api/routes/risk.ts
// Risk data API routes for the monitoring dashboard (DASH-04).
// GET /api/risk/exposure -- portfolio exposure for donut chart (D-33)
// GET /api/risk/pnl -- cumulative P&L data points for line chart (D-31, D-32)
// GET /api/risk/limits -- position limit and daily loss utilization

import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ChainContext } from '../../chain/index.ts';
import { getPortfolioExposure, getRiskLimits, pnlEvents } from '../../risk/riskManager.ts';
import { getOpenPositionCount } from '../../infra/db/index.ts';
import { weiToEth } from '../../infra/amounts.ts';
import { nativeCurrencyOf } from '../../chain/nativeCurrency.ts';

// Inline async handler to avoid dependency on errorHandler middleware timing (parallel plan execution)
function asyncHandler(fn: (req: Request, res: Response) => Promise<void>) {
    return (req: Request, res: Response, next: (err?: unknown) => void) => {
        fn(req, res).catch(next);
    };
}

// Range duration mappings in milliseconds
const RANGE_MS: Record<string, number | undefined> = {
    '24h': 86400000,
    '7d': 604800000,
    '30d': 2592000000,
    all: undefined,
};

/**
 * Factory function for risk routes.
 * Mounts at /api/risk (parent handles prefix).
 */
export function riskRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    // GET /exposure -- Portfolio exposure by chain (D-33 donut chart) and by native currency. Plan 24-28 Task 3
    // (AUD-API-027, 24-REVIEW.md IN-38, D-21): no figure adds ETH and BNB any more (was `total`, every chain's amount
    // summed, shown by the Overview Total Exposure card); byCurrency keeps them apart, as canSnipe compares the cap.
    router.get(
        '/exposure',
        asyncHandler(async (_req: Request, res: Response) => {
            const exposure = getPortfolioExposure();

            res.json({
                byChain: exposure.byChain,
                byCurrency: exposure.byCurrency,
            });
        }),
    );

    // GET /pnl -- Cumulative P&L data points for line chart (D-31, D-32, D-07). Plan 24-28 (AUD-API-033, D-21): one
    // running series per native currency (seriesByCurrency, each enabled chain's currency listed even with no event);
    // an ETH event and a BNB event are never added into one line (was `dataPoints`, every chain's events summed).
    router.get(
        '/pnl',
        asyncHandler(async (req: Request, res: Response) => {
            const range = (req.query.range as string) || '7d';
            const validRanges = ['24h', '7d', '30d', 'all'];
            const effectiveRange = validRanges.includes(range) ? range : '7d';

            // Calculate fromTimestamp based on range
            const rangeMs = RANGE_MS[effectiveRange];
            const fromTimestamp = rangeMs !== undefined ? Math.floor((Date.now() - rangeMs) / 1000) : undefined;

            // D-07: one event per sell-side row (partial_sell events included). Plan 24-09 Task 9
            // (AUD-DB-013, OD-58, D-21): each event's P&L is the row's cost-basis P&L from the risk
            // manager's one share function (positionCostShares: its share of the position's cost and buy
            // gas, the closing row the rest), computed in wei and shown in ETH; never an even split by
            // sell count.
            const sellEvents = pnlEvents(fromTimestamp);
            const seriesByCurrency: Record<string, Array<{ time: number; value: number }>> = {};
            for (const ctx of contexts) if (ctx.chain.enabled) seriesByCurrency[nativeCurrencyOf(ctx.chain.name)] = [];
            const runningSum: Record<string, number> = {};
            for (const e of sellEvents) {
                const cur = nativeCurrencyOf(e.chain);
                runningSum[cur] = (runningSum[cur] ?? 0) + weiToEth(e.pnlWei);
                (seriesByCurrency[cur] ??= []).push({
                    time: e.sellTime, // epoch seconds for Lightweight Charts
                    value: Math.round(runningSum[cur] * 1e8) / 1e8, // avoid floating point drift
                });
            }

            res.json({ seriesByCurrency, range: effectiveRange });
        }),
    );

    // GET /limits -- Position limit, exposure limit, and daily loss utilization
    router.get(
        '/limits',
        asyncHandler(async (_req: Request, res: Response) => {
            // Phase 24 plan 24-09 Task 2 (AUD-API-003, OD-25, D-20): the limits the risk gate enforces,
            // asked from the risk manager (parsed once at load), never re-read from the environment.
            // Plan 24-09 Task 12 (AUD-API-017, OD-58, D-21): each enabled chain's daily loss in the
            // breaker's own terms, for the max capital canSnipe is called with on that chain.
            const enabled = contexts.filter((ctx) => ctx.chain.enabled);
            const { maxOpenPositions, maxTotalExposure, dailyLossPct, dailyLoss } = getRiskLimits(
                enabled.map((ctx) => ({ name: ctx.chain.name, maxCapital: ctx.chain.maxCapital })),
            );

            // Current open positions
            const posResult = getOpenPositionCount.get() as { count: number };

            // Plan 24-28 Task 3 (AUD-API-027, 24-REVIEW.md IN-38, D-21): the exposure used per native currency, as canSnipe
            // compares the cap (each currency's deployed capital against MAX_TOTAL_EXPOSURE; ETH chains together, BNB
            // apart). Was `used`, ETH plus BNB in one number.
            const { byCurrency } = getPortfolioExposure();

            res.json({
                positionLimit: {
                    used: posResult.count,
                    max: maxOpenPositions,
                },
                exposureLimit: {
                    usedByCurrency: byCurrency,
                    max: maxTotalExposure,
                },
                // Per chain { lossWei, thresholdWei, pct } (pct: the loss as a percentage of that chain's
                // breaker threshold); no amount summed over chains next to the percentage any more.
                dailyLoss: {
                    limitPct: dailyLossPct,
                    byChain: dailyLoss,
                },
            });
        }),
    );

    return router;
}
