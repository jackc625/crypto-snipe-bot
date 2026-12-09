// src/utils/positionDex.ts
//
// Phase 24 plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37 "stored-dex"): the DEX of an existing position.
// Every place that acts on a position the wallet already holds (the boot resume of its exit monitor and of
// its anti-rug registration, the anti-rug re-baseline at restart, the reorg restore, the buy-intent
// recovery, and the dashboard force-sell and emergency-sell) resolves the DEX from the position's stored
// dex_name here, never "the chain's first V2 or V3 DEX". A missing or unconfigured DEX is reported loudly
// (positionDexUnresolved) and the position is left failed-held for a manual decision: alert-only, the path
// D-37 rules when no operator backfill ruling exists (the D-37 data check, r9/dex-name-check.json, found
// no trades row without dex_name).

import type { ChainContext, DexConfig } from '../chainRegistry';
import { getExitState, markExitFailedHeld } from './db';
import { logger } from './logger';
import { sendCtxAlert } from './notifier';

const log = logger.child({ module: 'positionDex' });

/** What a stored trade row (or buy intent) says about the DEX it was bought on. */
export interface StoredDexRow {
    dex_name: string | null;
    pool_type: string | null;
}

/**
 * The configured DEX of the position's stored dex_name (and its pool type, when the row has one) on this
 * chain, or null when the row names none or the named DEX is not configured. Never guesses. The fee tier
 * is the row's own (a V3 row with none is refused by the sell itself, D-35).
 */
export function storedPositionDex(ctx: ChainContext, row: StoredDexRow): DexConfig | null {
    if (row.dex_name === null || row.dex_name === undefined || row.dex_name === '') return null;
    const type = row.pool_type === 'v2' || row.pool_type === 'v3' ? row.pool_type : null;
    return ctx.chain.dexes.find((d) => d.name === row.dex_name && (type === null || d.dexType === type)) ?? null;
}

/** Positions whose unresolved DEX was already alerted in this process (keyed chain:trade). */
const dexUnresolvedAlerted = new Set<string>();

/** Test-only: forget which positions were alerted. */
export function _resetPositionDexForTesting(): void {
    dexUnresolvedAlerted.clear();
}

/**
 * A position whose stored DEX is missing or not configured. Logged at error every time (op
 * exit.dex.unresolved, naming where it was found); alerted loudly once per position per process (the
 * alert is sent without being awaited, a failure contained); the position is left failed-held
 * (exit_status 'exit_failed_held') once, for a manual decision. Nothing quotes, monitors, registers or
 * sells it through another DEX.
 */
export function positionDexUnresolved(
    ctx: ChainContext,
    p: { tradeId: number | null; token: string; dexName: string | null; poolType: string | null; where: string },
): void {
    const key = `${ctx.chain.name}:${p.tradeId ?? p.token.toLowerCase()}`;
    const first = !dexUnresolvedAlerted.has(key);
    ctx.log.error(
        { token: p.token, tradeId: p.tradeId, dexName: p.dexName, poolType: p.poolType, where: p.where, alerted: first, op: 'exit.dex.unresolved' },
        "The position's stored DEX is missing or not configured: it is not quoted, monitored or sold through any other DEX (never guessed)",
    );
    if (!first) return;
    dexUnresolvedAlerted.add(key);
    if (p.tradeId !== null && getExitState.get(p.tradeId)) markExitFailedHeld.run(p.tradeId);
    const message =
        `*[EXIT DEX UNRESOLVED]* \`${p.token}\` (trade ${p.tradeId ?? 'none'}) on ${ctx.chain.name}: its stored DEX ` +
        `(dex_name ${p.dexName ?? 'missing'}, pool type ${p.poolType ?? 'unknown'}) is ${p.dexName ? 'not configured on this chain' : 'missing'}, ` +
        `so the position is NOT quoted, monitored or sold through any other DEX (D-37: never guessed); found at ${p.where}. ` +
        `It is left held (failed-held) for your decision: sell it by hand on the DEX it was bought on, or restore that DEX's configuration and restart.`;
    const failed = (err: unknown): void => log.warn({ err, chain: ctx.chain.name, op: 'exit.alert.failed' }, 'Unresolved-DEX alert failed (not awaited)');
    try {
        void Promise.resolve(sendCtxAlert(ctx, message)).catch(failed);
    } catch (err) {
        failed(err);
    }
}
