// src/utils/logger.ts
// Structured JSON logger using pino.
//
// Phase 27 plan 27-18 (STRUCT-04, AC-21, AC-23, AC-24; CONTEXT D-15; RESEARCH Pattern 5c): an explicit-init
// module with a deferred root. Loading this file creates the root logger on an output that is not connected
// yet: it writes nothing and registers no process 'exit' listener, and the module-level logger.child() calls
// of the other modules work as before (a named import-time exception, 27-PLACEMENT.md E2). initLogger({ level })
// sets the root's level, which the children follow, and connects stdout the way pino connected it at import
// before (fd 1 through sonic-boom, flushed on exit), so every line keeps its level, fields and exit flush. A
// line written before initLogger throws NotInitializedError; a second initLogger throws
// AlreadyInitializedError. LOG_LEVEL comes from the caller (each entry passes today's source, D-03 hold-back
// unchanged; OD-10 stays Phase 29).
import pino from 'pino';
import { mayBeMissing } from './guardReads.ts';
import { AlreadyInitializedError, NotInitializedError } from '../config/initErrors.ts';

/** The connected output; sonic-boom (stdout) has flush, a plain stream may not. */
let destination: (pino.DestinationStream & { flush?: (cb: (err?: Error) => void) => void }) | null = null;

/** The root's output: forwards each line to the destination initLogger connects, and refuses before it. */
const output = {
    write(line: string): void {
        if (destination === null) throw new NotInitializedError('logger', 'a log line was written');
        destination.write(line);
    },
    flush(cb?: (err?: Error) => void): void {
        const d = destination;
        if (d !== null && typeof d.flush === 'function') d.flush(cb ?? (() => undefined));
        else cb?.();
    },
};

export const logger = pino(
    {
        timestamp: pino.stdTimeFunctions.isoTime,
        base: undefined,
    },
    output,
);

/**
 * pino's own default destination (pino/lib/tools.js normalizeArgs): stdout's fd through sonic-boom, which
 * registers the exit flush, or process.stdout itself when its write has been replaced.
 */
function stdoutDestination(): pino.DestinationStream {
    const out = process.stdout;
    if (out.write !== (out.constructor as { prototype: { write: unknown } }).prototype.write) return out;
    return pino.destination(mayBeMissing(out.fd) || 1);
}

/** Set the level (unset or empty: 'info', as before) and connect stdout. Once per process. */
export function initLogger(opts: { level: string | undefined }): void {
    if (destination !== null) throw new AlreadyInitializedError('logger');
    logger.level = opts.level || 'info';
    destination = stdoutDestination();
}

/** Whether initLogger has run in this module instance. */
export function isLoggerInitialized(): boolean {
    return destination !== null;
}
