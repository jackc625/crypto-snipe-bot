// Phase 27 plan 27-21: the boot's periodic checks, each a repeating loop over every enabled chain's
// context. Moved here from src/app/orchestrator.ts (startMultiChainBot) so each tick can be driven on
// its own under fake timers.
import type { ChainContext } from '../chain/index.ts';
import { escalate } from '../infra/escalate.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { every, type TimerHandle } from '../infra/timers.ts';
import { createMevStrategy } from '../submission/txManager.ts';

/** The periodic MEV health check's interval (D-07): 5 minutes. */
const MEV_HEALTH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * One periodic MEV health check over `contexts` (D-07). AUD-BUY-005 (D-01): each chain's step is
 * contained, so one chain's failure neither ends the bot nor skips the other chains.
 */
function mevHealthTick(contexts: readonly ChainContext[]): () => Promise<void> {
    return async () => {
        for (const ctx of contexts) {
            try {
                const strategy = createMevStrategy(ctx.chain);
                const healthy = await strategy.healthCheck();
                if (!healthy) {
                    ctx.log.warn('MEV service unreachable during periodic check');
                    await sendCtxAlert(ctx, 'MEV service unreachable -- snipes will be rejected');
                }
            } catch (err) {
                escalate(ctx, 'mev.health-check.failed', err, 'PERIODIC MEV HEALTH CHECK FAILED: retried at the next check');
            }
        }
    };
}

/** Starts the periodic MEV health check every 5 minutes (D-07) over `contexts`. */
export function startMevHealthCheck(contexts: readonly ChainContext[]): TimerHandle {
    return every('mev.health-check', MEV_HEALTH_INTERVAL_MS, mevHealthTick(contexts));
}
