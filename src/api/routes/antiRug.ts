// src/api/routes/antiRug.ts
// Phase 19 / Plan 19-06 — Express router for anti-rug operator surfaces.
//
// Routes:
//   POST /api/anti-rug/circuit-breaker/:chain/reset
//     — Manual operator reset of a tripped circuit breaker per D-VIS-CB-TRIPPED.
//     Returns 404 if chain unknown, 409 if CB not currently tripped, 200 on
//     success (calls resetCircuitBreaker(ctx)), 500 if the underlying reset
//     throws.
//
//   GET /api/anti-rug/circuit-breaker
//     — Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): every enabled chain whose breaker trip stands,
//     persisted across restarts: { trips: { [chain]: { chain, triggers, windowHours, triggerCount,
//     trippedAt } } } (the cb_tripped payload shape). The dashboard reads it on connect, so a trip
//     made before a restart or while no tab was open shows in the banner.
//
//   GET /api/anti-rug/events/:chain
//     — Returns the most recent trigger events from the circuit-breaker ring
//     buffer for the given chain (Plan 19-05's getRecentTriggers export).
//     Used by the Anti-Rug Monitor tile + the CB-reset modal as the canonical
//     source-of-truth for "what just happened". Bounded by
//     ctx.chain.antiRug.circuitBreakerTriggers (default 3) per Warning 11.
//
//   GET /api/anti-rug/dry-run-events/:chain[?limit=N]
//     — Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the chain's recorded dry-run detections, newest
//     first (limit default 200, at most 1000): { chain, events: [{ id, chain, token, pool, block,
//     detectedAt, signals: [{ name, value }], verdict, tradeId, priceAtDetection, outcome, outcomeAt }] },
//     outcome being null while pending, else the stored outcome (src/anti-rug/dryRunOutcomes.ts). The
//     dashboard's dry-run review panel reads it, so the evidence survives restarts and closed tabs.
//
// Auth: Inherits authMiddleware from src/api/server.ts (mounted at /api/*).
//
// References:
//   - .planning/REQUIREMENTS.md ANTIRUG-09, ANTIRUG-10
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-CONTEXT.md
//       D-VIS-CB-TRIPPED, D-DRY-TELEMETRY
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md
//       §"src/api/routes/antiRug.ts" (lines 857-902)
//   - src/api/routes/controls.ts:39-221 — factory pattern + 51-111 force-sell
//     bridge to executeFullSell analog
//   - src/anti-rug/circuitBreaker.ts — resetCircuitBreaker,
//     isCircuitBreakerTripped, getRecentTriggers public surface

import { Router, type Request, type Response } from 'express';
import type { ChainContext } from '../../chain/index.ts';
import { resetCircuitBreaker, isCircuitBreakerTripped, getRecentTriggers, getCircuitBreakerTrip } from '../../anti-rug/circuitBreaker.ts';
import { logger } from '../../infra/logger.ts';
import { selectDryRunEvents, type DryRunEventRow } from '../../infra/db/index.ts';

const log = logger.child({ module: 'api:antirug' });

/** GET /dry-run-events/:chain page size: default and maximum. */
const DRY_RUN_EVENTS_DEFAULT_LIMIT = 200;
const DRY_RUN_EVENTS_MAX_LIMIT = 1000;

/** Plan 28-11 (QUAL-01): a query value as String() gives it (Express parses a repeated or nested key to a list or object). */
function queryText(value: unknown): string {
    return String(value);
}

/** A stored JSON column, parsed; a value that does not parse is returned as its text, flagged. */
function parseStored(text: string | null): unknown {
    if (text === null) return null;
    try {
        return JSON.parse(text);
    } catch {
        return { unparsed: text };
    }
}

/** One dry-run detection as the dashboard reads it. */
function dryRunEventView(row: DryRunEventRow): Record<string, unknown> {
    return {
        id: row.id,
        chain: row.chain,
        token: row.token,
        pool: row.pool,
        block: row.block,
        detectedAt: row.detected_at,
        signals: parseStored(row.signals_json),
        verdict: row.verdict,
        tradeId: row.trade_id,
        priceAtDetection: row.price_at_detection,
        outcome: parseStored(row.outcome_json),
        outcomeAt: row.outcome_at,
    };
}

/**
 * Build the /api/anti-rug router.
 *
 * @param contexts -- Array of ChainContext for all enabled chains.
 */
export function antiRugRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    // ── POST /circuit-breaker/:chain/reset ── operator-initiated CB reset ──
    router.post('/circuit-breaker/:chain/reset', async (req: Request, res: Response) => {
        const chainName = String(req.params.chain);
        const ctx = contexts.find((c) => c.chain.name === chainName);
        if (!ctx) {
            res.status(404).json({ error: 'Chain not found' });
            return;
        }

        if (!isCircuitBreakerTripped(chainName)) {
            res.status(409).json({
                error: 'Circuit breaker not currently tripped on this chain',
            });
            return;
        }

        try {
            resetCircuitBreaker(ctx);
            log.info({ chain: chainName, op: 'cb-reset' }, 'Circuit breaker reset via dashboard');
            res.json({ ok: true, chain: chainName });
        } catch (err) {
            log.error({ err, chain: chainName }, 'CB reset failed');
            res.status(500).json({
                error: 'Reset failed: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── GET /circuit-breaker ── every standing (persisted) breaker trip, plan 24-19 Task 9 ──
    router.get('/circuit-breaker', async (_req: Request, res: Response) => {
        try {
            const trips: Record<string, { chain: string; triggers: unknown[]; windowHours: number; triggerCount: number; trippedAt: number | null }> = {};
            for (const ctx of contexts) {
                const trip = getCircuitBreakerTrip(ctx.chain.name);
                if (!trip) continue;
                trips[ctx.chain.name] = {
                    chain: ctx.chain.name,
                    triggers: trip.triggers,
                    windowHours: ctx.chain.antiRug.circuitBreakerWindowHours,
                    triggerCount: trip.triggers.length,
                    trippedAt: trip.trippedAt,
                };
            }
            res.json({ trips });
        } catch (err) {
            log.error({ err }, 'GET /circuit-breaker failed');
            res.status(500).json({
                error: 'Failed to load circuit breaker state: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── GET /events/:chain ── most recent trigger ring buffer for this chain ──
    router.get('/events/:chain', async (req: Request, res: Response) => {
        const chainName = String(req.params.chain);
        const ctx = contexts.find((c) => c.chain.name === chainName);
        if (!ctx) {
            res.status(404).json({ error: 'Chain not found' });
            return;
        }

        try {
            const events = getRecentTriggers(chainName);
            res.json({ chain: chainName, events });
        } catch (err) {
            log.error({ err, chain: chainName }, 'GET /events failed');
            res.status(500).json({
                error: 'Failed to load events: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── GET /dry-run-events/:chain ── recorded dry-run detections and outcomes, plan 24-19 Task 10 ──
    router.get('/dry-run-events/:chain', async (req: Request, res: Response) => {
        const chainName = String(req.params.chain);
        const ctx = contexts.find((c) => c.chain.name === chainName);
        if (!ctx) {
            res.status(404).json({ error: 'Chain not found' });
            return;
        }
        const rawLimit = req.query.limit;
        let limit = DRY_RUN_EVENTS_DEFAULT_LIMIT;
        if (rawLimit !== undefined) {
            const text = queryText(rawLimit);
            const n = Number(text);
            if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(n) || n < 1) {
                res.status(400).json({ error: `limit must be a whole number from 1 to ${DRY_RUN_EVENTS_MAX_LIMIT}` });
                return;
            }
            limit = Math.min(n, DRY_RUN_EVENTS_MAX_LIMIT);
        }
        try {
            res.json({ chain: chainName, events: selectDryRunEvents(chainName, limit).map(dryRunEventView) });
        } catch (err) {
            log.error({ err, chain: chainName }, 'GET /dry-run-events failed');
            res.status(500).json({
                error: 'Failed to load dry-run events: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    return router;
}
