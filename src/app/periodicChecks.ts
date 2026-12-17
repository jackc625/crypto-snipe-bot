// Phase 27 plan 27-21: the boot's periodic checks, each a repeating loop over every enabled chain's
// context. Moved here from src/app/orchestrator.ts (startMultiChainBot) so each tick can be driven on
// its own under fake timers.
//
// Card OD-80 (decided skip-in-flight, D-26; AC-33 to AC-35): each loop follows the D-33 skip rule of
// the exit poll (src/exit/monitor.ts pollTick). A tick that comes while the previous tick of the same
// loop still runs is dropped (not queued, not caught up) and logged at debug with a dotted op; the
// in-flight flag is cleared in finally. NAC-9: every await in a guarded tick is bounded, so a call
// that never answers cannot silence its loop for good (the bound each await has is listed at its site).
import type { ChainContext } from '../chain/index.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { log } from '../infra/botLog.ts';
import { escalate } from '../infra/escalate.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { every, type TimerHandle } from '../infra/timers.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { createMevStrategy } from '../submission/txManager.ts';

/** The periodic MEV health check's interval (D-07): 5 minutes. */
const MEV_HEALTH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * One periodic MEV health check over `contexts` (D-07). AUD-BUY-005 (D-01): each chain's step is
 * contained, so one chain's failure neither ends the bot nor skips the other chains. OD-80: one tick
 * at a time (op mev.health.skipped-in-flight).
 */
function mevHealthTick(contexts: readonly ChainContext[]): () => Promise<void> {
    let inFlight = false;
    return async () => {
        if (inFlight) {
            log.debug({ op: 'mev.health.skipped-in-flight' }, 'MEV health check tick skipped: the previous check is still running');
            return;
        }
        inFlight = true;
        try {
            for (const ctx of contexts) {
                try {
                    const strategy = createMevStrategy(ctx.chain);
                    // NAC-9: the strategy's check (bloXroute: a relay request) bounded by RPC_TIMEOUT_MS; a check
                    // that does not answer in time is escalated as a failed check and retried at the next tick.
                    const healthy = await withTimeout(() => strategy.healthCheck(), rpcTimeoutMs(), 'MEV health check');
                    if (!healthy) {
                        ctx.log.warn('MEV service unreachable during periodic check');
                        // Bounded by the notifier: each Telegram request has the RPC_TIMEOUT_MS timeout (AUD-EXIT-021).
                        await sendCtxAlert(ctx, 'MEV service unreachable -- snipes will be rejected');
                    }
                } catch (err) {
                    escalate(ctx, 'mev.health-check.failed', err, 'PERIODIC MEV HEALTH CHECK FAILED: retried at the next check');
                }
            }
        } finally {
            inFlight = false;
        }
    };
}

/** Starts the periodic MEV health check every 5 minutes (D-07) over `contexts`. */
export function startMevHealthCheck(contexts: readonly ChainContext[]): TimerHandle {
    return every('mev.health-check', MEV_HEALTH_INTERVAL_MS, mevHealthTick(contexts));
}
