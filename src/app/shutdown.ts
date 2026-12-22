import { sendTelegramAlert } from '../infra/notifier.ts';
import { closeDb } from '../infra/db/index.ts';
// Phase 24 plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): the dashboard per-chain Stop, read by every buy entry point.
import { stopAllChainPollers } from '../chain/chainStop.ts';
import { clearAllTimers } from '../infra/concurrency/exitManager.ts';
// Phase 26 plan 26-03 (AC-47): the two-stage SIGINT/SIGTERM state machine is its own module, so the Ctrl+C
// proof can load the handler without the bot; re-exported for callers/tests.
import { createTwoStageShutdown, type ShutdownBegin, type TwoStageShutdown } from '../infra/twoStageShutdown.ts';
import type { ChainContext } from '../chain/index.ts';
import { stopAntiRugHttpPollers } from '../anti-rug/detector.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import type { TelegramListenerHandle } from '../detection/telegramListener.ts';
import { log } from '../infra/botLog.ts';
import { alertErrorText } from '../infra/escalate.ts';
import { setShutdownMachine, isShuttingDown, beginControlledShutdown } from '../infra/shutdownState.ts';
import { clear, disposeAll, once, type TimerHandle } from '../infra/timers.ts';

// ---------------------------------------------------------------------------
// Phase 24 plan 24-06 (D-01, OD-6; AC-19 second half, AC-20): the process-level backstop and the
// boot's ONE shutdown object.
// ---------------------------------------------------------------------------
//
// startMultiChainBot creates the shutdown object at its very start (createBootShutdown), before
// preflight, the chain contexts, the resume and the API server exist, and installs the
// unhandledRejection handler with it. The cleanup reads a resource registry each boot step fills as
// it creates something (the chain contexts and their providers, then the API server, then the
// Telegram listener), so a rejection at any point of the boot (resume and arming included) gets the
// alert and the controlled shutdown, and a stage whose resource does not exist yet is logged
// skipped (op shutdown.stage.skipped-not-started) instead of run. initMultiChainShutdownHandler, at
// the end of the boot, registers the API server and the Telegram handle on the same object. Plan 24-25
// Task 3 (AUD-BUY-050, WR-06): the SIGINT/SIGTERM listeners are installed with the object at the start
// of the boot (their two-stage behavior is unchanged).
//
// Boot steps and what the cleanup can stop at each (the SUMMARY lists them): before the first chain
// context only the exit timers (none yet) and the database; after a chain context also its
// WebSocket provider; after the API server also the server; after the Telegram listener also its
// client. The DEX listeners' sockets go with their chain's WebSocket provider.

/** What the boot has created so far, read by the cleanup (one stage each). */
interface ShutdownResources {
    /** The boot's chain contexts, registered (the same array) as soon as the first is built. */
    contexts?: ChainContext[];
    apiServer?: { close: () => void };
    telegramHandle?: TelegramListenerHandle;
    /** Plan 24-19 Task 10 (AUD-DASH-003): the dry-run outcome job's interval. */
    dryRunOutcomeTimer?: TimerHandle;
}

export interface BootShutdown {
    machine: TwoStageShutdown;
    resources: ShutdownResources;
    graceMs: number;
}

/** The current boot's shutdown object (the last startMultiChainBot of this process). */
let bootShutdown: BootShutdown | null = null;

/**
 * Work the cleanup waits for before the database closes (registerShutdownDrain). A drain returns the
 * promise of its work, or null when it has nothing in flight (the cleanup then does not wait for it).
 * Its optional onDeadline runs once if the drains are still running at their deadline.
 */
interface ShutdownDrain {
    fn: () => Promise<unknown> | null;
    onDeadline?: () => void;
}
const shutdownDrains = new Map<string, ShutdownDrain>();

/**
 * Register work the shutdown cleanup must wait for before it closes the database, for example an
 * in-flight buy writing its row (D-12, plan 24-10). Each drain is called once by the cleanup and
 * its promise is awaited, all of them together, with a deadline inside the grace window
 * (SHUTDOWN_DRAIN_SHARE of graceMs); a drain that rejects or overruns is logged and the shutdown
 * goes on. Returns the function that unregisters it. A drain that returns null has nothing in flight,
 * so a shutdown with no drain work runs exactly as before (synchronously, no wait). Plan 24-10 (D-12,
 * AUD-DB-004) registers 'in-flight-buys' at boot; its onDeadline names the buys left to the boot
 * reconciliation of the next start.
 */
export function registerShutdownDrain(name: string, fn: () => Promise<unknown> | null, onDeadline?: () => void): () => void {
    const entry: ShutdownDrain = { fn, onDeadline };
    shutdownDrains.set(name, entry);
    return () => {
        if (shutdownDrains.get(name) === entry) shutdownDrains.delete(name);
    };
}

/** The share of the grace window the cleanup waits for drains, leaving the rest to close and exit. */
const SHUTDOWN_DRAIN_SHARE = 0.75;

/**
 * SIGINT_GRACE_MS (21.2-02 env knob), read when the boot creates its shutdown object: the two-stage
 * SIGINT grace before the single armed force-exit timer fires. Plan 24-09 Task 1 (AUD-DB-001, OD-25,
 * D-19, D-20): through the one strict parser with the range the bot enforced (1..2147483647 ms,
 * default 8000); a malformed value (`8s`, `abc`) refuses the boot instead of falling back.
 */
function readSigintGraceMs(): number {
    return readEnvNumber('SIGINT_GRACE_MS');
}

function skippedStage(stage: string): void {
    log.info({ op: 'shutdown.stage.skipped-not-started', stage }, `Shutdown stage skipped: the ${stage} was not started yet`);
}

/** The cleanup body, over the boot's resource registry. */
function runShutdownCleanup(resources: ShutdownResources, graceMs: number, b: ShutdownBegin): void | Promise<void> {
    log.info({ op: 'shutdown.cleanup', kind: b.kind, reason: b.reason }, 'Shutdown begun, cleaning up all chains');

    // Close API server first (stop accepting requests before providers go down)
    if (resources.apiServer) {
        log.info({ op: 'shutdown.api' }, 'Closing API server...');
        resources.apiServer.close();
    } else {
        skippedStage('API server');
    }

    // Disconnect Telegram client (D-20)
    if (resources.telegramHandle) {
        if (resources.telegramHandle.client) {
            resources.telegramHandle.client.disconnect().catch((e: unknown) => {
                log.warn({ err: e }, 'Error disconnecting Telegram client');
            });
        }
    } else {
        skippedStage('Telegram listener');
    }

    // Clear all timers across all chains (the started exit monitors with them)
    clearAllTimers();
    // Plan 24-19 Task 10 (AUD-DASH-003): the dry-run outcome job.
    if (resources.dryRunOutcomeTimer) clear(resources.dryRunOutcomeTimer);
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): every HTTP DEX poller (their own intervals) and every
    // anti-rug HTTP poller stops before the cleanup waits on drains, so no launch is seen from here on; a
    // handler already past its claim is refused at its signature (isShuttingDown, refuseIfStoppedOrPaused).
    stopAllChainPollers();
    stopAntiRugHttpPollers();

    // Remove all factory listeners and destroy WebSocket providers. Phase 24 plan 24-07 (D-38): the
    // chain's WebSocket owner is destroyed, so its current provider is destroyed and no reconnect
    // starts from the closing socket (a context with no owner destroys its provider directly).
    if (resources.contexts) {
        for (const ctx of resources.contexts) {
            if (ctx.wsProvider) {
                try {
                    // Plan 28-09 (QUAL-02, AC-7): ethers 6's removeAllListeners and destroy are async; a rejection
                    // is logged with its op, as the process handler logged it during a shutdown before.
                    Promise.resolve(ctx.wsProvider.removeAllListeners()).catch((e: unknown) => {
                        ctx.log.warn({ err: e, op: 'shutdown.ws.remove-listeners-failed' }, 'Error removing the WebSocket listeners during shutdown');
                    });
                    if (ctx.wsOwner) {
                        ctx.wsOwner.destroy().catch((e: unknown) => {
                            ctx.log.warn({ err: e }, 'Error destroying the WebSocket owner during shutdown');
                        });
                    } else {
                        Promise.resolve(ctx.wsProvider.destroy()).catch((e: unknown) => {
                            ctx.log.warn({ err: e, op: 'shutdown.ws.destroy-failed' }, 'Error destroying WebSocket provider during shutdown');
                        });
                    }
                } catch (e) {
                    ctx.log.warn({ err: e }, 'Error destroying WebSocket provider during shutdown');
                }
            }
        }
    } else {
        skippedStage('chain providers');
    }

    const closeAndExit = (): void => {
        // Plan 27-20 (AC-42, D-17): every timer of the registry stops here, after the drains (the waits below
        // have settled or reached their deadline) and before the database closes; a timer requested from here
        // on is logged and not started. The armed 'shutdown.grace' backstop stays armed, so a hung closeDb
        // still exits. The exit monitors' intervals were already cleared above (clearAllTimers), as before.
        disposeAll();
        // Close database
        log.info({ op: 'shutdown.db' }, 'Closing database');
        closeDb();

        log.info({ op: 'shutdown.complete', exitCode: b.exitCode }, 'Multi-chain shutdown cleanup complete, exiting');
        process.exit(b.exitCode);
    };

    // Registered drains and this shutdown's own pending work (its alert) finish first, bounded.
    const waits: Promise<unknown>[] = [...b.pending];
    const waiting: ShutdownDrain[] = [];
    for (const [name, drain] of shutdownDrains) {
        try {
            const work = drain.fn();
            if (work === null) continue;
            waiting.push(drain);
            waits.push(
                Promise.resolve(work).catch((err: unknown) => {
                    log.warn({ err, drain: name, op: 'shutdown.drain.failed' }, 'A shutdown drain failed');
                }),
            );
        } catch (err) {
            log.warn({ err, drain: name, op: 'shutdown.drain.failed' }, 'A shutdown drain failed');
        }
    }
    if (waits.length === 0) {
        closeAndExit();
        return;
    }
    const deadlineMs = Math.floor(graceMs * SHUTDOWN_DRAIN_SHARE);
    log.info({ op: 'shutdown.drains', count: waits.length, deadlineMs }, 'Waiting for in-flight work before closing the database');
    return new Promise<void>((resolve, reject) => {
        let finished = false;
        const proceed = (timedOut: boolean): void => {
            if (finished) return;
            finished = true;
            if (timedOut) {
                log.warn({ op: 'shutdown.drains.deadline', deadlineMs }, 'Shutdown drains still running at their deadline; closing anyway');
                for (const d of waiting) {
                    try {
                        d.onDeadline?.();
                    } catch (err) {
                        log.warn({ err, op: 'shutdown.drain.on-deadline-failed' }, 'A shutdown drain could not report its deadline');
                    }
                }
            }
            try {
                closeAndExit();
                resolve();
            } catch (e) {
                // Plan 28-11 (QUAL-01): the one reader (twoStageShutdown's failed) logs e.message of an Error and
                // String(e) of anything else, so a non-Error wrapped in an Error of that text logs the same line.
                reject(e instanceof Error ? e : new Error(String(e)));
            }
        };
        const deadline = once(
            'shutdown.drain-deadline',
            deadlineMs,
            () => {
                proceed(true);
            },
            { unref: true },
        );
        // Plan 28-09 (QUAL-02, AC-7): allSettled never rejects; a throw from this callback is logged with its
        // op, as the process handler logged it during a shutdown before, and the deadline still proceeds.
        Promise.allSettled(waits)
            .then(() => {
                clear(deadline);
                proceed(false);
            })
            .catch((err: unknown) => {
                log.error({ err, op: 'shutdown.drains.settle-failed' }, 'The shutdown could not proceed after its drains settled');
            });
    });
}

/**
 * The process-level backstop (D-01): one module-level function, so an install is an identity check
 * (installed again only when it is not in the listener list, for example after a test teardown
 * removed it). An escaped rejection is logged (op process.unhandled-rejection), alerted once (the
 * positions on the enabled chains are now UNMONITORED; restart with Node 26's node.exe on src/app/main.ts) and starts the
 * controlled shutdown, which waits for that alert before it closes the database. During a shutdown
 * (a signal's or a controlled one) a rejection is only logged
 * (op process.unhandled-rejection.during-shutdown). An uncaughtException has its own listener,
 * onUncaughtException, on the same shutdown state (D-63, which amends D-01).
 */
function onUnhandledRejection(reason: unknown): void {
    if (isShuttingDown()) {
        log.error(
            { op: 'process.unhandled-rejection.during-shutdown', err: reason },
            'Unhandled rejection during the shutdown: logged only, the shutdown already running goes on',
        );
        return;
    }
    const chains = (bootShutdown?.resources.contexts ?? []).map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const what = alertErrorText(reason);
    log.error({ op: 'process.unhandled-rejection', err: reason, chains }, 'Unhandled rejection: alerting and starting the controlled shutdown');
    const alert = sendTelegramAlert(
        `*BOT STOPPED* after an unhandled error (${what}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with Node 26's node.exe on src/app/main.ts (going-live.md section 8; not npm start).`,
    ).catch((e: unknown) => {
        log.warn({ err: e, op: 'process.unhandled-rejection.alert-failed' }, 'The shutdown alert could not be sent');
    });
    beginControlledShutdown('unhandled-rejection', [alert]);
}

/**
 * Phase 24 plan 24-07 (D-63, amends D-01; OD-6): the same backstop for an uncaught exception, a
 * throw out of a timer or event-handler callback (AUD-ANTIRUG-026 was one). Node says it is not safe
 * to resume normal operation after one, so the bot never does: it logs (op process.uncaught-exception,
 * with the origin Node reports), sends the same alert once (the positions on the enabled chains are
 * now UNMONITORED; restart with Node 26's node.exe on src/app/main.ts) and starts the same one-time controlled shutdown, which
 * waits for that alert (bounded inside the grace window) before it closes the database and exits 1;
 * the shutdown's own grace timer still force-exits if the cleanup cannot finish. It shares the one
 * shutdown state with the signals and the rejection handler: during any shutdown an uncaught
 * exception is only logged (op process.uncaught-exception.during-shutdown) and the running shutdown
 * goes on. Installed at the same point as the rejection handler (the start of startMultiChainBot),
 * so it covers the same window, the boot's resume included. If no shutdown can be started at all
 * (no boot created the shutdown object, which the install order rules out), the process exits 1
 * at once, as Node itself would, rather than run on. Each crash source is still fixed where it is
 * (AC-19): this listener is the backstop, never the fix.
 */
function onUncaughtException(err: unknown, origin: string): void {
    if (isShuttingDown()) {
        log.error(
            { op: 'process.uncaught-exception.during-shutdown', err, origin },
            'Uncaught exception during the shutdown: logged only, the shutdown already running goes on',
        );
        return;
    }
    const chains = (bootShutdown?.resources.contexts ?? []).map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const what = alertErrorText(err);
    log.error({ op: 'process.uncaught-exception', err, origin, chains }, 'Uncaught exception: alerting and starting the controlled shutdown');
    const alert = sendTelegramAlert(
        `*BOT STOPPED* after an uncaught exception (${what}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with Node 26's node.exe on src/app/main.ts (going-live.md section 8; not npm start).`,
    ).catch((e: unknown) => {
        log.warn({ err: e, op: 'process.uncaught-exception.alert-failed' }, 'The shutdown alert could not be sent');
    });
    if (!beginControlledShutdown('uncaught-exception', [alert])) {
        log.fatal({ op: 'process.uncaught-exception.no-shutdown' }, 'Uncaught exception with no shutdown object: exiting now');
        process.exit(1);
    }
}

function installUnhandledRejectionHandler(): void {
    if (!process.listeners('unhandledRejection').includes(onUnhandledRejection)) process.on('unhandledRejection', onUnhandledRejection);
    // D-63: the uncaught-exception backstop goes in with it, by the same identity check.
    if (!process.listeners('uncaughtException').includes(onUncaughtException)) process.on('uncaughtException', onUncaughtException);
}

/**
 * Create this boot's shutdown object and install the rejection and uncaught-exception handlers (the
 * first step of startMultiChainBot). Plan 24-25 Task 3 (AUD-BUY-050, WR-06): the two-stage
 * SIGINT/SIGTERM handlers are installed here too, on this same object, so a Ctrl+C at any point of the
 * boot runs the graceful shutdown (in-flight-buy drain, closeDb) instead of Node's default kill (was:
 * installed by initMultiChainShutdownHandler at the very end of the boot). A stage whose resource
 * does not exist yet is skipped (shutdown.stage.skipped-not-started), and the boot stops at its next step.
 */
export function createBootShutdown(): BootShutdown {
    const graceMs = readSigintGraceMs();
    const resources: ShutdownResources = {};
    const machine = createTwoStageShutdown({
        log,
        graceMs,
        cleanup: (b) => runShutdownCleanup(resources, graceMs, b),
    });
    bootShutdown = { machine, resources, graceMs };
    setShutdownMachine(machine);
    installUnhandledRejectionHandler();
    machine.install();
    return bootShutdown;
}

export function initMultiChainShutdownHandler(shutdown: BootShutdown, apiServer?: { close: () => void }, telegramHandle?: TelegramListenerHandle): void {
    // The late resources join the registry the cleanup reads. The signals (Finding B layer 2,
    // D-SIGINT-TWO-STAGE) are on the same object since its creation (createBootShutdown, AUD-BUY-050).
    shutdown.resources.apiServer = apiServer;
    shutdown.resources.telegramHandle = telegramHandle;
}
