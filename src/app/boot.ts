import { createMevStrategy } from '../submission/txManager.ts';
import { reconcileExitAttempts } from '../exit/exitEngine.ts';
import type { ChainConfig, ChainContext } from '../chain/index.ts';
import { recordDryRunOutcomes, DRY_RUN_OUTCOME_INTERVAL_MS } from '../anti-rug/dryRunOutcomes.ts';
import { EnvRuleError } from '../config/envNumber.ts';
import { startApiServer } from '../api/server.ts';
import { startTelegramListener, type TelegramListenerHandle } from '../detection/telegramListener.ts';
import { log } from '../infra/botLog.ts';
import { escalate } from '../infra/escalate.ts';
import { every } from '../infra/timers.ts';
import { dexWsSubscriberName } from '../detection/dexAlert.ts';
import { v3LiquidityGate } from '../safety/liquidity.ts';
import { reconcileBuyIntents, startBuyIntentWatchers } from '../execution/intents.ts';
import { type DeliberateBuyInstruction, type DeliberateBuyIo, stdioDeliberateBuyIo, runDeliberateBuy } from '../execution/deliberateConfirm.ts';
import { handleNewPairForChain } from '../execution/snipeV2.ts';
import { handleNewV3PoolForChain } from '../execution/snipeV3.ts';
import { startDexListener, dexWsSubscriber } from '../detection/dexListener.ts';
import { type BootShutdown, initMultiChainShutdownHandler } from './shutdown.ts';
import { resumeMultiChainMonitoring } from './resumeExit.ts';
import { resumeAntiRugMonitoring } from './resumeAntiRug.ts';

/** What startMultiChainBot runs once the bot is fully started (plan 24-13, D-24). */
export interface StartMultiChainBotOptions {
    /** The operator's one-shot deliberate-buy instruction (src/app/main.ts --deliberate-buy). */
    deliberateBuy?: DeliberateBuyInstruction;
    /** Where the deliberate-buy step talks to the operator (default stdout/stdin). */
    deliberateIo?: DeliberateBuyIo;
}

/** The boot from the reconciliation on (startMultiChainBot's steps 7 to 8b, the DEX listeners included). */
export async function bootFromResume(
    contexts: ChainContext[],
    registry: Map<string, ChainConfig>,
    shutdown: BootShutdown,
    opts: StartMultiChainBotOptions,
    stopped: (step: string) => boolean,
    mainLog: typeof log,
): Promise<void> {
    // 7. Resume monitoring for pending trades (chain-aware). Phase 24 plan 24-06 (AUD-BUY-038,
    // D-52): awaited to completion, so every resumed position's balance read and exit-monitor
    // start have finished before the anti-rug resume begins. A failure of the resume as a whole
    // (for example its database read) is escalated per chain, and the anti-rug resume still runs
    // after it: a failed exit resume must not also leave anti-rug off.
    // D-12 (plan 24-10, AUD-DB-004): every unresolved buy intent is reconciled against the chain
    // before the resume, so a buy that landed while no process tracked it becomes a pending trades row
    // (with its LP baseline) that the exit and anti-rug resumes below arm. A failure of the pass as a
    // whole is escalated per chain; the resume still runs.
    if (stopped('buy intent reconciliation')) return;
    try {
        await reconcileBuyIntents(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(ctx, 'buy.intent.reconcile-failed', err, 'BUY INTENT RECONCILIATION FAILED: unresolved buys are not tracked until the next start', {
                chain: ctx.chain.name,
            });
        }
    }
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): every unresolved exit attempt is decided from chain truth
    // before the resume, so the resume sees the true state: a tier whose sale landed is completed (never sold
    // again), a position whose sale landed is sold with the landed sale's row (never failed). A failure of the
    // pass as a whole is escalated per chain; the resume still runs.
    if (stopped('exit attempt reconciliation')) return;
    try {
        await reconcileExitAttempts(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(
                ctx,
                'exit.attempt.reconcile-failed',
                err,
                'EXIT ATTEMPT RECONCILIATION FAILED: unresolved exit sells are not recorded until the next start',
                { chain: ctx.chain.name },
            );
        }
    }
    if (stopped('exit-monitor resume')) return;
    try {
        await resumeMultiChainMonitoring(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(ctx, 'exit.resume.failed', err, 'EXIT MONITOR RESUME FAILED', { chain: ctx.chain.name });
        }
    }
    if (stopped('anti-rug resume')) return;

    // Phase 19 / Plan 19-05 — resume anti-rug monitoring for pending trades
    // after exit-engine resume. The lifecycle ordering is intentional:
    // exit-engine first (so existing trailing-stop / stop-loss timers re-arm
    // before the anti-rug detector starts re-evaluating events), then
    // anti-rug. Allowlist verification (D-LIST-VERIFY) runs per chain inside
    // resumeAntiRugMonitoring before the per-position re-register loop.
    // Plan 24-25 Task 3 (AUD-BUY-043, CR-01): each position's registration and each chain's arm are
    // contained inside it (alerted, retried each block); a failure of the resume as a whole (for example
    // its database read) is escalated per chain, and the boot goes on, as for the exit resume above.
    try {
        await resumeAntiRugMonitoring(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(
                ctx,
                'antirug.resume.failed',
                err,
                'ANTI-RUG RESUME FAILED: the open positions have no anti-rug protection until the next start (their exit monitors run)',
                { chain: ctx.chain.name },
            );
        }
    }
    // Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the dry-run outcome job (src/anti-rug/dryRunOutcomes.ts),
    // once now, after the resume (a detection whose hour passed while the bot was stopped is measured at once,
    // marked late), then every DRY_RUN_OUTCOME_INTERVAL_MS. Not awaited: its quotes never hold the boot. Each run
    // contains its own failures; the interval is unref'd and cleared by the shutdown cleanup.
    const runDryRunOutcomes = (): void => {
        recordDryRunOutcomes(contexts).catch((err: unknown) => {
            mainLog.error({ err, op: 'antirug.dry-run.outcomes-run-failed' }, 'Dry-run outcome run failed; retried at the next interval');
        });
    };
    runDryRunOutcomes();
    const dryRunOutcomeTimer = every('antirug.dry-run-outcomes', DRY_RUN_OUTCOME_INTERVAL_MS, runDryRunOutcomes, { unref: true });
    shutdown.resources.dryRunOutcomeTimer = dryRunOutcomeTimer;
    // D-12: the intents the boot pass left open are re-checked once per block from here on.
    startBuyIntentWatchers();
    if (stopped('DEX listeners')) return;

    // 4. Start listeners per DEX (per D-03, D-10). Plan 24-25 Task 3 (AUD-BUY-050, WR-06): only now,
    // after the intents are reconciled, the exit attempts decided, the exit monitors and anti-rug
    // resumed and the intent watchers started, so no launch is sniped while the boot is still deciding
    // what the wallet holds (was: right after each chain context, before all of that). A launch mined
    // during the boot is not bought.
    for (const ctx of contexts) {
        if (stopped('DEX listeners')) return;
        for (const dex of ctx.chain.dexes) {
            await startDexListener(ctx, dex);
        }
        ctx.log.info({ dexCount: ctx.chain.dexes.length }, 'Chain listeners started');
    }
    if (stopped('API server')) return;

    // 7.5. Build onRestart callback for chain restart via dashboard (revised D-09)
    const onRestart = (ctx: ChainContext): Promise<{ warnings: string[] }> => restartChainListeners(ctx);

    // 7.6. Declare telegram handle before starting API server (closure captures mutable reference)
    let telegramHandle: TelegramListenerHandle = { client: null, connected: false };

    // 7.7. Start API/dashboard server with onRestart and telegram status getter (per D-03, revised D-09)
    const apiServer = startApiServer(contexts, onRestart, () => ({
        connected: telegramHandle.connected,
        error: !telegramHandle.connected ? 'Not connected' : null,
    }));
    mainLog.info('API server started');
    shutdown.resources.apiServer = apiServer;
    if (stopped('Telegram listener')) return;

    // 7.8. Start Telegram listener (D-13, D-14, D-15)
    try {
        // Plan 25-18 (CLEAN-03): the bot passes its own alpha-drop handlers in (alphaDrop never imports the bot).
        telegramHandle = await startTelegramListener(contexts, { alphaDropHandlers: { handleNewPairForChain, handleNewV3PoolForChain, v3LiquidityGate } });
        shutdown.resources.telegramHandle = telegramHandle;
        if (telegramHandle.connected) {
            mainLog.info('Telegram listener integrated into orchestrator');
        } else {
            mainLog.info('Telegram listener skipped (not configured or failed to connect)');
        }
    } catch (err) {
        // D-10: a missing or unknown TELEGRAM_ALLOW_MODE is a boot refusal, never a skipped listener
        // (assertEnvRules above refuses first; this keeps the listener's own refusal from being swallowed).
        if (err instanceof EnvRuleError) throw err;
        mainLog.error({ err }, 'Unexpected error starting Telegram listener');
    }
    if (stopped('shutdown resources')) return;

    // 8b. Shutdown handler (D-20: includes telegram disconnect). Plan 24-25 Task 3 (AUD-BUY-050, WR-06):
    // the late resources join the cleanup's registry here; the two-stage SIGINT/SIGTERM handlers were
    // installed with the shutdown object at the start of the boot (createBootShutdown).
    initMultiChainShutdownHandler(shutdown, apiServer, telegramHandle);

    mainLog.info({ chains: contexts.map((c) => c.chain.name) }, 'Multi-chain bot fully started');

    // Plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24): the operator's one-shot deliberate buy, run only now
    // that every open position is resumed and armed; the bot keeps running afterwards.
    if (opts.deliberateBuy) {
        if (stopped('deliberate buy')) return;
        await runDeliberateBuy(contexts, opts.deliberateBuy, opts.deliberateIo ?? stdioDeliberateBuyIo());
    }
}

async function restartChainListeners(ctx: ChainContext): Promise<{ warnings: string[] }> {
    const warnings: string[] = [];

    // D-11 (Phase 24 plan 24-07, D-38): the chain's WebSocket owner alone builds and reconnects
    // the provider (a dropped connection is already being reconnected by it), so Start builds
    // none; it resumes each DEX listener on the owner below (one registration per DEX, never a
    // second one: AUD-BUY-008).
    if (!ctx.chain.wsRpcUrl) {
        warnings.push('No WebSocket URL configured, using HTTP polling');
    }

    // Phase 24 plan 24-18 (AUD-API-002, OD-51, OD-11, D-39): Stop paused the chain's DEX factory
    // subscribers on the owner (anti-rug was never touched), so Start resumes them with
    // resume('dex'), idempotent: a subscriber that is not paused is left as it is, so nothing is
    // attached twice. A DEX with no subscriber on the owner (its boot registration failed) is
    // registered here. Both are queued synchronously, before this callback's first await, so a
    // Stop pressed while Start runs is queued after them and wins.
    // Each queued step's outcome is caught at once (the error, or null), so a rejection while the
    // MEV check below runs is never an unhandled rejection; it is reported per DEX below.
    const settledOutcome = (p: Promise<void>): Promise<unknown> =>
        p.then(
            () => null,
            (err: unknown) => err ?? new Error('rejected'),
        );
    const wsReattach = new Map<string, Promise<unknown>>();
    // Plan 24-24 Task 6 (AUD-BUY-042, WR-52): a WebSocket chain is told by its owner alone (was: owner
    // AND ctx.wsProvider, its current provider). A missing DEX subscriber is registered on the owner
    // directly (attached at once, or on the new connection during a reconnect), never through
    // startDexListener, which starts an HTTP poller when the owner holds no provider. A destroyed
    // owner (the bot is shutting down) answers with a warning and starts nothing (was: one HTTP
    // DEX poller per DEX on the WebSocket chain).
    let wsOwnerDestroyed = false;
    if (ctx.wsOwner) {
        const owner = ctx.wsOwner;
        if (owner.destroyed) {
            wsOwnerDestroyed = true;
            warnings.push('The chain WebSocket was shut down (the bot is stopping); no DEX listener was started');
            ctx.log.warn({ op: 'chain.restart.ws-owner-destroyed' }, 'Start: the chain WebSocket owner was destroyed (shutdown); no DEX listener started');
        } else {
            const registered = new Set(owner.subscribers().map((s) => s.name));
            for (const dex of ctx.chain.dexes) {
                if (!registered.has(dexWsSubscriberName(dex))) wsReattach.set(dex.name, settledOutcome(owner.register(dexWsSubscriber(ctx, dex))));
            }
            const resumed = settledOutcome(owner.resume('dex'));
            for (const dex of ctx.chain.dexes) {
                if (!wsReattach.has(dex.name)) wsReattach.set(dex.name, resumed);
            }
        }
    }

    // D-10: MEV health check (warn only, don't block)
    try {
        const strategy = createMevStrategy(ctx.chain);
        const mevHealthy = await strategy.healthCheck();
        if (!mevHealthy) {
            warnings.push('MEV service unreachable');
            ctx.log.warn('MEV service unreachable during chain restart');
        }
    } catch (err) {
        warnings.push(`MEV health check failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Plan 28-11 (QUAL-01): a DEX whose restart failed: its warning and error line (a queued owner outcome or a throw).
    const restartFailed = (dexName: string, err: unknown): void => {
        const msg = `Failed to restart ${dexName}: ${err instanceof Error ? err.message : String(err)}`;
        warnings.push(msg);
        ctx.log.error({ err, dex: dexName }, 'Failed to restart DEX listener');
    };

    // Re-attach listeners per DEX (D-12: collect per-DEX results). A WebSocket chain's were queued
    // above; a chain without one starts its HTTP poller per DEX. A destroyed owner starts none.
    for (const dex of wsOwnerDestroyed ? [] : ctx.chain.dexes) {
        try {
            const queued = wsReattach.get(dex.name);
            if (queued) {
                const err = await queued;
                if (err !== null) {
                    restartFailed(dex.name, err);
                    continue;
                }
            } else {
                await startDexListener(ctx, dex);
            }
            ctx.log.info({ dex: dex.name }, 'DEX listener restarted');
        } catch (err) {
            restartFailed(dex.name, err);
        }
    }

    if (warnings.length > 0) {
        ctx.log.warn({ warnings }, 'Chain restarted with warnings');
    }

    return { warnings };
}
