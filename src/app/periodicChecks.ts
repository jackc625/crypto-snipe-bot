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
// The same specifiers the boot used for the wallet check's reads and writes (its tests mock them there).
import { checkWalletBalance } from '../ops/preflight/index.ts';
import { getPauseState, setPauseState, forceWalCheckpoint } from '../infra/db/index.ts';
import { broadcast } from '../infra/broadcast.ts';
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

/**
 * One mid-run wallet balance re-check over `contexts` (Phase 20, D-MID-RUN-CHECK, OPS-LIVE-02), the
 * floor formula shared with preflight (checkWalletBalance). On undercut: flip the global pause flag
 * (paused_by 'preflight'), broadcast pause_state_change to the dashboard, a fatal log and a Telegram
 * alert. Exit monitors keep running (D-PAUSE-SHAPE); the operator must refund and resume. T-20-04
 * idempotence: when already paused, the database write, broadcast and alert are skipped, so a
 * sustained undercut alerts once per pause cycle. AUD-BUY-005 (D-01): each chain's step is contained;
 * a check that throws (a failed read, a database error) is escalated and retried at the next interval.
 * OD-80: one tick at a time (op wallet.midrun.skipped-in-flight).
 */
function midRunWalletTick(contexts: readonly ChainContext[]): () => Promise<void> {
    let inFlight = false;
    return async () => {
        if (inFlight) {
            log.debug({ op: 'wallet.midrun.skipped-in-flight' }, 'Mid-run wallet check tick skipped: the previous check is still running');
            return;
        }
        inFlight = true;
        try {
            await checkEachWallet(contexts);
        } finally {
            inFlight = false;
        }
    };
}

/** The mid-run wallet check of every chain, in order (the tick body). */
async function checkEachWallet(contexts: readonly ChainContext[]): Promise<void> {
    for (const ctx of contexts) {
        try {
            const pchain = { ...ctx.chain, httpProvider: ctx.httpProvider, wallet: ctx.wallet };
            // NAC-9: the one RPC is ctx.httpProvider.getBalance, bounded by the provider itself (buildHttpProvider:
            // every request has the RPC_TIMEOUT_MS wall-clock transport bound); a read that times out fails the
            // check closed as any failed read does today (passed false, the bot pauses).
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const result = await checkWalletBalance(pchain as any);
            if (!result.passed) {
                // T-20-04 idempotence: skip duplicate alerts when already paused
                const currentPause = getPauseState.get() as { paused: number };
                if (currentPause.paused !== 1) {
                    setPauseState.run(Math.floor(Date.now() / 1000), 'preflight', result.reason ?? 'wallet undercut');
                    // CR-04: force WAL fsync so the auto-pause survives SIGKILL + restart.
                    // Mid-run undercut is the most safety-critical pause path; if this write
                    // is lost the bot restarts believing it can still buy with insufficient gas.
                    forceWalCheckpoint();
                    broadcast('pause_state_change', { paused: true, pausedBy: 'preflight', reason: result.reason });
                    ctx.log.fatal({ ...result }, 'Mid-run wallet balance check failed; bot paused');
                    // Bounded by the notifier: each Telegram request has the RPC_TIMEOUT_MS timeout (AUD-EXIT-021).
                    await sendCtxAlert(ctx, `*BOT PAUSED* (wallet undercut) -- ${result.reason}`);
                }
            }
        } catch (err) {
            escalate(ctx, 'wallet.mid-run-check.failed', err, 'MID-RUN WALLET BALANCE CHECK FAILED: retried at the next interval');
        }
    }
}

/** Starts the mid-run wallet balance re-check every `intervalMs` (MID_RUN_CHECK_INTERVAL_SEC) over `contexts`. */
export function startMidRunWalletCheck(contexts: readonly ChainContext[], intervalMs: number): TimerHandle {
    return every('wallet.mid-run-check', intervalMs, midRunWalletTick(contexts));
}
