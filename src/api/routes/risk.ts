// src/api/routes/risk.ts
// Risk data API routes for the monitoring dashboard (DASH-04).
// GET /api/risk/exposure -- portfolio exposure for donut chart (D-33)
// GET /api/risk/pnl -- cumulative P&L data points for line chart (D-31, D-32)
// GET /api/risk/limits -- position limit and daily loss utilization

import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ChainContext } from '../../chainRegistry';
import { getPortfolioExposure, getRiskLimits } from '../../riskManager';
import { getPnLChartData, getOpenPositionCount, totalExposureWei, dailyRealizedLossWei } from '../../utils/db';
import { weiToEth } from '../../utils/amounts';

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
    'all': undefined,
};

/**
 * Factory function for risk routes.
 * Mounts at /api/risk (parent handles prefix).
 */
export function riskRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    // GET /exposure -- Portfolio exposure total and by-chain breakdown (D-33 donut chart)
    router.get('/exposure', asyncHandler(async (_req: Request, res: Response) => {
        const exposure = getPortfolioExposure();

        res.json({
            total: exposure.total,
            byChain: exposure.byChain,
        });
    }));

    // GET /pnl -- Cumulative P&L data points for line chart (D-31, D-32, D-07)
    router.get('/pnl', asyncHandler(async (req: Request, res: Response) => {
        const range = (req.query.range as string) || '7d';
        const validRanges = ['24h', '7d', '30d', 'all'];
        const effectiveRange = validRanges.includes(range) ? range : '7d';

        // Calculate fromTimestamp based on range
        const rangeMs = RANGE_MS[effectiveRange];
        const fromTimestamp = rangeMs !== undefined
            ? Math.floor((Date.now() - rangeMs) / 1000)
            : undefined;

        // D-07: Use per-event chart data query (includes partial_sell events)
        const sellEvents = getPnLChartData(fromTimestamp);

        // Build cumulative P&L data points with pro-rated buy cost (D-07). Plan 24-09 Task 8 (AUD-DB-002,
        // OD-58, D-21): the amounts are wei, read through src/utils/amounts.ts, and each event's P&L is
        // computed in BigInt and shown in ETH; the even split by sell count is today's formula (plan
        // 24-09 Task 9 replaces it with the position's cost shares).
        let runningSum = 0;
        const dataPoints = sellEvents.map(e => {
            // Pro-rate buy cost equally across all sell events for this position
            const sellCount = BigInt(e.total_sells);
            const eventPnlWei = e.sell_revenue_wei - e.buy_cost_wei / sellCount - e.buy_gas_wei / sellCount - e.sell_gas_wei;
            runningSum += weiToEth(eventPnlWei);
            return {
                time: e.sell_time,       // epoch seconds for Lightweight Charts
                value: Math.round(runningSum * 1e8) / 1e8, // avoid floating point drift
            };
        });

        res.json({ dataPoints, range: effectiveRange });
    }));

    // GET /limits -- Position limit, exposure limit, and daily loss utilization
    router.get('/limits', asyncHandler(async (_req: Request, res: Response) => {
        // Phase 24 plan 24-09 Task 2 (AUD-API-003, OD-25, D-20): the limits the risk gate enforces,
        // asked from the risk manager (parsed once at load), never re-read from the environment.
        const { maxOpenPositions, maxTotalExposure, dailyLossPct } = getRiskLimits();

        // Current open positions
        const posResult = getOpenPositionCount.get() as { count: number };

        // Current total exposure
        const exposureEth = weiToEth(totalExposureWei());

        // Daily realized loss: sum across all enabled chains
        const oneDayAgoMs = Date.now() - 86400000;
        const oneDayAgoSec = Math.floor(oneDayAgoMs / 1000);
        let totalDailyLoss = 0;
        for (const ctx of contexts) {
            if (ctx.chain.enabled) {
                totalDailyLoss += weiToEth(dailyRealizedLossWei(ctx.chain.name, oneDayAgoSec));
            }
        }

        res.json({
            positionLimit: {
                used: posResult.count,
                max: maxOpenPositions,
            },
            exposureLimit: {
                used: Math.round(exposureEth * 10000) / 10000,
                max: maxTotalExposure,
            },
            dailyLoss: {
                used: Math.round(totalDailyLoss * 10000) / 10000,
                limitPct: dailyLossPct,
            },
        });
    }));

    return router;
}
