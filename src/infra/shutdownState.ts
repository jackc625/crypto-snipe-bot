import type { TwoStageShutdown } from './twoStageShutdown.ts';

/**
 * The current boot's shutdown state machine: the same object as bootShutdown.machine, set at the same
 * moment by createBootShutdown. isShuttingDown and beginControlledShutdown read it here, so the buy
 * code's "is the process shutting down" check needs only the machine, not the boot's resources
 * (27-PLACEMENT.md section 3, R2).
 */
let shutdownMachine: TwoStageShutdown | null = null;

export function setShutdownMachine(machine: TwoStageShutdown): void {
    shutdownMachine = machine;
}

/** True once this boot's shutdown began, by a signal or by beginControlledShutdown (one state). */
export function isShuttingDown(): boolean {
    return shutdownMachine?.isShuttingDown() ?? false;
}

/**
 * Start the controlled shutdown: the signal path's cleanup stages, run once. Returns false (and
 * runs nothing) when a shutdown already began, or when no boot created the shutdown object.
 */
export function beginControlledShutdown(reason: string, pending: Promise<unknown>[] = []): boolean {
    if (!shutdownMachine) return false;
    return shutdownMachine.beginControlledShutdown(reason, pending);
}
