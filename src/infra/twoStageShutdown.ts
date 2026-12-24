// ---------------------------------------------------------------------------
// Two-stage SIGINT / SIGTERM shutdown (Phase 21.2-09, Finding B layer 2)
// D-SIGINT-TWO-STAGE + RESEARCH Candidate Escalation #3.
// ---------------------------------------------------------------------------
//
// WHY (the Finding B symptom): the OLD single-stage `gracefulShutdown` armed a
// single 5s `.unref()` force-exit timer and ran cleanup + `process.exit(0)`
// inline. On a PARKED event loop (a synchronous `bundle.wait()` await chain that
// blocked the loop for ~222s) the listener is QUEUED but never executes, and the
// 5s timer competes with the SAME parked loop — so Ctrl+C does nothing until
// `taskkill`. That single competing timer IS the symptom (T-21.2-DOUBLE-TIMER).
//
// THE FIX (REPLACE, not augment — never two competing force-exit timers):
//   * FIRST signal  → begin graceful shutdown (set `shuttingDown`, run the
//     injected cleanup body — exit_state is already persisted each cycle so the
//     flush is a no-op; in-flight submits are abandoned best-effort, which is
//     SAFE because D-PERSIST-FAILED-HELD restart-resumes them and
//     D-NONCE-AUTHORITY-ALL makes the nonce recoverable) AND arm a SINGLE
//     force-exit `setTimeout(...).unref()` over SIGINT_GRACE_MS. The `.unref()`
//     means the grace timer can never itself keep the process alive.
//   * SECOND signal OR the grace timeout → `process.exit()` immediately.
//
// The state machine below is a PURE factory (no module-level side effects, no
// provider/DB access) so it is unit-testable with a mocked `process.exit` and
// fake timers (test/unit/bot/twoStageSigint.test.ts). The real cleanup body is
// injected by `initMultiChainShutdownHandler`.

import { backstop } from './timers.ts';

/** Minimal logger surface the two-stage handler needs (matches pino child). */
interface ShutdownLog {
    info: (obj: Record<string, unknown>, msg?: string) => void;
    warn: (obj: Record<string, unknown>, msg?: string) => void;
    error: (obj: Record<string, unknown> | string, msg?: string) => void;
}

/**
 * How one shutdown began, passed to the cleanup body (Phase 24 plan 24-06, D-01, AC-20).
 *   kind      'signal' (the first SIGINT/SIGTERM) or 'controlled' (beginControlledShutdown, for
 *             example after an unhandled rejection).
 *   reason    the signal name, or the controlled shutdown's reason.
 *   exitCode  what the cleanup exits with when it completes: 0 after a signal (today's exit), 1
 *             after a controlled shutdown, so a supervisor sees the bot stopped on a failure.
 *   pending   work the cleanup waits for (bounded, inside the grace window) before the database
 *             closes, besides the registered drains: the controlled shutdown's own alert.
 */
export interface ShutdownBegin {
    kind: 'signal' | 'controlled';
    reason: string;
    exitCode: number;
    pending: Promise<unknown>[];
}

export interface TwoStageShutdownOptions {
    log: ShutdownLog;
    /** Force-exit grace budget (ms) before the armed `.unref()`'d timer fires. */
    graceMs: number;
    /**
     * Graceful cleanup body — invoked exactly once, by whichever starts the shutdown first (the
     * first signal or beginControlledShutdown). It owns stopping timers, tearing down providers,
     * closing the DB, and (on a clean completion) calling `process.exit` itself. It may return a
     * promise (it waits for drains); a throw or a rejection is logged. If it parks/hangs, the armed
     * grace timer forces the exit instead.
     */
    cleanup: (begin: ShutdownBegin) => void | Promise<void>;
}

export interface TwoStageShutdown {
    /** Process one delivered signal through the two-stage state machine. */
    stage: (signal: string) => void;
    /** Register the handler on SIGINT + SIGTERM (one path, both signals). */
    install: () => void;
    /** The ONE shutdown state: set by the first signal and by beginControlledShutdown alike. */
    isShuttingDown: () => boolean;
    /**
     * Start the controlled shutdown (the same cleanup body as a signal) unless a shutdown already
     * began, in which case it returns false at once and runs nothing (AC-20: a second rejection
     * starts no second shutdown and skips no stage of the first). A signal after it still forces
     * exit 130 (two-stage), as a second Ctrl+C does today.
     */
    beginControlledShutdown: (reason: string, pending?: Promise<unknown>[]) => boolean;
}

/**
 * Build the two-stage SIGINT/SIGTERM state machine. The FIRST signal arms ONE
 * `.unref()`'d grace force-exit timer and runs the injected cleanup; a SECOND
 * signal OR the grace timeout forces an immediate `process.exit()`. There is
 * exactly ONE force-exit path — the old competing 5s timer is gone.
 *
 * Phase 24 plan 24-06 (D-01, AC-20): beginControlledShutdown shares the same `shuttingDown` flag
 * (read through isShuttingDown), arms the same single grace timer and runs the same cleanup, so a
 * signal and a controlled shutdown can never both run it.
 */
export function createTwoStageShutdown(opts: TwoStageShutdownOptions): TwoStageShutdown {
    const { log: shutdownLog, graceMs, cleanup } = opts;
    let shuttingDown = false;

    function begin(b: ShutdownBegin): void {
        shuttingDown = true;
        // Arm the SINGLE force-exit timer FIRST, BEFORE running cleanup, so even
        // if the cleanup body itself parks the loop the grace timer is already
        // scheduled. `.unref()` so it never keeps the process alive on its own
        // (mirrors withTimeout.ts and the prior force-exit posture).
        // Plan 27-20 (D-17): it is the timer registry's named backstop 'shutdown.grace', always unref'd, which
        // the cleanup's disposeAll leaves armed (a hung closeDb still exits) and the zero-timers check excludes.
        backstop('shutdown.grace', graceMs, () => {
            shutdownLog.error({ graceMs }, 'Grace timeout elapsed — forcing exit');
            process.exit(1);
        });

        // Run the graceful cleanup body. It may call process.exit itself on a clean
        // completion; if it throws, rejects or parks, the armed grace timer above is the
        // safety net (and a second signal forces exit immediately).
        const failed = (e: unknown): void => {
            shutdownLog.error({ err: e instanceof Error ? e.message : String(e) }, 'Error during graceful shutdown cleanup — grace timer will force exit');
        };
        try {
            const done = cleanup(b);
            if (done && typeof done.then === 'function') done.then(undefined, failed);
        } catch (e) {
            failed(e);
        }
    }

    function stage(signal: string): void {
        // SECOND signal (or any signal after the first): hard stop, no waiting.
        // 130 = 128 + SIGINT(2), the conventional exit code for Ctrl+C.
        if (shuttingDown) {
            shutdownLog.error({ signal }, 'Second signal — forcing immediate exit');
            process.exit(130);
            return;
        }

        shutdownLog.info({ signal, graceMs }, 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now');
        begin({ kind: 'signal', reason: signal, exitCode: 0, pending: [] });
    }

    function beginControlledShutdown(reason: string, pending: Promise<unknown>[] = []): boolean {
        if (shuttingDown) return false;
        shutdownLog.info({ reason, graceMs, op: 'shutdown.controlled.begun' }, 'Controlled shutdown begun — send SIGINT to force-exit now');
        begin({ kind: 'controlled', reason, exitCode: 1, pending });
        return true;
    }

    function install(): void {
        process.on('SIGINT', () => {
            stage('SIGINT');
        });
        process.on('SIGTERM', () => {
            stage('SIGTERM');
        });
    }

    return { stage, install, isShuttingDown: () => shuttingDown, beginControlledShutdown };
}
