import 'ethers';
import './config/legacy.ts';
// BLOCKLIST REMOVED (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14): two empty sets nothing filled;
// src/utils/blocklist.ts is deleted and the alerts and logs say "Blocklist: not checked".
import { sendTelegramAlert } from './infra/notifier.ts';
import { sendCtxAlert } from './infra/notifier.ts';
import { getPauseState, setPauseState, forceWalCheckpoint, claimOrCheckDbOwner } from './infra/db/index.ts';
// Phase 20 / OPS-LIVE-01 + OPS-LIVE-02 — preflight is called before chain-context
// creation; checkWalletBalance is reused inside the mid-run setInterval so the
// floor formula lives in one place (D-BALANCE-FLOOR / W4 fix per Plan 20-02).
import { preflight, checkWalletBalance } from './ops/preflight/index.ts';
// Phase 20 / OPS-LIVE-02 — mid-run undercut broadcasts pause_state_change so the
// dashboard banner (Plan 20-05/06) reacts within one WS round-trip.
import { broadcast } from './infra/broadcast.ts';
import { logger } from './infra/logger.ts';
import { getProvider, getWallet } from './infra/providers/index.ts';
import './infra/abis.ts';
import { createMevStrategy } from './submission/txManager.ts';
// Phase 21.2 Plan 21.2-13 / WR-01 (D-NONCE-AUTHORITY-ALL): the buy entry path
// joins the bot-wide per-wallet nonce authority. Every signing submit — buys,
// sells, anti-rug, public fallback, approvals, partial sells — routes through
// withNonceLock so a buy and a concurrent same-wallet sell/anti-rug can never
// fetch getTransactionCount('latest') and sign against the SAME nonce.
import { assertNonceLockBounds } from './infra/concurrency/nonceAuthority.ts';
import './chain/chainStop.ts';
import './infra/concurrency/exitManager.ts';
import { setExitWorkerWatchdog, exitGiveUpMs, reconcileExitAttempts } from './exit/exitEngine.ts';
import './chain/positionDex.ts';
import './chain/positionRef.ts';
// Finding B layer 1 (D-WATCHDOG-ABORT): the watchdog is a self-contained liveness
// primitive in its own helper module (kept out of the heavy bot.ts import graph so
// it is independently unit-testable). bot.ts owns the budget knob + install call
// and re-exports the factory for callers/tests.
import { makeExitWatchdog } from './app/exitWatchdog.ts';
import './infra/twoStageShutdown.ts';
import { type ChainConfig, type ChainContext, buildChainRegistry, createChainContext, getEnabledChains } from './chain/index.ts';
import './anti-rug/lpBaseline.ts';
import './anti-rug/detector.ts';
import './anti-rug/registry.ts';
import './anti-rug/allowlist.ts';
import './anti-rug/circuitBreaker.ts';
import { recordDryRunOutcomes, DRY_RUN_OUTCOME_INTERVAL_MS } from './anti-rug/dryRunOutcomes.ts';
import { assertEnvNumbers, assertEnvRules, EnvRuleError, readEnvNumber } from './config/envNumber.ts';
import { startApiServer } from './api/server.ts';
import { startTelegramListener, type TelegramListenerHandle } from './detection/telegramListener.ts';
import { log } from './infra/botLog.ts';
import { alertErrorText, escalate } from './infra/escalate.ts';
import { isShuttingDown, beginControlledShutdown } from './infra/shutdownState.ts';
import { dexWsSubscriberName } from './detection/dexAlert.ts';
import { v3LiquidityGate } from './safety/liquidity.ts';
import { drainInFlightBuys, reportInFlightBuysLeft } from './execution/buyState.ts';
import './execution/armPosition.ts';
import './execution/intentCommon.ts';
import { reconcileBuyIntents, startBuyIntentWatchers } from './execution/intents.ts';
import { type DeliberateBuyInstruction, type DeliberateBuyIo, stdioDeliberateBuyIo, runDeliberateBuy } from './execution/deliberateConfirm.ts';
import { handleNewPairForChain } from './execution/snipeV2.ts';
import { handleNewV3PoolForChain } from './execution/snipeV3.ts';
import { startDexListener, dexWsSubscriber } from './detection/dexListener.ts';
import { type BootShutdown, registerShutdownDrain, createBootShutdown, initMultiChainShutdownHandler } from './app/shutdown.ts';
import { resumeMultiChainMonitoring } from './app/resumeExit.ts';
import { resumeAntiRugMonitoring } from './app/resumeAntiRug.ts';

export { makeExitWatchdog } from './app/exitWatchdog.ts';
export type { ExitWatchdogOptions } from './app/exitWatchdog.ts';
export { createTwoStageShutdown } from './infra/twoStageShutdown.ts';
export type { ShutdownBegin, TwoStageShutdown, TwoStageShutdownOptions } from './infra/twoStageShutdown.ts';

/**
 * Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11; ruling D-258, enforcing D-28's deferred note): refuse
 * the boot when an enabled chain's MEV strategy is passthrough (Base and Arbitrum in src/chainRegistry.ts;
 * BSC uses the bloXroute relay and ETH Flashbots, neither is refused). On such a chain the anti-rug
 * "private" sell (ANTIRUG_PRIVATE_MIN_OUT, amountOutMin 0) goes through that strategy, a public submission
 * at amountOutMin 0, which D-28 deferred until those chains are revisited. The rule is the strategy, not a
 * list of chains, and no setting or flag lifts it: only the code change that implements the D-28 revisit.
 * The error names every refused chain and D-28.
 */
export function assertNoPassthroughChains(registry: Map<string, ChainConfig>): void {
    const refused = getEnabledChains(registry)
        .filter((c) => c.mevStrategy === 'passthrough')
        .map((c) => c.name);
    if (refused.length === 0) return;
    const keys = refused.map((name) => `"${name}"`).join(', ');
    throw new Error(
        `Boot refused: the enabled chain(s) ${refused.join(', ')} use the passthrough MEV strategy, where the anti-rug ` +
            `private sell is a public send at amountOutMin 0 (D-28, deferred until these chains are revisited; D-258). ` +
            `Remove ${keys} from ENABLED_CHAINS. No setting lifts this refusal; only the code change that implements ` +
            `the D-28 revisit does.`,
    );
}

/** What startMultiChainBot runs once the bot is fully started (plan 24-13, D-24). */
export interface StartMultiChainBotOptions {
    /** The operator's one-shot deliberate-buy instruction (src/app/main.ts --deliberate-buy). */
    deliberateBuy?: DeliberateBuyInstruction;
    /** Where the deliberate-buy step talks to the operator (default stdout/stdin). */
    deliberateIo?: DeliberateBuyIo;
}

export async function startMultiChainBot(opts: StartMultiChainBotOptions = {}): Promise<void> {
    // Phase 24 plan 24-06 (D-01): the shutdown object and the unhandledRejection handler come first,
    // so a rejection at any later boot step (preflight, resume, arming) gets the alert and the
    // controlled shutdown; each step below registers what it creates, and the boot stops at the
    // next step once a shutdown began. Plan 24-07 (D-63, amends D-01): the uncaughtException handler
    // is installed with it, on the same one-time shutdown state, so it covers the same window.
    const shutdown = createBootShutdown();
    // D-12 (plan 24-10 Task 3(c), AUD-DB-004): the first shutdown signal waits for in-flight buys to
    // write their trades row (within SIGINT_GRACE_MS); with none in flight it does not wait.
    registerShutdownDrain('in-flight-buys', drainInFlightBuys, reportInFlightBuysLeft);
    const mainLog = logger.child({ module: 'bot' });
    const stopped = (step: string): boolean => {
        if (!isShuttingDown()) return false;
        mainLog.warn({ op: 'boot.stopped-by-shutdown', step }, 'Boot stopped: a shutdown began before this step');
        return true;
    };
    mainLog.info('Starting multi-chain bot');

    // 1. Build chain registry
    const registry = buildChainRegistry();
    // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the wallet nonce-lock wait bounds are read at
    // every queued acquire; reading them once here refuses boot on a malformed value (it names the
    // key, the value and the allowed range) instead of failing the first contended signing op.
    assertNonceLockBounds();
    // Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every numeric setting of the shared
    // parser's table is read once here, so a malformed or out-of-range value of a key that is
    // otherwise read only at a buy, an exit or a timer refuses the boot, naming the key (the
    // registry above already read every per-chain key; the risk gate read its limits at load).
    assertEnvNumbers();
    // Phase 24 plan 24-11 Task 1 (AUD-BUY-006, OD-16, D-10): the non-numeric rule keys are checked here
    // too, before preflight and before any position is resumed: with the Telegram listener configured
    // (TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION set), a missing, blank or unknown
    // TELEGRAM_ALLOW_MODE refuses the boot naming the key and its four allowed values.
    assertEnvRules();
    // Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11, D-258): an enabled chain whose MEV strategy is
    // passthrough refuses the boot, before preflight and before any position is resumed.
    assertNoPassthroughChains(registry);

    // Phase 20 / OPS-LIVE-01: preflight before any chain context creation.
    // Performs per-chain wallet/RPC/MEV/checker checks + cross-env validation.
    // FATAL non-zero exit if any check fails on any chain (collect-all-then-exit
    // per D-PREFLIGHT-FLOW). NO escape hatch per D-ROLLBACK.
    //
    // Note: the previous inline chainId / RPC-connect FATAL block now lives in
    // src/preflight.ts checkRpcChainId and runs as part of preflight() above
    // — removed below to avoid duplicate checking.
    //
    // PreflightRegistry shape adapter: preflight() needs httpProvider + wallet
    // alongside each chain config. We attach them here (using the same per-chain
    // provider/wallet helpers the chain-context loop uses below) so preflight
    // can run BEFORE chain-context creation per OPS-LIVE-01.
    const preflightRegistry = new Map<string, unknown>();
    const walletAddresses = new Set<string>();
    for (const [name, chain] of registry) {
        const httpProvider = getProvider(chain.name, chain.httpRpcUrl, chain.chainId);
        const wallet = getWallet(chain.name, chain.httpRpcUrl, chain.chainId);
        preflightRegistry.set(name, { ...chain, httpProvider, wallet });
        walletAddresses.add(wallet.address.toLowerCase());
    }

    // Phase 24 plan 24-06 (D-08, OD-59, AUD-DB-015): one database belongs to one wallet. Before
    // preflight and before any position is resumed, an unclaimed database (the first start after
    // the schema 8 migration) is claimed for this bot's wallet, and a database another wallet owns
    // refuses the start (DB_REFUSED_OTHER_WALLET), so a second wallet can never resume, mark or sell
    // the owner's positions. Every chain signs with the same key, so there is exactly one wallet.
    if (walletAddresses.size !== 1) {
        throw new Error(
            `Boot refused: expected exactly one wallet across the chain registry, found ${walletAddresses.size}; the database owner cannot be checked`,
        );
    }
    const [bootWallet] = [...walletAddresses];
    try {
        const owner = claimOrCheckDbOwner(bootWallet);
        if (owner.claimed)
            mainLog.info({ op: 'db.owner.claimed', wallet: owner.owner }, 'Database ownership claimed for this wallet (first start on this database)');
    } catch (err) {
        mainLog.error(
            { op: 'db.owner.refused', wallet: bootWallet, err },
            'Boot refused: the database belongs to another wallet or its owner record cannot be read',
        );
        throw err;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await preflight(preflightRegistry as any);
    if (stopped('chain contexts')) return;

    // 1.5. Exit-worker watchdog (Finding B layer 1, D-WATCHDOG-ABORT) — bound each
    // serial-worker submit by WATCHDOG_BUDGET_MS so no single hung submit parks
    // the loop; on overrun it frees the worker + alerts + keeps the bot alive.
    // Phase 24 plan 24-06 (AUD-EXIT-019, OD-38, D-33): installed here, before the
    // first DEX listener (a new snipe arms an exit monitor) and before the exit-monitor
    // resume, so no exit, resumed or new, can run before the watchdog bounds it. The
    // budget is unchanged.
    installExitWatchdog();

    // 2. For each enabled chain
    const contexts: ChainContext[] = [];
    shutdown.resources.contexts = contexts;
    for (const chain of getEnabledChains(registry)) {
        const ctx = createChainContext(chain);

        // 3. MEV health check (per D-07) — kept as a warn-and-continue so the
        // bot still boots if MEV recovers later in the runtime. The FATAL path
        // for fully-broken MEV also fires inside preflight() above (Plan 20-02
        // checkMevHealth), so a hard-down MEV will have already exited before
        // this point.
        const strategy = createMevStrategy(chain);
        const mevHealthy = await strategy.healthCheck();
        if (!mevHealthy) {
            mainLog.warn({ chain: chain.name }, 'MEV service unreachable at startup -- chain will run but snipes will be rejected until MEV recovers');
            await sendCtxAlert(ctx, 'MEV service unreachable at startup');
        }

        contexts.push(ctx);
        // 4. The DEX listeners start later, after the resume (plan 24-25 Task 3, AUD-BUY-050, WR-06).
    }
    if (stopped('periodic checks')) return;

    // 5. Periodic MEV health check every 5 minutes (per D-07)
    // AUD-BUY-005 (D-01): a timer callback's rejection is dropped by setInterval; each chain's
    // step is contained, so one chain's failure neither ends the bot nor skips the other chains.
    setInterval(
        async () => {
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
        },
        5 * 60 * 1000,
    );

    // Phase 20 / D-MID-RUN-CHECK / OPS-LIVE-02 — periodic wallet balance re-check.
    // Reuses the same setInterval pattern as the MEV health check above. On
    // undercut: flip global pause flag (paused_by='preflight') + broadcast
    // pause_state_change to dashboard + Telegram alert + pino fatal log.
    // Exit monitors keep running per D-PAUSE-SHAPE; operator must refund + resume.
    //
    // T-20-04 idempotence: the if-guard against currentPause.paused === 1
    // skips the DB write + broadcast + alert so a sustained undercut does not
    // flood the operator. One alert per pause-cycle (cleared on resume).
    // WR-07: validate MID_RUN_CHECK_INTERVAL_SEC. Previously bad values silently
    // misbehaved: 'abc' → NaN → setInterval(cb, NaN) → fires every event-loop tick,
    // hammering RPC + DB; '0' → '0'||'300' = '300' (incidental safe behavior but
    // not designed). Use ?? and reject anything non-finite or < 10s.
    // Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): through the one strict parser, with the
    // minimum the bot enforced (10 s) and Node's longest timer (2147483 s) as the range; the boot
    // already read it (assertEnvNumbers), so a bad value never reaches this step, and an empty one
    // now means the default 300 instead of refusing.
    const midRunSec = readEnvNumber('MID_RUN_CHECK_INTERVAL_SEC');
    const midRunIntervalMs = midRunSec * 1000;
    // AUD-BUY-005 (D-01): as for the MEV health check, each chain's step is contained; a check that
    // throws (a failed read, a database error) is escalated and retried at the next interval.
    setInterval(async () => {
        for (const ctx of contexts) {
            try {
                const pchain = { ...ctx.chain, httpProvider: ctx.httpProvider, wallet: ctx.wallet };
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
                        await sendCtxAlert(ctx, `*BOT PAUSED* (wallet undercut) -- ${result.reason}`);
                    }
                }
            } catch (err) {
                escalate(ctx, 'wallet.mid-run-check.failed', err, 'MID-RUN WALLET BALANCE CHECK FAILED: retried at the next interval');
            }
        }
    }, midRunIntervalMs);

    // Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): from the reconciliation on, the boot arms positions
    // and starts buying, so a failure that escapes a step is no longer a failed start (main.ts
    // escalateStartupFailure: stderr and exit 1 at once, which would kill every armed exit monitor with
    // no alert, no drain and no closeDb). It alerts that positions are UNMONITORED and starts the
    // controlled shutdown, and the start itself resolves, so main.ts never exits over it.
    try {
        await bootFromResume(contexts, registry, shutdown, opts, stopped, mainLog);
    } catch (err) {
        failBootAfterResumeBegan(contexts, err);
    }
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): a boot step from the reconciliation on threw. During a
 * shutdown it is logged only (the boot stops at its next step anyway). Otherwise it is logged (op
 * boot.failed-after-resume-began), alerted once (the positions on the enabled chains are now
 * UNMONITORED; restart with Node 26's node.exe on src/app/main.ts) and starts the controlled shutdown, which waits for that alert
 * before it closes the database and exits 1, as the process backstops do.
 */
function failBootAfterResumeBegan(contexts: ChainContext[], err: unknown): void {
    if (isShuttingDown()) {
        log.warn({ op: 'boot.failed-during-shutdown', err }, 'A boot step failed while the shutdown runs: logged only');
        return;
    }
    const chains = contexts.map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    log.error(
        { op: 'boot.failed-after-resume-began', err, chains },
        'The boot failed after it began resuming positions: alerting and starting the controlled shutdown',
    );
    const alert = sendTelegramAlert(
        `*BOT STOPPED* during its start (${alertErrorText(err)}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with Node 26's node.exe on src/app/main.ts (going-live.md section 8; not npm start).`,
    ).catch((e: unknown) => log.warn({ err: e, op: 'boot.failed-after-resume-began.alert-failed' }, 'The shutdown alert could not be sent'));
    beginControlledShutdown('boot-failed', [alert]);
}

/** The boot from the reconciliation on (startMultiChainBot's steps 7 to 8b, the DEX listeners included). */
async function bootFromResume(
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
    const dryRunOutcomeTimer = setInterval(runDryRunOutcomes, DRY_RUN_OUTCOME_INTERVAL_MS);
    if (dryRunOutcomeTimer.unref) dryRunOutcomeTimer.unref();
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
            await startDexListener(ctx, dex, registry);
        }
        ctx.log.info({ dexCount: ctx.chain.dexes.length }, 'Chain listeners started');
    }
    if (stopped('API server')) return;

    // 7.5. Build onRestart callback for chain restart via dashboard (revised D-09)
    const onRestart = async (ctx: ChainContext): Promise<{ warnings: string[] }> => {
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

        // Re-attach listeners per DEX (D-12: collect per-DEX results). A WebSocket chain's were queued
        // above; a chain without one starts its HTTP poller per DEX. A destroyed owner starts none.
        for (const dex of wsOwnerDestroyed ? [] : ctx.chain.dexes) {
            try {
                const queued = wsReattach.get(dex.name);
                if (queued) {
                    const err = await queued;
                    if (err !== null) throw err;
                } else {
                    await startDexListener(ctx, dex, registry);
                }
                ctx.log.info({ dex: dex.name }, 'DEX listener restarted');
            } catch (err) {
                const msg = `Failed to restart ${dex.name}: ${err instanceof Error ? err.message : String(err)}`;
                warnings.push(msg);
                ctx.log.error({ err, dex: dex.name }, 'Failed to restart DEX listener');
            }
        }

        if (warnings.length > 0) {
            ctx.log.warn({ warnings }, 'Chain restarted with warnings');
        }

        return { warnings };
    };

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

// ---------------------------------------------------------------------------
// Exit-worker watchdog (Phase 21.2-09, Finding B layer 1)
// D-WATCHDOG-ABORT + RESEARCH Pitfall 6 + threats T-21.2-HANGSUBMIT /
// T-21.2-ABORT-NOOP.
// ---------------------------------------------------------------------------
//
// WHY: even with the serial worker (21.2-05) moving the long `bundle.wait()` OFF
// the poll tick, ONE submit can still hang for minutes (the verified 5-min
// block-event-driven Flashbots wait). The watchdog bounds EACH submit by a
// wall-clock budget. ethers v6 has NO reliable per-call abort (#4122), so an
// AbortSignal the watchdog "relies on" is a no-op (T-21.2-ABORT-NOOP). The lever
// that actually works is `Promise.race([op, rejectAfter(budget)])` (Pitfall 6):
// it frees the AWAITING code path (the drain loop) deterministically — it does
// NOT cancel the underlying socket, but freeing the loop is what we need. On
// overrun the watchdog logs a dotted `op` + Telegram-alerts (D-ALERTS) with a
// remediation pointer and resolves to `false` so the drain loop KEEPS the bot
// alive moving to the next queued exit. The stuck position stays held + monitored
// (21.2-07 D-FAILED-EXIT-KEEP-MONITORING) and is retried on a later poll tick.
//
// Each work item carries its own ctx, so the per-chain alert is correct without
// the watchdog holding any global state. The factory itself lives in
// src/utils/exitWatchdog.ts (re-exported above); bot.ts owns the budget knob +
// the install call below.

/**
 * Install the exit-worker watchdog from the WATCHDOG_BUDGET_MS env knob (21.2-02;
 * default 60000ms, RESEARCH A3 — must exceed one 45s confirm-window + margin).
 * Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22): read through the one
 * strict parser (the boot read it first, assertEnvNumbers), so `60s` refuses the boot
 * instead of installing a 60 ms watchdog.
 * Exported (plan 24-27, AUD-EXIT-032) so the real-path triage installs the bot's own watchdog.
 */
export function installExitWatchdog(): void {
    const WATCHDOG_BUDGET_MS = readEnvNumber('WATCHDOG_BUDGET_MS');
    // Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): each exit gives up at its own ladder bound;
    // WATCHDOG_BUDGET_MS is the floor under it.
    setExitWorkerWatchdog(makeExitWatchdog({ budgetMs: WATCHDOG_BUDGET_MS, budgetFor: (item) => exitGiveUpMs(item.ctx, item.reason) }));
    log.info(
        { op: 'watchdog.installed', budgetMs: WATCHDOG_BUDGET_MS, floorOnly: true },
        'Exit-worker watchdog armed (each exit gives up at its own ladder bound, never below budgetMs)',
    );
}
