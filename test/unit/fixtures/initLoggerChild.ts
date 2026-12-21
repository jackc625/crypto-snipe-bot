// test/unit/fixtures/initLoggerChild.ts
// Phase 27 plan 27-18 (D-15, AC-23): the child test/unit/initGuards.test.ts starts through spawnRailedChild with
// VITEST unset. Never imported by a test: run only as a child, in one of two modes (argv[2]):
//
//   seam       loads src/infra/logger.ts, makes a child logger at load (as ~35 modules do at import), then
//              calls initLogger with LOG_LEVEL from the environment, as the entries do;
//   reference  builds today's logger as src/infra/logger.ts built it at import before 27-18:
//              pino({ level: LOG_LEVEL || 'info', timestamp: isoTime, base: undefined }), default destination.
//
// Both then write the same calls, LINES info lines included, and exit at once with process.exit(0), so a
// line still buffered when the process exits is printed only by the exit flush. The last stderr line is
// the JSON of the process 'exit' listener counts: before the logger existed, after it was created (for
// the seam, after its module loaded) and, for the seam, after initLogger.

export {};

const LINES = 2000;

function write(child: { [k: string]: (...a: unknown[]) => void }, root: { info: (...a: unknown[]) => void }): void {
    child.debug({ a: 1 }, 'debug line');
    child.info({ a: 1, list: [1, 2], nested: { b: 'x' } }, 'info line');
    child.warn('warn line');
    child.error({ err: new Error('boom') }, 'error line');
    root.info('root line');
    for (let i = 0; i < LINES; i++) child.info({ i }, 'bulk line');
    child.fatal({ last: true }, 'last line before exit');
}

void (async (): Promise<void> => {
    const mode = process.argv[2];
    const before = process.listenerCount('exit');
    if (mode === 'seam') {
        const mod = await import('../../../src/infra/logger.ts');
        const child = mod.logger.child({ module: 'probe' });
        const atLoad = process.listenerCount('exit');
        mod.initLogger({ level: process.env.LOG_LEVEL });
        const afterInit = process.listenerCount('exit');
        process.stderr.write(`${JSON.stringify({ before, atLoad, afterInit })}\n`);
        write(child as never, mod.logger as never);
    } else if (mode === 'reference') {
        const pino = (await import('pino')).default;
        const root = pino({ level: process.env.LOG_LEVEL || 'info', timestamp: pino.stdTimeFunctions.isoTime, base: undefined });
        const child = root.child({ module: 'probe' });
        const atLoad = process.listenerCount('exit');
        process.stderr.write(`${JSON.stringify({ before, atLoad })}\n`);
        write(child as never, root as never);
    } else {
        process.stderr.write(`initLoggerChild: unknown mode ${String(mode)}\n`);
        process.exit(4);
    }
    process.exit(0);
})().catch((e: unknown) => {
    process.stderr.write(`initLoggerChild: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exit(5);
});
