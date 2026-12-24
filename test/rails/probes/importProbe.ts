// test/rails/probes/importProbe.ts
//
// Phase 26 plan 26-11 (R6; AC-31, AC-32, AC-34): one railed child per entry of the real-Node import
// smoke (scripts/import-smoke.ts). It imports one entry point the way Node imports it in production,
// with no runner in front, and reports what that import did.
//
// Usage (only through scripts/import-smoke.ts, which starts it with spawnRailedChild, the inert test
// env, a temp working folder and a temp DB_PATH):
//   node test/rails/probes/importProbe.ts <entry>
//     <entry>  a repo-relative path from computeSmokeEntries(); anything else is refused.
//
// Before the import it wraps net.Server.prototype.listen and net.Socket.prototype.connect (around the
// rails' own wrapper, which still decides) and better-sqlite3's native Database class, and counts every
// call; an in-memory open made by the probe itself must be recorded first, or the probe reports an error.
// It never calls process.exit: the result line is written from 'beforeExit', which Node emits only
// when nothing is left to run. So an entry that leaves a timer, listener or socket open never prints
// it and is stopped by the parent's time limit, and an entry that ends the process itself prints
// nothing either. Both fail the entry.
//
// The result is one stdout line: RESULT_PREFIX + JSON { entry, rails, imported, error, listen,
// connect, databases }. `rails` is the mode of the SAFE-02 rails found in this process (null when
// they are missing); `databases` lists every file a better-sqlite3 Database was opened on.
//
// recover-sell-ladys.ts is one of the entries. Importing it runs nothing: its sell runs only from
// runCli() under `if (import.meta.main)`, and import.meta.main is true only for the module Node
// started, which is this probe.

import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as net from 'node:net';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

export const RESULT_PREFIX = 'IMPORT_PROBE ';

export interface ProbeResult {
    entry: string;
    rails: string | null;
    imported: boolean;
    error: string | null;
    listen: number;
    connect: number;
    databases: string[];
}

/** The repository root: three folders up from this file, checked by its package.json name. */
function probeRepoRoot(): string {
    const root = path.resolve(import.meta.dirname, '..', '..', '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { name?: unknown };
    if (pkg.name !== 'crypto-snipe-bot') throw new Error(`importProbe: ${root} is not the crypto-snipe-bot repository`);
    return root;
}

const NPM_NODE_TARGET_RE = /(?:^|[\s;&|()])node\s+([^\s;&|()]+\.ts)(?=$|[\s;&|()])/g;

/**
 * The smoke's entries, repo-relative with forward slashes and sorted: src/main.ts, src/bot.ts, every
 * `node <file>.ts` target of a package.json script, and every top-level scripts/*.ts. A target that is
 * not a file throws, so a renamed script cannot drop out of the list unnoticed.
 */
export function computeSmokeEntries(root: string): string[] {
    const entries = new Set<string>(['src/app/main.ts', 'src/app/orchestrator.ts']);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
        for (const m of command.matchAll(NPM_NODE_TARGET_RE)) {
            const target = m[1];
            if (target === undefined) throw new Error(`importProbe: npm script ${name} has a node target with no path`);
            const rel = path.posix.normalize(target.replace(/\\/g, '/'));
            if (!fs.statSync(path.join(root, rel), { throwIfNoEntry: false })?.isFile()) {
                throw new Error(`importProbe: npm script ${name} names ${rel}, which is not a file`);
            }
            entries.add(rel);
        }
    }
    for (const d of fs.readdirSync(path.join(root, 'scripts'), { withFileTypes: true })) {
        if (d.isFile() && d.name.endsWith('.ts')) entries.add(`scripts/${d.name}`);
    }
    return [...entries].sort();
}

function message(e: unknown): string {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

function runProbe(): void {
    const entry = process.argv[2] ?? '';
    // The rails keep their state on globalThis and mark each function they wrap (test/rails/core.cjs).
    const railsState: unknown = Reflect.get(globalThis, Symbol.for('crypto-snipe-bot.rails'));
    const railsMode: unknown = typeof railsState === 'object' && railsState !== null ? Reflect.get(railsState, 'mode') : undefined;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- reads the rails' marker property on the function object; never called
    const railsWrapped = Reflect.get(net.Socket.prototype.connect, Symbol.for('crypto-snipe-bot.rails.wrapper')) === true;
    const result: ProbeResult = {
        entry,
        rails: railsWrapped && typeof railsMode === 'string' ? railsMode : null,
        imported: false,
        error: null,
        listen: 0,
        connect: 0,
        databases: [],
    };
    let printed = false;
    process.on('beforeExit', () => {
        if (printed) return;
        printed = true;
        process.stdout.write(`${RESULT_PREFIX}${JSON.stringify(result)}\n`);
    });

    let root: string;
    let allowed: string[];
    try {
        root = probeRepoRoot();
        allowed = computeSmokeEntries(root);
    } catch (e) {
        result.error = message(e);
        process.exitCode = 3;
        return;
    }
    if (!allowed.includes(entry)) {
        result.error = `refused ${JSON.stringify(entry)}: not one of the ${allowed.length} smoke entries`;
        process.exitCode = 3;
        return;
    }

    // eslint-disable-next-line @typescript-eslint/unbound-method -- called back through Reflect.apply with the server as this
    const origListen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
        result.listen++;
        return Reflect.apply(origListen, this, args) as net.Server;
    } as typeof net.Server.prototype.listen;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called back through Reflect.apply with the socket as this
    const origConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
        result.connect++;
        return Reflect.apply(origConnect, this, args) as net.Socket;
    };

    // Every better-sqlite3 open, whatever the import form, ends in `new addon.Database(filename, ...)`
    // in its lib/database.js, which reads addon.Database at each open. The rails load that native
    // addon at start and wrap its Database class in place (test/rails/core.cjs); this wraps the rails'
    // wrapper the same way and records the filename. (Replacing better-sqlite3's module.exports would
    // record nothing: Node gives an ES module importer the exports captured when the package was first
    // required, and the rails require it first.)
    // The addon is found as the rails find it, by its shape: a loaded .node module whose Database class
    // has exec, prepare and backup (better-sqlite3 13 loads prebuilds/<platform>-<arch>.node).
    const req = createRequire(path.join(root, 'package.json'));
    const addonKeys = Object.keys(req.cache).filter((k) => {
        if (!k.toLowerCase().endsWith('.node')) return false;
        const e: unknown = req.cache[k]?.exports;
        const cls: unknown = typeof e === 'object' && e !== null ? Reflect.get(e, 'Database') : undefined;
        const proto: unknown = typeof cls === 'function' ? Reflect.get(cls, 'prototype') : undefined;
        return typeof proto === 'object' && proto !== null && ['exec', 'prepare', 'backup'].every((m) => typeof Reflect.get(proto, m) === 'function');
    });
    for (const k of addonKeys) {
        const addon: unknown = req.cache[k]?.exports;
        const inner: unknown = typeof addon === 'object' && addon !== null ? Reflect.get(addon, 'Database') : undefined;
        if (typeof addon !== 'object' || addon === null || typeof inner !== 'function') continue;
        const recording = function (this: unknown, ...args: unknown[]): unknown {
            if (!mayBeMissing(new.target)) return Reflect.apply(inner, this, args);
            result.databases.push(String(args[0]));
            return Reflect.construct(inner, args, new.target);
        };
        Reflect.set(recording, 'prototype', Reflect.get(inner, 'prototype'));
        Reflect.set(addon, 'Database', recording);
    }
    // Fail closed: one in-memory open through better-sqlite3 itself must be recorded, or the record
    // below could not show a database the entry opened.
    try {
        const SqliteDatabase: unknown = req('better-sqlite3');
        if (typeof SqliteDatabase !== 'function') throw new Error('better-sqlite3 exports no constructor');
        const check: unknown = Reflect.construct(SqliteDatabase, [':memory:']);
        const close: unknown = typeof check === 'object' && check !== null ? Reflect.get(check, 'close') : undefined;
        if (typeof close === 'function') Reflect.apply(close, check, []);
    } catch (e) {
        result.error = `the database recorder could not be checked: ${message(e)}`;
        process.exitCode = 1;
        return;
    }
    if (result.databases.length !== 1 || result.databases[0] !== ':memory:') {
        result.error = `the database recorder did not see its own check open (addon copies wrapped: ${addonKeys.length})`;
        process.exitCode = 1;
        return;
    }
    result.databases.length = 0;

    const target = pathToFileURL(path.join(root, entry)).href;
    void import(target).then(
        () => {
            result.imported = true;
        },
        (e: unknown) => {
            result.error = message(e);
            process.exitCode = 1;
        },
    );
}

if (import.meta.main) runProbe();
