// test/integration/fixtures/importSideEffectsChild.ts
//
// Phase 27 plan 27-19 (STRUCT-04, SPEC AC-21; CONTEXT D-08, D-15, D-21, D-32; RESEARCH Live Measurements 4,
// Pitfall 10): the child test/integration/importSideEffects.test.ts starts through spawnRailedChild (the rails
// preload: network deny, the database tripwire, the .env block). Never imported by a test: run only as a child.
//
// It empties the environment first (every key but the OS essentials, PATH and the rails' own keys is deleted:
// the inert test env, VITEST included, is gone), then watches, before the first import of the bot's code:
//   - files: fs open, read, write, create, copy, rename, remove and mkdir calls (sync, callback, promise and
//     stream forms; the ES named imports of node:fs see the wrapped functions through syncBuiltinESMExports),
//     and better-sqlite3's Database constructor (the rails' database tripwire refuses a real one anyway);
//   - timers: globalThis setTimeout, setInterval and setImmediate, node:timers' functions and
//     node:timers/promises (an unref'd timer is invisible to getActiveResourcesInfo, Pitfall 10), plus
//     process.getActiveResourcesInfo() itself;
//   - network: net.Socket connect, net.Server listen, http and https request and get, dns lookup and
//     globalThis.fetch (the rails' listen/connect watch still decides; this only counts);
//   - process.env: a snapshot of every key and value;
//   - process event listeners: the listener count of every event name;
//   - output: the bytes written to stdout and stderr;
//   - process.exit: replaced by a function that throws, so a module that exits is a finding, not the end.
// Then it imports every src/**/*.ts module but src/app/main.ts, in sorted order (a directory walk), one at a
// time, and after each import compares every observation with the one before it. Any difference, and any
// import that throws, is a finding naming the module. The named import-time exceptions (27-PLACEMENT.md
// section 7: registerSingleton, the inert logger root and its child() calls, bindAntiRugArm, the
// evaluateRugSignals binding, bindExitMonitorArm, the exit worker's allocation, and the Node floor, which on
// the pinned Node does nothing) have no observable effect, so nothing is exempted here.
//
// Output: one stdout line, RESULT_PREFIX + JSON { imported, modules, findings }, written with the original
// stdout write after the last import. Then it exits 0 at once (a handle a module left open cannot keep it
// alive; the findings name it), and 2 on a setup failure.

import { createRequire, syncBuiltinESMExports } from 'node:module';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// The built-ins' CommonJS objects, which can be patched (an ES namespace object cannot); syncBuiltinESMExports
// below then hands the patched functions to every ES named import of them.
const builtin = createRequire(import.meta.filename);
const fs = builtin('node:fs') as typeof import('node:fs');
const dns = builtin('node:dns') as typeof import('node:dns');
const http = builtin('node:http') as typeof import('node:http');
const https = builtin('node:https') as typeof import('node:https');
const net = builtin('node:net') as typeof import('node:net');
const timers = builtin('node:timers') as typeof import('node:timers');
const timersPromises = builtin('node:timers/promises') as typeof import('node:timers/promises');

const RESULT_PREFIX = 'IMPORT_SIDE_EFFECTS ';
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const SRC = path.join(REPO_ROOT, 'src');
const EXCLUDED = new Set(['src/app/main.ts']);

/** Kept in the emptied environment: the OS essentials spawnRailedChild copies, PATH, and the rails' own keys. */
const KEPT_ENV = /^(SYSTEMROOT|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|HOME|TEMP|TMP|TMPDIR|PATH|NODE_OPTIONS|CSB_RAIL_.*)$/i;

const writeOut = process.stdout.write.bind(process.stdout);
const writeErr = process.stderr.write.bind(process.stderr);
const realExit: (code?: number) => never = process.exit.bind(process);

function setupFailure(why: string): never {
    writeErr(`importSideEffectsChild: ${why}\n`);
    realExit(2);
}

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { name?: unknown };
if (pkg.name !== 'crypto-snipe-bot') setupFailure(`${REPO_ROOT} is not the crypto-snipe-bot repository`);

function listModules(): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(path.relative(REPO_ROOT, full).split(path.sep).join('/'));
        }
    };
    walk(SRC);
    return out.filter((m) => !EXCLUDED.has(m)).sort();
}

const modules = listModules();

for (const k of Object.keys(process.env)) if (!KEPT_ENV.test(k)) delete process.env[k];

// ---- the watch ------------------------------------------------------------------------------------------

const counts = new Map<string, number>();
const details = new Map<string, string[]>();
let watching = false;

function note(kind: string, detail: string): void {
    if (!watching) return;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const list = details.get(kind) ?? [];
    if (list.length < 5) list.push(detail);
    details.set(kind, list);
}

function describeArg(a: unknown): string {
    if (typeof a === 'string') return a;
    if (a instanceof URL) return a.href;
    if (typeof a === 'number') return `fd ${a}`;
    if (a && typeof a === 'object') {
        const o = a as { href?: unknown; host?: unknown; hostname?: unknown; port?: unknown; path?: unknown };
        return JSON.stringify({ href: o.href, host: o.host ?? o.hostname, port: o.port, path: o.path });
    }
    return String(a);
}

Error.stackTraceLimit = 30;

/**
 * Whether the call came from Node itself: the frame right below this wrapper is internal (node:...), as when
 * the module loader reads the source of the module being imported (ES and CommonJS alike). A call made by a
 * module's own code, a library's included, has that module's file there and is an effect of the import.
 */
function fromNodeItself(): boolean {
    const frames = (new Error().stack ?? '').split('\n').slice(1);
    const caller = frames.find((f) => !f.includes(import.meta.filename) && !f.includes(import.meta.url));
    return caller !== undefined && /\(node:|at node:/.test(caller);
}

function wrap(target: Record<string, unknown>, name: string, kind: string): void {
    const original = target[name];
    if (typeof original !== 'function') return;
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
        if (watching && !fromNodeItself()) note(kind, `${name}(${describeArg(args[0])})`);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
    Object.defineProperty(wrapped, 'name', { value: name });
    // Keep the static members (fs.realpathSync.native, setTimeout's promisify symbol).
    for (const key of Reflect.ownKeys(original)) {
        if (key === 'length' || key === 'name' || key === 'prototype') continue;
        try {
            Object.defineProperty(wrapped, key, Object.getOwnPropertyDescriptor(original, key)!);
        } catch {
            // a non-configurable own property; the copy is best effort
        }
    }
    target[name] = wrapped;
}

const fsRec = fs as unknown as Record<string, unknown>;
for (const name of [
    'openSync',
    'open',
    'readFileSync',
    'readFile',
    'writeFileSync',
    'writeFile',
    'appendFileSync',
    'appendFile',
    'mkdirSync',
    'mkdir',
    'mkdtempSync',
    'mkdtemp',
    'copyFileSync',
    'copyFile',
    'renameSync',
    'rename',
    'rmSync',
    'rm',
    'unlinkSync',
    'unlink',
    'createReadStream',
    'createWriteStream',
    'opendirSync',
    'watch',
    'watchFile',
]) {
    wrap(fsRec, name, 'file');
}
const fsPromises = fs.promises as unknown as Record<string, unknown>;
for (const name of ['open', 'readFile', 'writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'copyFile', 'rename', 'rm', 'unlink', 'opendir', 'watch'])
    wrap(fsPromises, name, 'file');

const timersRec = timers as unknown as Record<string, unknown>;
for (const name of ['setTimeout', 'setInterval', 'setImmediate']) {
    wrap(timersRec, name, 'timer');
    wrap(globalThis as unknown as Record<string, unknown>, name, 'timer');
}
const timersPromisesRec = timersPromises as unknown as Record<string, unknown>;
for (const name of ['setTimeout', 'setInterval', 'setImmediate', 'scheduler']) wrap(timersPromisesRec, name, 'timer');

wrap(net.Socket.prototype as unknown as Record<string, unknown>, 'connect', 'network');
wrap(net.Server.prototype as unknown as Record<string, unknown>, 'listen', 'network');
wrap(net as unknown as Record<string, unknown>, 'connect', 'network');
wrap(net as unknown as Record<string, unknown>, 'createConnection', 'network');
for (const mod of [http, https] as unknown as Record<string, unknown>[]) {
    wrap(mod, 'request', 'network');
    wrap(mod, 'get', 'network');
}
wrap(dns as unknown as Record<string, unknown>, 'lookup', 'network');
wrap(dns.promises as unknown as Record<string, unknown>, 'lookup', 'network');
wrap(globalThis as unknown as Record<string, unknown>, 'fetch', 'network');

// better-sqlite3's constructor, through its CommonJS module object (every importer gets this same object).
const requireFromRoot = createRequire(path.join(REPO_ROOT, 'package.json'));
const sqliteId = requireFromRoot.resolve('better-sqlite3');
const SqliteOriginal = requireFromRoot('better-sqlite3') as new (...a: unknown[]) => unknown;
const SqliteWatched = new Proxy(SqliteOriginal, {
    construct(target, args, newTarget) {
        note('file', `better-sqlite3 Database(${describeArg(args[0])})`);
        return Reflect.construct(target, args, newTarget) as object;
    },
    apply(target, thisArg, args) {
        note('file', `better-sqlite3 Database(${describeArg(args[0])})`);
        return Reflect.apply(target as unknown as (...a: unknown[]) => unknown, thisArg, args);
    },
});
const cached = requireFromRoot.cache[sqliteId];
if (!cached) setupFailure('better-sqlite3 is not in the require cache after its load');
cached.exports = SqliteWatched;

syncBuiltinESMExports();

process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
    note('stdout', String(chunk).slice(0, 200));
    return (writeOut as (...a: unknown[]) => boolean)(chunk, ...rest);
}) as typeof process.stdout.write;
process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => {
    note('stderr', String(chunk).slice(0, 200));
    return (writeErr as (...a: unknown[]) => boolean)(chunk, ...rest);
}) as typeof process.stderr.write;

class ExitCalled extends Error {
    constructor(code: unknown) {
        super(`process.exit(${String(code)})`);
        this.name = 'ExitCalled';
    }
}
process.exit = ((code?: unknown) => {
    note('exit', `process.exit(${String(code)})`);
    throw new ExitCalled(code);
}) as typeof process.exit;

// ---- the snapshots --------------------------------------------------------------------------------------

function envSnapshot(): string {
    return JSON.stringify(
        Object.keys(process.env)
            .sort()
            .map((k) => [k, process.env[k]]),
    );
}

function listenerSnapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const e of process.eventNames()) out[String(e)] = process.listenerCount(e);
    return out;
}

function resourceSnapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of process.getActiveResourcesInfo()) out[r] = (out[r] ?? 0) + 1;
    return out;
}

function diffCounts(before: Record<string, number>, after: Record<string, number>): string[] {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].filter((k) => (before[k] ?? 0) !== (after[k] ?? 0)).map((k) => `${k}: ${before[k] ?? 0} -> ${after[k] ?? 0}`);
}

interface Finding {
    module: string;
    kind: string;
    detail: string[];
}

async function run(): Promise<void> {
    const findings: Finding[] = [];
    let imported = 0;
    for (const rel of modules) {
        const env = envSnapshot();
        const listeners = listenerSnapshot();
        const resources = resourceSnapshot();
        counts.clear();
        details.clear();
        watching = true;
        let error: string | null = null;
        try {
            await import(pathToFileURL(path.join(REPO_ROOT, rel)).href);
        } catch (e) {
            error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        }
        // Let a promise job the import queued run before the comparison.
        await new Promise<void>((resolve) => queueMicrotask(resolve));
        watching = false;
        if (error === null) imported += 1;
        else findings.push({ module: rel, kind: 'threw', detail: [error] });
        for (const [kind, n] of counts) findings.push({ module: rel, kind, detail: [`${n} call(s)`, ...(details.get(kind) ?? [])] });
        if (envSnapshot() !== env) findings.push({ module: rel, kind: 'env', detail: ['process.env changed'] });
        const l = diffCounts(listeners, listenerSnapshot());
        if (l.length > 0) findings.push({ module: rel, kind: 'listener', detail: l });
        const r = diffCounts(resources, resourceSnapshot());
        if (r.length > 0) findings.push({ module: rel, kind: 'resource', detail: r });
    }
    writeOut(`${RESULT_PREFIX}${JSON.stringify({ imported, modules: modules.length, findings })}\n`);
}

void run().then(
    // Exit at once: a timer or socket a module left would keep the process alive, and the findings already name it.
    () => realExit(0),
    (e: unknown) => setupFailure(e instanceof Error ? (e.stack ?? e.message) : String(e)),
);
