// src/api/routes/controls.ts
// Bot control routes for force sell and emergency sell (DASH-03, D-15, D-16).
// Force sell triggers market sell for a specific position.
// Emergency sell triggers market sell for ALL open positions.

import { Router, type Request, type Response } from 'express';
import type { ChainContext } from '../../chain/index.ts';
import { requireDb } from '../../infra/db/index.ts';
import { getEmergencyJob, getRunningEmergencyJob } from '../emergencyJob.ts';
import { handleEmergencySell, handleForceSell, handlePause, handlePauseRead, handleResume } from './controls.steps.ts';

/**
 * Build control routes for force sell and emergency sell.
 *
 * @param contexts -- Array of ChainContext for all enabled chains.
 */
export function controlRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    // Prepared statements for trade queries
    const getPendingTrade = requireDb().prepare(
        'SELECT id, token, chain, pool_type, fee_tier, dex_name FROM trades WHERE id = ? AND status = ? AND action = ?',
    );
    const getAllPendingTrades = requireDb().prepare('SELECT id, token, chain, pool_type, fee_tier, dex_name FROM trades WHERE status = ? AND action = ?');

    // ── POST /force-sell/:tradeId ── force sell a specific position (D-16) ──
    router.post('/force-sell/:tradeId', (req: Request, res: Response) => handleForceSell(contexts, getPendingTrade, req, res));

    // ── POST /emergency-sell ── sell ALL open positions (D-15) ───────────
    // Plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): one bounded, idempotent background job (src/api/emergencyJob.ts).
    // The answer comes at once with the job id; a press while a job runs answers the same job id. Progress:
    // GET /jobs/:jobId.
    router.post('/emergency-sell', (_req: Request, res: Response) => {
        handleEmergencySell(contexts, getAllPendingTrades, res);
    });

    // ── GET /jobs/current ── the Emergency Sell All job running now, or null (plan 24-28 Task 6, AUD-DASH-019) ──
    // Read by Chain Controls when it mounts, so a reload re-attaches the job panel without a new press. Registered
    // before /jobs/:jobId, which would otherwise read "current" as a job id.
    router.get('/jobs/current', (_req: Request, res: Response) => {
        res.json({ job: getRunningEmergencyJob() });
    });

    // ── GET /jobs/:jobId ── the Emergency Sell All job's progress (plan 24-18 Task 6, D-48) ──
    router.get('/jobs/:jobId', (req: Request, res: Response) => {
        const job = getEmergencyJob(String(req.params.jobId));
        if (!job) {
            res.status(404).json({ error: 'No such job' });
            return;
        }
        res.json(job);
    });

    // ── POST /pause ── flip global pause flag (Phase 20 / OPS-LIVE-09) ────
    // Auth: implicit via `apiRouter.use(authMiddleware)` in server.ts.
    // T-20 mitigation: reason field is sanitized (strip control chars + clamp
    // to 120 chars per the shared sanitizeReason helper — well under the
    // plan's 200-char ceiling).
    // WS broadcast: dashboard banner (Plan 20-06) reacts within one round-trip.
    router.post('/pause', (req: Request, res: Response) => handlePause(req, res));

    // ── POST /resume ── clear pause flag (Phase 20 / OPS-LIVE-09) ─────────
    router.post('/resume', (_req: Request, res: Response) => handleResume(res));

    // ── GET /pause ── dashboard banner initial-state read path (Phase 20 D-PAUSE-UI) ──
    // WR-02 fix: previously, if getPauseState.get() threw (DB locked, file
    // deleted mid-run, corruption recovery), the error propagated to the
    // Express default handler → useWebSocket.refreshFromRest swallowed the
    // non-200 silently → pauseState stayed null → banner showed "no pause"
    // when the bot might actually be paused on disk. Fail-CLOSED: on DB
    // read failure return 503 + paused:true so the banner is sticky and the
    // operator can investigate via logs.
    router.get('/pause', (_req: Request, res: Response) => {
        handlePauseRead(res);
    });

    return router;
}
