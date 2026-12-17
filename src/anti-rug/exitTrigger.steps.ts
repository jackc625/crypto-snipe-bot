import type { RugEvaluation } from './types.ts';
import { logger } from '../infra/logger.ts';

export const log = logger.child({ module: 'antiRug:exitTrigger' });

/**
 * Compute the human-readable reasonDetail string passed downstream into
 * executeFullSell and surfaced via the [ANTI-RUG EXIT] Telegram alert plus
 * the trades-row reasonDetail column.
 *
 * Slippage source preference:
 *   1. V3 sell-sim slippage (`sellSimSlippagePct`) when present (V3 path).
 *   2. V2 reserves percent below threshold (`v2ReservePctBelow`) as the V2
 *      fallback.
 *   3. Literal 'n/a' when neither is set (defensive — never expected on the
 *      'unsafe' verdict branch because the multi-signal AND chain requires
 *      one of the two).
 */
export function formatReasonDetail(evaluation: RugEvaluation): string {
    // Only the 'allowlisted' / 'unsafe' / 'safe' variants carry `signals`;
    // the 'unknown' variant does not. Guard via `'signals' in evaluation`.
    if (!('signals' in evaluation)) {
        return `Anti-rug verdict='${evaluation.verdict}'`;
    }
    const { signals } = evaluation;
    const slippage = signals.sellSimSlippagePct ?? signals.v2ReservePctBelow ?? 'n/a';
    return `LP removed ${signals.lpRemovedPct}% by ${signals.destination}; ${slippage}% sell-sim/reserves slippage`;
}
