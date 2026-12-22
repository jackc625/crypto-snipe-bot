// test/realpath/triage/AUD-DB-026.test.ts
// Phase 24 plan 24-14 Task 4 (OD-74, D-54, D-51): AUD-DB-026, `npm run preflight` writes the live
// database. src/preflight.ts imports src/utils/db.ts, which at import opens the database read-write,
// sets the WAL pragmas and runs migrateSchema: its last line rewrites user_version every time (one
// committed page in the -wal file, seen on the live database at the Phase 23 UAT, D-54), and on an
// older database it applies the one-way migrations with no fresh backup.
//
// Setup: one railed child per case (spawnRailedChild, VITEST unset so the production branch runs,
// its own case ledger checked: rails started, only loopback connections, nothing denied) runs
// fixtures/preflightDbChild.ts, which loads the preflight module the way scripts/preflight.ts does
// and runs only its database step (preflightDryRun on an empty chain registry, with the database
// path the CLI passes), from a throwaway working folder, with DB_PATH a temp database in WAL mode
// that this test holds open across the child (so the child is never the last connection and no
// checkpoint hides a write). The write is measured where it lands, as AUD-DB-006.test.ts does:
//   committedWrite        PRAGMA data_version on the held connection changed across the child;
//   databaseBytesChanged  SHA-256 over the main file's bytes then the -wal file's bytes changed;
//   walFrames             the log field of PRAGMA wal_checkpoint(PASSIVE), read last.
//
// Claims:
//   preflight-writes-live-db  an up-to-date database (the real migrations): correct { false,
//                             false, 0 }; observed { true, true, 1 } (the version rewrite).
//   preflight-would-migrate   an older database (the frozen version 4 schema): correct: its
//                             user_version is still 4 and preflight printed a "schema upgrade
//                             pending" note; observed: migrated to the current version, no note.
//
// Fixed by Phase 24 plan 24-14 (OD-74, D-54, D-51): src/preflight.ts no longer imports
// src/utils/db.ts; the CLI passes { dbPath } and the database is read only through a probe copy
// beside it (src/utils/dbPath.ts readPreflightDbFacts); a pending upgrade is a NOTE naming
// npm run db:upgrade.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { CURRENT_SCHEMA_VERSION } from '../../../src/infra/db/dbSchema.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { applyV4Schema } from '../migrations/fixtures/v4Schema.ts';
import { describeRun, expectRailedLoopbackOnly, mainPlusWalHash, newCaseId, seedDatabase, tempFolder } from './fixtures/childCase.ts';
import { must } from '../../helpers/must.ts';

// One railed node child per case that loads the preflight graph (headroom for a loaded
// machine; measured times in the SUMMARY).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'preflightDbChild.ts');

interface WriteSeen {
    committedWrite: boolean;
    databaseBytesChanged: boolean;
    walFrames: number;
}

interface StepResult {
    check: string;
    passed: boolean;
    reason: string | null;
    note: string | null;
}

/** A frozen version 4 database in WAL mode, checkpointed, closed, companions removed. */
function seedV4Database(dir: string): string {
    const file = path.join(dir, 'bot.db');
    const setup = new Database(file);
    try {
        setup.pragma('journal_mode = WAL');
        applyV4Schema(setup);
        setup.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        setup.close();
    }
    for (const suffix of ['-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
    return file;
}

function measureChild(kind: 'current' | 'v4'): { seen: WriteSeen; run: CliResult; results: StepResult[]; userVersionAfter: number; loaded: string[] } {
    const dbDir = tempFolder(`db026-${kind}-db`);
    const cwd = tempFolder(`db026-${kind}-cwd`);
    const file = kind === 'current' ? seedDatabase(dbDir) : seedV4Database(dbDir);

    const db = new Database(file);
    try {
        expect(db.pragma('user_version', { simple: true }), 'the seeded version').toBe(kind === 'current' ? CURRENT_SCHEMA_VERSION : 4);
        const versionBefore = db.pragma('data_version', { simple: true }) as number;
        const hashBefore = mainPlusWalHash(file);

        const ledgerRunId = newCaseId(`db026-${kind}`);
        const run = spawnRailedChild(process.execPath, [FIXTURE], {
            cwd,
            withVitestEnv: false,
            envOverrides: { DB_PATH: file },
            ledgerRunId,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        onTestFailed(() => {
            console.error(`[AUD-DB-026 ${kind}] ${describeRun(run)}`);
        });
        // The path check (AC-09): the child ran the database step to its end on this file, railed.
        expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
        expect(run.status, 'the child exited 0').toBe(0);
        const done = run.stdout.split(/\r?\n/).find((l) => l.startsWith('DB_STEP_DONE '));
        expect(done, 'the child printed DB_STEP_DONE').toBeDefined();
        const loadedLine = run.stdout.split(/\r?\n/).find((l) => l.startsWith('LOADED '));
        expect(loadedLine, 'the child printed its loaded modules').toBeDefined();
        expectRailedLoopbackOnly(ledgerRunId);

        const versionAfter = db.pragma('data_version', { simple: true }) as number;
        const hashAfter = mainPlusWalHash(file);
        const checkpoint = db.pragma('wal_checkpoint(PASSIVE)') as Array<{ log: number }>;
        return {
            seen: {
                committedWrite: versionAfter !== versionBefore,
                databaseBytesChanged: hashAfter !== hashBefore,
                walFrames: must(checkpoint[0], 'checkpoint[0]').log,
            },
            run,
            results: JSON.parse(must(done, 'done').slice('DB_STEP_DONE '.length)) as StepResult[],
            userVersionAfter: db.pragma('user_version', { simple: true }) as number,
            loaded: JSON.parse(must(loadedLine, 'loadedLine').slice('LOADED '.length)) as string[],
        };
    } finally {
        db.close();
    }
}

const pendingNoteIn = (r: CliResult, results: StepResult[]): boolean =>
    results.some((x) => typeof x.note === 'string' && x.note.includes('schema upgrade pending')) || r.stdout.includes('schema upgrade pending');

describe('AUD-DB-026: npm run preflight writes the live database', () => {
    it('preflight-writes-live-db: the preflight database step on an up-to-date WAL database commits nothing', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const { seen, results, loaded } = measureChild('current');
        // closes-finding: AUD-DB-026
        fixedBug(ctx, 'AUD-DB-026', {
            claim: 'preflight-writes-live-db',
            correct: { committedWrite: false, databaseBytesChanged: false, walFrames: 0 },
            actual: seen,
        });
        // The database module is never loaded on this path, and the step passed with nothing pending.
        expect(loaded.filter((f) => f === 'src/infra/db/index.ts')).toEqual([]);
        expect(loaded).toContain('src/ops/preflight/index.ts');
        expect(results.find((r) => r.check === 'db-schema')).toEqual({ check: 'db-schema', passed: true, reason: null, note: null });
    });

    it('preflight-would-migrate: on an older database preflight reports the pending upgrade and changes nothing', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const { run, results, userVersionAfter, seen, loaded } = measureChild('v4');
        // closes-finding: AUD-DB-026
        fixedBug(ctx, 'AUD-DB-026', {
            claim: 'preflight-would-migrate',
            correct: { userVersionAfter: 4, pendingNote: true },
            actual: { userVersionAfter, pendingNote: pendingNoteIn(run, results) },
        });
        // The note names the versions and the deliberate upgrade; it is not a failure, and nothing was written.
        const step = results.find((r) => r.check === 'db-schema');
        expect(step?.passed).toBe(true);
        expect(step?.note).toBe(
            `schema upgrade pending: 4 → ${CURRENT_SCHEMA_VERSION}; run npm run db:upgrade (it takes a fresh backup first) before starting the bot`,
        );
        expect(seen).toEqual({ committedWrite: false, databaseBytesChanged: false, walFrames: 0 });
        expect(loaded.filter((f) => f === 'src/infra/db/index.ts')).toEqual([]);
    });
});
