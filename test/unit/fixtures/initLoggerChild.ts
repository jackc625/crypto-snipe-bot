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
// line still buffered when the process exits is printed only by the exit flush. pino writes its first line on
// a pool thread and buffers the lines after it until that write is reported back; on a loaded machine the exit
// flush can run before the pool thread does, and the first line is then printed last. So the child stops after
// the warn line, with its event loop blocked, until the parent has received the first line and sends a byte on
// stdin: every later line is still buffered at exit, and the order is fixed. The last stderr line is
// the JSON of the process 'exit' listener counts: before the logger existed, after it was created (for
// the seam, after its module loaded) and, for the seam, after initLogger.

import * as fs from 'node:fs';
import type { Logger } from 'pino';

const LINES = 2000;

function write(child: Logger, root: Logger): void {
    child.debug({ a: 1 }, 'debug line');
    child.info({ a: 1, list: [1, 2], nested: { b: 'x' } }, 'info line');
    child.warn('warn line');
    if (fs.readSync(0, Buffer.alloc(1)) !== 1) throw new Error('stdin closed before the parent received the first line');
    child.error({ err: new Error('boom') }, 'error line');
    root.info('root line');
    for (let i = 0; i < LINES; i++) child.info({ i }, 'bulk line');
    child.fatal({ last: true }, 'last line before exit');
}

void (async (): Promise<void> => {
    const mode = process.argv.at(2);
    const before = process.listenerCount('exit');
    if (mode === 'seam') {
        const mod = await import('../../../src/infra/logger.ts');
        const child = mod.logger.child({ module: 'probe' });
        const atLoad = process.listenerCount('exit');
        mod.initLogger({ level: process.env.LOG_LEVEL });
        const afterInit = process.listenerCount('exit');
        process.stderr.write(`${JSON.stringify({ before, atLoad, afterInit })}\n`);
        write(child, mod.logger);
    } else if (mode === 'reference') {
        const pino = (await import('pino')).default;
        const root = pino({ level: process.env.LOG_LEVEL || 'info', timestamp: pino.stdTimeFunctions.isoTime, base: undefined });
        const child = root.child({ module: 'probe' });
        const atLoad = process.listenerCount('exit');
        process.stderr.write(`${JSON.stringify({ before, atLoad })}\n`);
        write(child, root);
    } else {
        process.stderr.write(`initLoggerChild: unknown mode ${String(mode)}\n`);
        process.exit(4);
    }
    process.exit(0);
})().catch((e: unknown) => {
    process.stderr.write(`initLoggerChild: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exit(5);
});
