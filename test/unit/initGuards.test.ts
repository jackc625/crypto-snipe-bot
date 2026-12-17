// test/unit/initGuards.test.ts
// Phase 27 plan 27-18 (STRUCT-04; SPEC AC-23, AC-24; CONTEXT D-08, D-16): every explicit-init module refuses use
// before its init() with NotInitializedError and a second init() with AlreadyInitializedError, both named and
// coded (src/infra/initErrors.ts). The modules are loaded fresh (vi.resetModules), so this file drives init()
// itself and is on test/rails/initSetup.ts's OPT_OUT list.

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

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

async function freshDb(): Promise<typeof import('../../src/infra/db/index.ts')> {
    vi.resetModules();
    return import('../../src/infra/db/index.ts');
}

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
