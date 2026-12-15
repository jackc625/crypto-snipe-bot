// test/realpath/harnessDbWriteLock.test.ts
// Phase 24 plan 24-31 Task 1: self-test of test/realpath/harness/dbWriteLock.ts (holdDbWriteLock).
//
//   - write-refused-while-held: on a scenario running on a temp database file, the lock held by the second
//     connection leaves the bot's connection reading, and a write on it throws SQLITE_BUSY after its busy timeout
//     (src/utils/db.ts busy_timeout 5000, real time); once released, the same write succeeds.
//   - refuses-a-non-temp-file: a path outside the OS temp folder is refused before anything is opened.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { holdDbWriteLock, isSqliteBusy } from './harness/dbWriteLock.ts';
import { createScenario, createTempDbFile } from './harness/world.ts';

describe('harness dbWriteLock: a real write lock on a scenario temp database', () => {
    it('write-refused-while-held: the bot connection reads, its writes throw SQLITE_BUSY until release, then succeed', { timeout: 60_000 }, async () => {
        const file = createTempDbFile();
        const sc = await createScenario({ chain: 'bsc', dexType: 'v3', db: { file } });
        const write = (): unknown => sc.graph.db.prepare('UPDATE trades SET status = status WHERE id < 0').run();
        expect(() => write()).not.toThrow();

        const lock = holdDbWriteLock(file);
        expect(lock.held).toBe(true);
        expect(sc.graph.db.prepare('SELECT count(*) AS n FROM trades').get()).toEqual({ n: 0 });
        let caught: unknown;
        try {
            write();
        } catch (err) {
            caught = err;
        }
        expect(isSqliteBusy(caught)).toBe(true);
        expect((caught as { code?: string }).code).toBe('SQLITE_BUSY');

        lock.release();
        expect(lock.held).toBe(false);
        lock.release();
        expect(() => write()).not.toThrow();
    });

    it('refuses-a-non-temp-file: a database path outside the OS temp folder is refused before it is opened', () => {
        expect(() => holdDbWriteLock(path.resolve('data', 'never-opened.db'))).toThrow(/refused database file/);
    });
});
