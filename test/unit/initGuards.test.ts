// test/unit/initGuards.test.ts
// Phase 27 plan 27-18 (STRUCT-04; SPEC AC-23, AC-24; CONTEXT D-08, D-16): every explicit-init module refuses use
// before its init() with NotInitializedError and a second init() with AlreadyInitializedError, both named and
// coded (src/config/initErrors.ts). The modules are loaded fresh (vi.resetModules), so this file drives init()
// itself and is on test/rails/initSetup.ts's OPT_OUT list.
//
// The logger (D-15): the root is created at load with an output that is not connected and no exit listener;
// initLogger({ level }) sets the level and connects stdout. A railed child compares the seam's output with
// today's logger built the way src/infra/logger.ts built it at import before 27-18, line for line, including
// the lines only the exit flush prints.
//
// Phase 27 plan 27-19 (AC-23, AC-24, AC-30; D-08): the config init (initConfig) loads .env once; the
// loaded environment read before it throws NotInitializedError and loads nothing (the loader's once-only
// mark stays unset and process.env is unchanged); a second initConfig throws AlreadyInitializedError.

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnRailedChild } from '../rails/spawnRailedChild.ts';

const CHILD = path.join(import.meta.dirname, 'fixtures', 'initLoggerChild.ts');
const CHILD_TIMEOUT_MS = 60_000;

const tempDirs: string[] = [];

afterEach(() => {
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function tempDbPath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-init-guards-'));
    tempDirs.push(dir);
    return path.join(dir, 'guard.db');
}

function expectInitError(fn: () => unknown, name: string, code: string, moduleName: string): void {
    let caught: unknown = null;
    try {
        fn();
    } catch (e) {
        caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    const err = caught as Error & { code?: unknown };
    expect(err.name).toBe(name);
    expect(err.code).toBe(code);
    expect(err.message).toContain(moduleName);
}

async function freshLogger(): Promise<typeof import('../../src/infra/logger.ts')> {
    vi.resetModules();
    return import('../../src/infra/logger.ts');
}

/** stdout lines with the time field masked (each run has its own clock). */
function lines(stdout: string): string[] {
    return stdout
        .split(/\r?\n/)
        .filter((l) => l.trim() !== '')
        .map((l) => l.replace(/"time":"[^"]*"/, '"time":"T"').replace(/"stack":"(?:[^"\\]|\\.)*"/, '"stack":"S"'));
}

function lastJson(text: string): Record<string, number> {
    const all = text.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    return JSON.parse(all[all.length - 1]) as Record<string, number>;
}

async function freshDb(): Promise<typeof import('../../src/infra/db/index.ts')> {
    vi.resetModules();
    // The fresh registry's logger first, as every entry does: initDb logs the fresh test database's migration.
    const { initLogger } = await import('../../src/infra/logger.ts');
    initLogger({ level: process.env.LOG_LEVEL });
    return import('../../src/infra/db/index.ts');
}

const ENV_LOADED = Symbol.for('crypto-snipe-bot.envLoaded');

async function freshConfig(): Promise<typeof import('../../src/config/loadEnv.ts')> {
    vi.resetModules();
    return import('../../src/config/loadEnv.ts');
}

/** Runs `fn` with the loader's once-only mark cleared, then puts the mark back as it was. */
async function withEnvLoadMarkCleared(fn: (g: Record<symbol, unknown>) => Promise<void>): Promise<void> {
    const g = globalThis as Record<symbol, unknown>;
    const had = Object.prototype.hasOwnProperty.call(g, ENV_LOADED);
    const saved = g[ENV_LOADED];
    delete g[ENV_LOADED];
    try {
        await fn(g);
    } finally {
        if (had) g[ENV_LOADED] = saved;
        else delete g[ENV_LOADED];
    }
}

describe('config (D-08, AC-30)', () => {
    it('before initConfig the loaded environment throws NotInitializedError and nothing loads .env (AC-23)', async () => {
        await withEnvLoadMarkCleared(async (g) => {
            const before = JSON.stringify(Object.entries(process.env).sort());
            const config = await freshConfig();
            expect(config.isConfigInitialized()).toBe(false);
            expectInitError(() => config.loadedEnv(), 'NotInitializedError', 'NOT_INITIALIZED', 'config');
            // The loader never ran: its once-only mark is unset, and process.env is as it was.
            expect(Object.prototype.hasOwnProperty.call(g, ENV_LOADED)).toBe(false);
            expect(JSON.stringify(Object.entries(process.env).sort())).toBe(before);
            expect(config.isConfigInitialized()).toBe(false);
        });
    });

    it('initConfig runs the loader once and a second initConfig throws AlreadyInitializedError (AC-24)', async () => {
        await withEnvLoadMarkCleared(async (g) => {
            const config = await freshConfig();
            config.initConfig({ holdBack: ['LOG_LEVEL'] });
            expect(config.isConfigInitialized()).toBe(true);
            expect(g[ENV_LOADED]).toBe(true);
            expect(config.loadedEnv()).toBe(process.env);
            expectInitError(() => config.initConfig(), 'AlreadyInitializedError', 'ALREADY_INITIALIZED', 'config');
            expect(config.isConfigInitialized()).toBe(true);
        });
    });
});

describe('database (D-08, D-16)', () => {
    it('before initDb a statement, requireDb() and the path throw NotInitializedError, and no database file is opened or created (AC-23)', async () => {
        const file = tempDbPath();
        const dir = path.dirname(file);
        const db = await freshDb();
        expect(db.isDbInitialized()).toBe(false);
        expectInitError(() => db.getPauseState.get(), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expectInitError(() => db.insertChainStop.run('eth', 1), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expectInitError(() => db.getStaleTradesQuery.all(0), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expectInitError(() => db.requireDb(), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expectInitError(() => db.getDbFilePath(), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expectInitError(() => db.runInTransaction(() => 1), 'NotInitializedError', 'NOT_INITIALIZED', 'database');
        expect(fs.readdirSync(dir)).toEqual([]);
        expect(db.isDbInitialized()).toBe(false);
    });

    it('a second initDb throws AlreadyInitializedError and keeps the first connection (AC-24)', async () => {
        const file = tempDbPath();
        const db = await freshDb();
        db.initDb({ path: file, vitest: true });
        const first = db.requireDb();
        expectInitError(() => db.initDb({ path: tempDbPath(), vitest: true }), 'AlreadyInitializedError', 'ALREADY_INITIALIZED', 'database');
        expect(db.requireDb()).toBe(first);
        expect(db.getDbFilePath()).toBe(file);
        db.closeDb();
    });

    it('initDb under Vitest creates and migrates a fresh test database at the path, and the statements reach it', async () => {
        const { CURRENT_SCHEMA_VERSION } = await import('../../src/infra/db/dbSchema.ts');
        const file = tempDbPath();
        const db = await freshDb();
        db.initDb({ path: file, vitest: true });
        expect(db.isDbInitialized()).toBe(true);
        expect(fs.existsSync(file)).toBe(true);
        const conn = db.requireDb();
        expect(conn.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
        expect(conn.pragma('journal_mode', { simple: true })).toBe('wal');
        expect(conn.pragma('synchronous', { simple: true })).toBe(2);
        expect(conn.pragma('busy_timeout', { simple: true })).toBe(5000);

        // A sample per statement module: the stand-in answers as the statement prepared on the connection does.
        expect(db.getPauseState.get()).toEqual(conn.prepare('SELECT paused, paused_at, paused_by, reason FROM pause_state WHERE id = 1').get());
        db.insertChainStop.run('eth', 1234);
        expect(db.listChainStops.all()).toEqual([{ chain: 'eth', stopped_at: 1234 }]);
        const id = Number(
            db.insertTrade.run({
                token: '0x00000000000000000000000000000000000000aa',
                chain: 'eth',
                action: 'buy',
                txHash: '0x01',
                block: 1,
                timestamp: 100,
                amountIn: '1',
                amountOut: '2',
                gasCost: null,
                priceAtAction: null,
                status: 'pending',
                poolType: 'v2',
                feeTier: null,
                dexName: null,
            }).lastInsertRowid,
        );
        expect((db.getTradeById.get(id) as { token: string }).token).toBe('0x00000000000000000000000000000000000000aa');
        expect(db.isTokenSniped.get('0x00000000000000000000000000000000000000aa', 'eth')).toEqual({ 1: 1 });
        expect((db.getOpenPositionCount.get() as { count: number }).count).toBe(1);
        expect(db.getExitState.get(id)).toBeUndefined();
        expect(db.getLpBaseline.get(id)).toBeUndefined();
        expect(db.selectUnresolvedIntents.all()).toEqual([]);
        expect(db.selectUnresolvedExitAttempts()).toEqual([]);
        expect(db.positionsForRisk().positions).toHaveLength(1);
        expect(db.runInTransaction(() => 7)).toBe(7);

        // The rest of the statement surface forwards to the real statement.
        expect(db.getTradeById.source).toBe('SELECT * FROM trades WHERE id = ?');
        expect(db.getTradeById.reader).toBe(true);
        expect(db.getTradeById.database).toBe(conn);
        expect(db.getTradeById.columns().map((c) => c.name)).toContain('token');
        expect([...db.getOpenPositionCount.iterate()]).toEqual([{ count: 1 }]);
        db.closeDb();
    });
});

describe('logger (D-15)', () => {
    it('loading the module registers no process exit listener and writes nothing', async () => {
        const before = process.listenerCount('exit');
        const mod = await freshLogger();
        mod.logger.child({ module: 'probe' });
        expect(process.listenerCount('exit')).toBe(before);
        expect(mod.isLoggerInitialized()).toBe(false);
    });

    it('a log write before initLogger throws NotInitializedError naming the logger (AC-23)', async () => {
        const mod = await freshLogger();
        const child = mod.logger.child({ module: 'probe' });
        expectInitError(() => child.info('too early'), 'NotInitializedError', 'NOT_INITIALIZED', 'logger');
        expectInitError(() => mod.logger.error('too early'), 'NotInitializedError', 'NOT_INITIALIZED', 'logger');
        expect(mod.isLoggerInitialized()).toBe(false);
    });

    it('a second initLogger throws AlreadyInitializedError naming the logger (AC-24)', async () => {
        const mod = await freshLogger();
        mod.initLogger({ level: 'silent' });
        expect(mod.isLoggerInitialized()).toBe(true);
        expectInitError(() => mod.initLogger({ level: 'silent' }), 'AlreadyInitializedError', 'ALREADY_INITIALIZED', 'logger');
    });

    it('an unknown level refuses as today (pino) and leaves the logger uninitialized', async () => {
        const mod = await freshLogger();
        expect(() => mod.initLogger({ level: 'loud' })).toThrow('unknown level loud');
        expect(mod.isLoggerInitialized()).toBe(false);
    });

    it.each([['info'], ['debug'], ['warn']])(
        'LOG_LEVEL=%s: after initLogger, a child made at load writes the same lines as today, the exit flush included',
        (level) => {
            const run = (mode: string) =>
                spawnRailedChild(process.execPath, [CHILD, mode], { withVitestEnv: false, envOverrides: { LOG_LEVEL: level }, timeoutMs: CHILD_TIMEOUT_MS });
            const seam = run('seam');
            const reference = run('reference');
            expect(seam.status, seam.stderr.slice(-2000)).toBe(0);
            expect(reference.status, reference.stderr.slice(-2000)).toBe(0);
            const got = lines(seam.stdout);
            expect(got).toEqual(lines(reference.stdout));
            // Every bulk line and the last one reached stdout although the process exited right after writing.
            expect(got.filter((l) => l.includes('"msg":"bulk line"'))).toHaveLength(level === 'warn' ? 0 : 2000);
            expect(got[got.length - 1]).toContain('"msg":"last line before exit"');
            // The exit listener: none at load, then the same one today's logger registered when it was created.
            const s = lastJson(seam.stderr);
            const r = lastJson(reference.stderr);
            expect(s.atLoad).toBe(s.before);
            expect(s.afterInit - s.before).toBe(r.atLoad - r.before);
        },
        3 * CHILD_TIMEOUT_MS,
    );
});
