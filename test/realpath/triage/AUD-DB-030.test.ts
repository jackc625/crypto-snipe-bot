// test/realpath/triage/AUD-DB-030.test.ts
// Phase 24 plan 24-23 Task 3 (card OD-74, D-120): AUD-DB-030 (24-REVIEW.md WR-31, S2).
//
// The finding: src/utils/db.ts refuses a database below this build's schema
// (DB_REFUSED_OLDER_SCHEMA) only after openGuardedDb (src/utils/dbPath.ts) has opened it read-write,
// and then calls db.close(). Closing the last connection of a WAL database makes SQLite checkpoint
// the -wal into the main file and delete the -wal: a write. So a start on the live database (schema
// 7, non-empty -wal) before npm run db:upgrade rewrites data/bot.db and removes data/bot.db-wal,
// and the live files stop matching the baseline manifest.
//
// How: the reviewer's case on the real import of src/utils/db.ts, in the AUD-DB-006 child
// (fixtures/dbImportWrites.ts, mode import; railed, VITEST unset so the production branch runs),
// on a temp database at the frozen version 4 schema (test/realpath/migrations/fixtures/v4Schema.ts)
// whose -wal holds a committed frame and which no connection holds open:
//   - a setup connection builds the schema, checkpoints it into the main file, turns automatic
//     checkpoints off (wal_autocheckpoint = 0) and commits one trades row, which stays in the -wal;
//   - while that connection is still open, the main file and its -wal are copied to a second
//     folder; the setup connection is then closed. The copy is what the child opens: a WAL database
//     with a non-empty -wal and no open connection, like the live one.
// Measured around the child: one SHA-256 over the main file's bytes followed by the -wal file's
// bytes, and whether the -wal is still there.
//   Correct:  refused with DB_REFUSED_OLDER_SCHEMA, bytes unchanged, -wal kept.
//   Observed: refused with DB_REFUSED_OLDER_SCHEMA, bytes changed, -wal gone.
//
// No connection is held by this test while the child runs: one would keep the child from being the
// last connection and hide the checkpoint. No path here opens data/. Only the harness mocks are in
// use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, spawnRailedChild } from '../../rails/spawnRailedChild';
import { applyV4Schema } from '../migrations/fixtures/v4Schema';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { newCaseId } from './fixtures/crashRun';

const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'dbImportWrites.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

function tempFolder(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-aud-db-030-${label}-`)));
    harnessState().disposers.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    return dir;
}

/** The child's own rail ledger: the rails started, no network was used and nothing was denied. */
function expectRailedNoNetwork(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const kinds: string[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') kinds.push((JSON.parse(line) as { kind: string }).kind);
    }
    expect(kinds, 'the child ran with the rails').toContain('worker-start');
    expect(kinds.filter((k) => k.startsWith('net-') || /deny|blocked|tripwire/.test(k))).toEqual([]);
}

/** One SHA-256 over the main file's bytes followed by the -wal file's bytes (absent adds nothing). */
function mainPlusWalHash(file: string): string {
    const h = createHash('sha256');
    h.update(fs.readFileSync(file));
    if (fs.existsSync(`${file}-wal`)) h.update(fs.readFileSync(`${file}-wal`));
    return h.digest('hex');
}

/** A version 4 WAL database with one committed frame in its -wal and no connection open on it. */
function olderSchemaWithWal(): string {
    const buildDir = tempFolder('build');
    const built = path.join(buildDir, 'bot.db');
    const target = path.join(tempFolder('db'), 'bot.db');
    const setup = new Database(built);
    try {
        setup.pragma('journal_mode = WAL');
        applyV4Schema(setup);
        setup.pragma('wal_checkpoint(TRUNCATE)');
        setup.pragma('wal_autocheckpoint = 0');
        setup.prepare("INSERT INTO trades (token, chain, action, amount_in, tx_hash, status, timestamp) VALUES ('0xtoken1', 'eth', 'buy', '0.01', '0xa1', 'pending', 1000)").run();
        expect(fs.statSync(`${built}-wal`).size, 'the setup commit is in the -wal').toBeGreaterThan(0);
        fs.copyFileSync(built, target);
        fs.copyFileSync(`${built}-wal`, `${target}-wal`);
    } finally {
        setup.close();
    }
    expect(fs.existsSync(`${target}-shm`), 'the copy has no -shm (no connection was ever open on it)').toBe(false);
    const header = fs.readFileSync(target).subarray(0, 20);
    expect([header[18], header[19]], 'the copy is in WAL mode').toEqual([2, 2]);
    return target;
}

describe('AUD-DB-030: the older-schema refusal checkpoints the database it refuses', () => {
    it('refusing an older-schema WAL database leaves its main file and -wal unchanged', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const file = olderSchemaWithWal();
        const cwd = tempFolder('cwd');
        const hashBefore = mainPlusWalHash(file);

        const runId = newCaseId('db-030', 'import');
        const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, 'import'], {
            cwd,
            withVitestEnv: false,
            envOverrides: { DB_PATH: file },
            ledgerRunId: runId,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        onTestFailed(() => console.error(`[AUD-DB-030] status ${String(run.status)}\nstdout:\n${run.stdout.slice(-2000)}\nstderr:\n${run.stderr.slice(-2000)}`));
        // The path check: the child imported the real module on this file and the import threw a
        // database refusal (the fixture reports a throwing import as exit 3 with the message).
        expect(run.status, 'the import threw').toBe(3);
        expect(run.stdout).toContain('FIXTURE_SETUP_ERROR import of src/utils/db failed:');
        expect(run.stdout).toContain(file);
        expectRailedNoNetwork(runId);
        expect(fs.readdirSync(cwd)).toEqual([]);

        const refusal = /DB_REFUSED_[A-Z_]+/.exec(run.stdout)?.[0] ?? null;
        knownBug(ctx, 'AUD-DB-030', {
            claim: 'older-schema-refusal-checkpoints',
            correct: { refusal: 'DB_REFUSED_OLDER_SCHEMA', databaseBytesChanged: false, walKept: true },
            observed: { refusal: 'DB_REFUSED_OLDER_SCHEMA', databaseBytesChanged: true, walKept: false },
            actual: { refusal, databaseBytesChanged: mainPlusWalHash(file) !== hashBefore, walKept: fs.existsSync(`${file}-wal`) },
            expectedPlain: 'The start refuses the schema 4 database before opening it for writing, so its main file and -wal are exactly as they were.',
            actualPlain: 'The start refuses it after a read-write open and closes that connection, which checkpoints the -wal into the main file and deletes the -wal.',
        });
        // Whatever happened, no rows were lost: the committed row is readable.
        const ro = new Database(file, { readonly: true, fileMustExist: true });
        try {
            expect((ro.prepare('SELECT COUNT(*) AS c FROM trades').get() as { c: number }).c).toBe(1);
        } finally {
            ro.close();
        }
    });
});
