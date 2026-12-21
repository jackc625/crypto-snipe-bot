import type { ChainContext, DexConfig } from '../chain/index.ts';
import type { PositionRef } from '../chain/positionRef.ts';

// ---------------------------------------------------------------------------
// The late-bound monitor re-arm (Phase 27 plan 27-10 REFACTOR R1; 27-CONTEXT D-32, 27-PLACEMENT F1)
//
// The monitor enqueues sells, the worker runs them, and four sell-side functions re-arm the monitor
// (restoreHeldAfterReorg, handleNonClosingExit, routinePausedSkip, rearmPollIfHeld): one call group
// that no split into modules can hold without an import cycle. Those paths call the monitor through
// this binding instead, the second such binding after the anti-rug arm (bindAntiRugArm, D-21). The
// monitor code binds its startExitMonitor and resumeExitMonitor with bindExitMonitorArm when it loads
// (its last statement; the exit surface always loads it, so every composition that reaches a sell
// path is bound before any position exists). A bound arm returns the monitor function's own promise,
// so each caller awaits exactly what it awaited before. Unbound, the arm rejects with an Error whose
// code is EXIT_MONITOR_ARM_UNBOUND, which reaches the caller's existing error path; it is never a
// silent no-op.
// ---------------------------------------------------------------------------

/** resumeExitMonitor, as the sell paths' re-arm calls it. */
type ResumeExitMonitorFn = (
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
) => Promise<void>;

/** startExitMonitor, as the reorg restore calls it. */
type StartExitMonitorFn = (
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountNative: string,
    ref: PositionRef,
    originalTokenAmount: bigint,
    sellTaxBps?: number,
) => Promise<void>;

/** The two monitor entry points the monitor code binds once, when it loads. */
interface ExitMonitorArm {
    resumeExitMonitor: ResumeExitMonitorFn;
    startExitMonitor: StartExitMonitorFn;
}

let boundExitMonitorArm: ExitMonitorArm | undefined;

/** The monitor code binds its startExitMonitor and resumeExitMonitor here once, when it loads. */
export function bindExitMonitorArm(arm: ExitMonitorArm): void {
    boundExitMonitorArm = arm;
}

/** The rejection an unbound arm returns (never a silent no-op). */
function exitMonitorArmUnbound(): Promise<never> {
    return Promise.reject(
        Object.assign(
            new Error('EXIT_MONITOR_ARM_UNBOUND: the exit monitor has not bound its startExitMonitor/resumeExitMonitor; the position is NOT re-armed'),
            {
                code: 'EXIT_MONITOR_ARM_UNBOUND',
            },
        ),
    );
}

/** resumeExitMonitor through the bound arm: the bound function's own promise, or the unbound rejection. */
export function armResumeExitMonitor(...args: Parameters<ResumeExitMonitorFn>): Promise<void> {
    const arm = boundExitMonitorArm;
    if (!arm) return exitMonitorArmUnbound();
    return arm.resumeExitMonitor(...args);
}

/** startExitMonitor through the bound arm: the bound function's own promise, or the unbound rejection. */
export function armStartExitMonitor(...args: Parameters<StartExitMonitorFn>): Promise<void> {
    const arm = boundExitMonitorArm;
    if (!arm) return exitMonitorArmUnbound();
    return arm.startExitMonitor(...args);
}
