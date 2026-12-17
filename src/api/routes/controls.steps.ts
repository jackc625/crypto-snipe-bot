import type { ChainContext, DexConfig } from '../../chain/index.ts';
import { getPauseState, setPauseState, forceWalCheckpoint } from '../../infra/db/index.ts';
import { positionDexUnresolved, storedPositionDex } from '../../chain/positionDex.ts';
import { logger } from '../../infra/logger.ts';
import { broadcast } from '../../infra/broadcast.ts';

export const log = logger.child({ module: 'api:controls' });

/** DB row shape for pending trade query */
export interface PendingTradeRow {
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
export function findDex(ctx: ChainContext, trade: PendingTradeRow, where: string): DexConfig | null {
    const dex = storedPositionDex(ctx, trade);
    if (!dex) positionDexUnresolved(ctx, { tradeId: trade.id, token: trade.token, dexName: trade.dex_name, poolType: trade.pool_type, where });
    return dex;
}

/** The reply when the position's DEX is missing or not configured (D-37). */
export const DEX_UNRESOLVED_ERROR =
    "The position's stored DEX is missing or not configured on this chain; it is not sold through any other DEX (see the alert)";

/** The paused_by value Emergency Sell All writes (the banner names it, plan 24-18 Task 5). */
const EMERGENCY_PAUSED_BY = 'emergency-sell';

/**
 * Plan 24-18 Task 5 (AUD-API-015, OD-65, D-48): set the global pause for Emergency Sell All, persisted like
 * POST /pause (the row, a WAL fsync so it survives a crash and restart) and broadcast with its time so the
 * banner reads "Paused by Emergency Sell All at <time>; press Resume to buy again". Never throws.
 */
export function pauseForEmergency(emergencyLog: typeof log): { ok: true } | { ok: false; error: string } {
    try {
        // Plan 24-28 Task 2 (AUD-API-031, 24-REVIEW.md IN-42): a press while buying is already paused by Emergency
        // Sell All keeps that pause as it is, so paused_at (and the banner's time) stays the time buying stopped.
        const current = getPauseState.get() as { paused: number; paused_at: number | null; paused_by: string | null } | undefined;
        if (current !== undefined && current.paused === 1 && current.paused_by === EMERGENCY_PAUSED_BY) {
            emergencyLog.info(
                { pausedAt: current.paused_at, op: 'operator.emergency.already-paused' },
                'Emergency Sell All: buying is already paused by Emergency Sell All; the pause is kept as it is',
            );
            return { ok: true };
        }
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
