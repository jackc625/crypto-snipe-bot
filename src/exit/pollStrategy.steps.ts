import { positionKey } from '../chain/positionRef.ts';
import { type ExitStateData, stateRef } from './strategyMath.ts';

/**
 * Format detailed exit reason for Telegram notification.
 * Per D-26: includes strategy context.
 */
export function formatExitReason(
    reason: string,
    ctx: { entryPrice: number; highWaterMark: number; currentPrice: number; priceMultiple: number; effectivePct?: number },
): string {
    const pnlPct = (((ctx.currentPrice - ctx.entryPrice) / ctx.entryPrice) * 100).toFixed(1);
    const sign = ctx.currentPrice >= ctx.entryPrice ? '+' : '';

    switch (reason) {
        case 'trailing-stop': {
            const pullback = (((ctx.highWaterMark - ctx.currentPrice) / ctx.highWaterMark) * 100).toFixed(1);
            return `Trailing stop: peak ${ctx.highWaterMark.toFixed(0)}, pullback ${pullback}% (threshold ${ctx.effectivePct?.toFixed(1)}%) | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        }
        case 'stop-loss':
            return `Fixed stop-loss at ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        case 'urgency-market-sell':
            return `Urgency market sell at 30min deadline | ${ctx.priceMultiple.toFixed(2)}x (${sign}${pnlPct}%)`;
        default:
            return `Exit: ${reason} at ${ctx.priceMultiple.toFixed(2)}x`;
    }
}

export function intentLogFields(state: ExitStateData): { position?: string; intentId?: number } {
    // Plan 24-10: an intent-identity position names itself on its trigger lines; a trade position's
    // lines are unchanged.
    const ref = stateRef(state);
    return ref.kind === 'intent' ? { position: positionKey(ref), intentId: ref.intentId } : {};
}
