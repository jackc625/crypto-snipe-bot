import 'ethers';
// Phase 27 plan 27-17 (OD-63): the boot's settings validation, first, as the legacy CONFIG module ran it.
// Plan 27-19 (D-08, AC-21): the boot entry calls it through this module right after loading it (it ran as
// this import loaded before), before the database opens. Exported under its boot role, so the config module
// stays the one module exporting validateEnvVars (the env tests find it by that name).
export { validateEnvVars as validateBootSettings } from '../config/requiredEnv.ts';
// BLOCKLIST REMOVED (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14): two empty sets nothing filled;
// src/utils/blocklist.ts is deleted and the alerts and logs say "Blocklist: not checked".
import { sendTelegramAlert } from '../infra/notifier.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { getPauseState, setPauseState, forceWalCheckpoint, claimOrCheckDbOwner } from '../infra/db/index.ts';
// Plan 27-18 (D-08): the boot entry opens the database through this module, the one it loads after the lock.
export { initDb } from '../infra/db/index.ts';
// Plan 27-19 (D-08): and calls the risk, exit and API inits through it, after the database.
export { initRiskConfig } from '../risk/riskManager.ts';
export { initExitConfig } from '../exit/exitEngine.ts';
export { initApi } from '../api/init.ts';
// Phase 20 / OPS-LIVE-01 + OPS-LIVE-02 — preflight is called before chain-context
// creation; checkWalletBalance is reused inside the mid-run setInterval so the
// floor formula lives in one place (D-BALANCE-FLOOR / W4 fix per Plan 20-02).
import { preflight, checkWalletBalance } from '../ops/preflight/index.ts';
// Phase 20 / OPS-LIVE-02 — mid-run undercut broadcasts pause_state_change so the
// dashboard banner (Plan 20-05/06) reacts within one WS round-trip.
import { broadcast } from '../infra/broadcast.ts';
import { logger } from '../infra/logger.ts';
import { getProvider, getWallet } from '../infra/providers/index.ts';
import '../infra/abis.ts';
import { createMevStrategy } from '../submission/txManager.ts';
// Phase 21.2 Plan 21.2-13 / WR-01 (D-NONCE-AUTHORITY-ALL): the buy entry path
// joins the bot-wide per-wallet nonce authority. Every signing submit — buys,
// sells, anti-rug, public fallback, approvals, partial sells — routes through
// withNonceLock so a buy and a concurrent same-wallet sell/anti-rug can never
// fetch getTransactionCount('latest') and sign against the SAME nonce.
import { assertNonceLockBounds } from '../infra/concurrency/nonceAuthority.ts';
import '../chain/chainStop.ts';
import '../infra/concurrency/exitManager.ts';
import { setExitWorkerWatchdog, exitGiveUpMs } from '../exit/exitEngine.ts';
import '../chain/positionDex.ts';
import '../chain/positionRef.ts';
// Finding B layer 1 (D-WATCHDOG-ABORT): the watchdog is a self-contained liveness
// primitive in its own helper module (kept out of the heavy bot.ts import graph so
// it is independently unit-testable). bot.ts owns the budget knob + install call
// and re-exports the factory for callers/tests.
import { makeExitWatchdog } from './exitWatchdog.ts';
import '../infra/twoStageShutdown.ts';
import { type ChainConfig, type ChainContext, buildChainRegistry, createChainContext, getEnabledChains } from '../chain/index.ts';
import '../anti-rug/lpBaseline.ts';
import '../anti-rug/detector.ts';
import '../anti-rug/registry.ts';
import '../anti-rug/allowlist.ts';
import '../anti-rug/circuitBreaker.ts';
import '../anti-rug/dryRunOutcomes.ts';
import { assertEnvNumbers, assertEnvRules, readEnvNumber } from '../config/envNumber.ts';
import '../api/server.ts';
import '../detection/telegramListener.ts';
import { log } from '../infra/botLog.ts';
import { alertErrorText, escalate } from '../infra/escalate.ts';
import { every } from '../infra/timers.ts';
import { isShuttingDown, beginControlledShutdown } from '../infra/shutdownState.ts';
import '../detection/dexAlert.ts';
import '../safety/liquidity.ts';
import { drainInFlightBuys, reportInFlightBuysLeft } from '../execution/buyState.ts';
import '../execution/armPosition.ts';
import '../execution/intentCommon.ts';
import '../execution/intents.ts';
import '../execution/deliberateConfirm.ts';
import '../execution/snipeV2.ts';
import '../execution/snipeV3.ts';
import '../detection/dexListener.ts';
import { registerShutdownDrain, createBootShutdown } from './shutdown.ts';
import './resumeExit.ts';
import './resumeAntiRug.ts';
import { type StartMultiChainBotOptions, bootFromResume } from './boot.ts';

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
    every('mev.health-check', 5 * 60 * 1000, async () => {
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
    });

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
    every('wallet.mid-run-check', midRunIntervalMs, async () => {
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
    });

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
