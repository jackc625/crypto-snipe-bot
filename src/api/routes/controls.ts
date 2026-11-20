// src/api/routes/controls.ts
// Bot control routes for force sell and emergency sell (DASH-03, D-15, D-16).
// Force sell triggers market sell for a specific position.
// Emergency sell triggers market sell for ALL open positions.

import { Router, Request, Response } from 'express';
import type { ChainContext, DexConfig } from '../../chainRegistry';
import { db, getPauseState, setPauseState, clearPauseState, forceWalCheckpoint } from '../../utils/db';
import { clearAllTimersForToken } from '../../utils/exitManager';
import { executeFullSell, type FullSellReport } from '../../exitEngine';
import { positionDexUnresolved, storedPositionDex } from '../../utils/positionDex';
import { tradeRef } from '../../utils/positionRef';
import { logger } from '../../utils/logger';
// Phase 20 / Plan 20-05 / OPS-LIVE-09 — re-uses the shared sanitizer (already
// strips control chars + markdown specials + clamps to 120 chars, satisfying
// the plan's "max 200 chars + strip control chars" T-20 mitigation contract).
import { sanitizeReason } from '../../utils/honeypot/sanitize';
// Phase 20 / Plan 20-05 / OPS-LIVE-09 — fire-and-forget WS event so dashboard
// banner (Plan 20-06) flips within one round-trip; banner reconciles via
// GET /pause on reconnect.
import { broadcast } from '../ws/broadcaster';

const log = logger.child({ module: 'api:controls' });

/** DB row shape for pending trade query */
interface PendingTradeRow {
    id: number;
    token: string;
    chain: string;
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null;
}

/**
 * Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the DEX the position was bought on, from its stored
 * dex_name (storedPositionDex); a missing or unconfigured DEX is reported loudly and the sell is refused
 * (positionDexUnresolved), never routed through the chain's first DEX of the type.
 */
function findDex(ctx: ChainContext, trade: PendingTradeRow, where: string): DexConfig | null {
    const dex = storedPositionDex(ctx, trade);
    if (!dex) positionDexUnresolved(ctx, { tradeId: trade.id, token: trade.token, dexName: trade.dex_name, poolType: trade.pool_type, where });
    return dex;
}

/** The reply when the position's DEX is missing or not configured (D-37). */
const DEX_UNRESOLVED_ERROR = 'The position\'s stored DEX is missing or not configured on this chain; it is not sold through any other DEX (see the alert)';

/** The paused_by value Emergency Sell All writes (the banner names it, plan 24-18 Task 5). */
export const EMERGENCY_PAUSED_BY = 'emergency-sell';

/**
 * Plan 24-18 Task 5 (AUD-API-015, OD-65, D-48): set the global pause for Emergency Sell All, persisted like
 * POST /pause (the row, a WAL fsync so it survives a crash and restart) and broadcast with its time so the
 * banner reads "Paused by Emergency Sell All at <time>; press Resume to buy again". Never throws.
 */
function pauseForEmergency(emergencyLog: typeof log): { ok: true } | { ok: false; error: string } {
    try {
        const ts = Math.floor(Date.now() / 1000);
        const reason = 'Emergency Sell All pressed on the dashboard';
        setPauseState.run(ts, EMERGENCY_PAUSED_BY, reason);
        forceWalCheckpoint();
        broadcast('pause_state_change', { paused: true, pausedBy: EMERGENCY_PAUSED_BY, reason, pausedAt: ts });
        emergencyLog.warn({ pausedAt: ts, op: 'operator.emergency.paused' }, 'Emergency Sell All: buying paused before any position is selected');
        return { ok: true };
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        emergencyLog.error({ err, op: 'operator.emergency.pause-failed' }, 'Emergency Sell All could not set the pause; selling anyway');
        return { ok: false, error };
    }
}

/**
 * Build control routes for force sell and emergency sell.
 *
 * @param contexts -- Array of ChainContext for all enabled chains.
 */
export function controlRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    // Prepared statements for trade queries
    const getPendingTrade = db.prepare(
        'SELECT id, token, chain, pool_type, fee_tier, dex_name FROM trades WHERE id = ? AND status = ? AND action = ?',
    );
    const getAllPendingTrades = db.prepare(
        'SELECT id, token, chain, pool_type, fee_tier, dex_name FROM trades WHERE status = ? AND action = ?',
    );

    // ── POST /force-sell/:tradeId ── force sell a specific position (D-16) ──
    router.post('/force-sell/:tradeId', async (req: Request, res: Response) => {
        const tradeId = parseInt(String(req.params.tradeId), 10);
        if (isNaN(tradeId)) {
            res.status(400).json({ error: 'Invalid trade ID' });
            return;
        }

        const sellLog = log.child({ tradeId, action: 'force-sell' });

        try {
            // Query DB for the pending trade
            const trade = getPendingTrade.get(tradeId, 'pending', 'buy') as PendingTradeRow | undefined;
            if (!trade) {
                res.status(404).json({ error: 'Trade not found or already closed' });
                return;
            }

            // Find ChainContext for this trade's chain
            const ctx = contexts.find((c) => c.chain.name === trade.chain);
            if (!ctx) {
                res.status(500).json({ error: 'Chain not available' });
                return;
            }

            // Find appropriate DexConfig
            const dex = findDex(ctx, trade, 'dashboard force-sell');
            if (!dex) {
                res.status(409).json({ error: DEX_UNRESOLVED_ERROR });
                return;
            }

            // Critical sell safety sequence per Pitfall 3:
            // 1. Clear exit monitor timers FIRST to eliminate race with exit engine
            clearAllTimersForToken(trade.chain, trade.token);
            sellLog.info({ token: trade.token, chain: trade.chain }, 'Cleared exit timers for force sell');

            // 2. Execute the sell (executeFullSell handles its own lock acquisition/release). Plan 24-18 Task 4
            // (AUD-EXIT-008, OD-41, D-47): an operator sell, never skipped by the routine retry pause; when it does
            // not sell, the reply and the log name the real reason from executeFullSell's report.
            const report: FullSellReport = { sold: null, reason: null };
            const success = await executeFullSell(
                ctx,
                dex,
                trade.token,
                trade.fee_tier,
                'operator-sell',
                tradeRef(tradeId),
                'Force sell triggered via dashboard',
                { report },
            );

            if (success) {
                sellLog.info({ token: trade.token, chain: trade.chain }, 'Force sell completed');
                res.json({ ok: true, tradeId, token: trade.token, chain: trade.chain });
            } else {
                const why = report.reason ?? 'not sold (see the log)';
                sellLog.warn({ token: trade.token, chain: trade.chain, reason: why, closed: report.sold === true, op: 'operator.sell.not-sold' }, 'Force sell did not sell the position');
                res.status(409).json({ error: `Force sell did not sell the position: ${why}`, reason: why, closed: report.sold === true });
            }
        } catch (err) {
            sellLog.error({ err }, 'Force sell failed');
            res.status(500).json({
                error: 'Force sell failed: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── POST /emergency-sell ── sell ALL open positions (D-15) ───────────
    router.post('/emergency-sell', async (_req: Request, res: Response) => {
        const emergencyLog = log.child({ action: 'emergency-sell' });

        // Plan 24-18 Task 5 (AUD-API-015, OD-65, D-48): Emergency Sell All stops buying first. The global pause is
        // set (persisted and fsynced like POST /pause, broadcast to the banner) before any position is selected, so
        // a launch that arrives while the sells run is not bought: every buy path re-reads the pause (the kill-switch
        // checkpoints and the re-check inside the nonce lock right before signing). A failed pause write never holds
        // the sells back: selling what is held comes first, and the reply and the log name the failure.
        const pause = pauseForEmergency(emergencyLog);

        try {
            const trades = getAllPendingTrades.all('pending', 'buy') as PendingTradeRow[];

            if (trades.length === 0) {
                res.json({ ok: true, sold: 0, failed: 0, message: 'No open positions to sell', paused: pause.ok, ...(pause.ok ? {} : { pauseError: pause.error }) });
                return;
            }

            emergencyLog.info({ positionCount: trades.length }, 'Emergency sell initiated');

            let successes = 0;
            let failures = 0;
            const errorDetails: Array<{ tradeId: number; token: string; chain: string; error: string }> = [];

            // Sequential execution is safer for sell mutex management (avoids lock contention)
            for (const trade of trades) {
                try {
                    const ctx = contexts.find((c) => c.chain.name === trade.chain);
                    if (!ctx) {
                        failures++;
                        errorDetails.push({
                            tradeId: trade.id,
                            token: trade.token,
                            chain: trade.chain,
                            error: 'Chain not available',
                        });
                        continue;
                    }

                    const dex = findDex(ctx, trade, 'dashboard emergency-sell');
                    if (!dex) {
                        failures++;
                        errorDetails.push({
                            tradeId: trade.id,
                            token: trade.token,
                            chain: trade.chain,
                            error: DEX_UNRESOLVED_ERROR,
                        });
                        continue;
                    }

                    // Pitfall 3: clear timers first, then sell
                    clearAllTimersForToken(trade.chain, trade.token);

                    // Plan 24-18 Task 4 (AUD-EXIT-008, OD-41, D-47): an operator sell, never skipped by the routine
                    // retry pause; a position not sold reports executeFullSell's real reason.
                    const report: FullSellReport = { sold: null, reason: null };
                    const success = await executeFullSell(
                        ctx,
                        dex,
                        trade.token,
                        trade.fee_tier,
                        'operator-emergency',
                        tradeRef(trade.id),
                        'Emergency sell-all triggered via dashboard',
                        { report },
                    );

                    if (success) {
                        successes++;
                    } else {
                        failures++;
                        const why = report.reason ?? 'not sold (see the log)';
                        emergencyLog.warn({ tradeId: trade.id, token: trade.token, chain: trade.chain, reason: why, op: 'operator.emergency.not-sold' }, 'Emergency sell did not sell a position');
                        errorDetails.push({
                            tradeId: trade.id,
                            token: trade.token,
                            chain: trade.chain,
                            error: why,
                        });
                    }
                } catch (err) {
                    failures++;
                    errorDetails.push({
                        tradeId: trade.id,
                        token: trade.token,
                        chain: trade.chain,
                        error: err instanceof Error ? err.message : String(err),
                    });
                }
            }

            emergencyLog.info({ successes, failures }, 'Emergency sell completed');

            if (failures > 0) {
                // Per UI-SPEC error state copy
                res.json({
                    ok: false,
                    sold: successes,
                    failed: failures,
                    errors: errorDetails,
                    message: `Emergency sell encountered errors. ${failures} of ${trades.length} positions may not have been sold. Check the bot logs immediately.`,
                    paused: pause.ok,
                    ...(pause.ok ? {} : { pauseError: pause.error }),
                });
            } else {
                res.json({
                    ok: true,
                    sold: successes,
                    failed: 0,
                    errors: [],
                    paused: pause.ok,
                    ...(pause.ok ? {} : { pauseError: pause.error }),
                });
            }
        } catch (err) {
            emergencyLog.error({ err }, 'Emergency sell failed');
            res.status(500).json({
                error: 'Emergency sell failed: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── POST /pause ── flip global pause flag (Phase 20 / OPS-LIVE-09) ────
    // Auth: implicit via `apiRouter.use(authMiddleware)` in server.ts.
    // T-20 mitigation: reason field is sanitized (strip control chars + clamp
    // to 120 chars per the shared sanitizeReason helper — well under the
    // plan's 200-char ceiling).
    // WS broadcast: dashboard banner (Plan 20-06) reacts within one round-trip.
    router.post('/pause', async (req: Request, res: Response) => {
        const pauseLog = log.child({ action: 'pause' });
        try {
            const body = req.body as { reason?: string; pausedBy?: string };
            // WR-05 fix: previously `String(body.pausedBy ?? 'dashboard')` would
            // coerce ANY type (e.g. number 12345 from a curl misuse) into the
            // paused_by column, which violates the documented union type in
            // dashboard/src/types/api.ts (`'dashboard' | 'cli' | 'preflight' |
            // 'manual' | null`). Same `String(null)` → 'null' problem for
            // reason. Validate strictly: only accept string types, then clamp
            // pausedBy to the allowlist (fallback 'manual').
            const ALLOWED_PAUSED_BY = new Set(['dashboard', 'cli', 'preflight', 'manual']);
            const rawPausedBy = typeof body.pausedBy === 'string' ? body.pausedBy : 'manual';
            const pausedBy = ALLOWED_PAUSED_BY.has(rawPausedBy) ? rawPausedBy : 'manual';
            const rawReason = typeof body.reason === 'string' ? body.reason : 'manual operator pause';
            const reason = sanitizeReason(rawReason);
            const ts = Math.floor(Date.now() / 1000);
            setPauseState.run(ts, pausedBy, reason);
            // CR-04: force WAL fsync so the pause flag survives SIGKILL + restart
            // per the D-PAUSED-RESTART kill-switch contract.
            forceWalCheckpoint();
            broadcast('pause_state_change', { paused: true, pausedBy, reason });
            pauseLog.info({ pausedBy, reason }, 'Bot paused via API');
            res.json({ ok: true, paused: true, pausedBy, reason });
        } catch (err) {
            pauseLog.error({ err }, 'Pause failed');
            res.status(500).json({
                error: 'Pause failed: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── POST /resume ── clear pause flag (Phase 20 / OPS-LIVE-09) ─────────
    router.post('/resume', async (_req: Request, res: Response) => {
        const resumeLog = log.child({ action: 'resume' });
        try {
            clearPauseState.run();
            // CR-04: force WAL fsync so the resume survives SIGKILL + restart
            // (otherwise a lost resume write leaves the bot paused after restart,
            // which is the SAFE direction — but symmetry with /pause matters).
            forceWalCheckpoint();
            broadcast('pause_state_change', { paused: false });
            resumeLog.info('Bot resumed via API');
            res.json({ ok: true, paused: false });
        } catch (err) {
            resumeLog.error({ err }, 'Resume failed');
            res.status(500).json({
                error: 'Resume failed: ' + (err instanceof Error ? err.message : String(err)),
            });
        }
    });

    // ── GET /pause ── dashboard banner initial-state read path (Phase 20 D-PAUSE-UI) ──
    // WR-02 fix: previously, if getPauseState.get() threw (DB locked, file
    // deleted mid-run, corruption recovery), the error propagated to the
    // Express default handler → useWebSocket.refreshFromRest swallowed the
    // non-200 silently → pauseState stayed null → banner showed "no pause"
    // when the bot might actually be paused on disk. Fail-CLOSED: on DB
    // read failure return 503 + paused:true so the banner is sticky and the
    // operator can investigate via logs.
    router.get('/pause', (_req: Request, res: Response) => {
        try {
            const row = getPauseState.get() as {
                paused: number;
                paused_at: number | null;
                paused_by: string | null;
                reason: string | null;
            };
            res.json({
                paused: row.paused === 1,
                pausedAt: row.paused_at,
                pausedBy: row.paused_by,
                reason: row.reason,
            });
        } catch (err) {
            log.error({ err }, 'GET /pause: DB read failed');
            res.status(503).json({
                paused: true,
                pausedAt: null,
                pausedBy: 'unknown',
                reason: 'pause-state DB read failed; see server logs',
            });
        }
    });

    return router;
}
