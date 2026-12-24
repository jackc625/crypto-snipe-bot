// test/integration/dbUpgrade.test.ts
// Phase 24 plan 24-14 Task 6 (OD-74, D-54; AUD-DB-006, AUD-DB-026): `npm run db:upgrade`, the one
// deliberate, backed-up way to upgrade the bot's database. Proven on temp copies only (AC-74): every
// case builds a throwaway repo-like folder under the OS temp folder (fixtures/tempRepo.ts: a
// hand-written git repository and the files the backup always copies) with its own data/bot.db,
// and a throwaway backup root beside it. The live data/ is never named.
//
// The script runs in a railed child (fixtures/dbUpgradeChild.ts through spawnRailedChild: VITEST
// unset, the sentinel env, DB_PATH the temp data/bot.db, the temp folder as its working folder),
// which also prints the repo modules it loaded. The script takes the machine-wide process lock for
// the configured wallet (the rails' sentinel wallet in every railed child), so every case runs
// inside withSentinelWalletMutex (24-13: one child at a time holds the sentinel wallet's lock) and
// removes the sentinel wallet's lock file afterwards (the lock is released when the child exits).
// The write-transaction case holds its transaction in a process of its own (fixtures/dbWriteHolder.ts):
// on Linux a lock held on this process's connection would be dropped by this process's own hash reads.
//
// Written RED first (the script did not exist), committed with the script.

import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, killProcessTree, spawnRailedChild, spawnRailedChildAsync, type CliResult } from '../rails/spawnRailedChild.ts';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../src/infra/db/dbSchema.ts';
import { probeExistingDb } from '../../src/infra/db/dbPath.ts';
import { defaultLockDir } from '../../src/infra/processLock.ts';
import { sentinelWalletAddress, withSentinelWalletMutex } from '../realpath/harness/sentinelWalletMutex.ts';
import { applyV4Schema } from '../realpath/migrations/fixtures/v4Schema.ts';
import { CHAIN1_JOURNAL_REL, makeTempRepo } from './fixtures/tempRepo.ts';
import { must } from '../helpers/must.ts';

// Each case runs the script (one node child) and, when it backs up, backup-state.ts twice more
// (build and verify, each a node child running git and tar); measured times are in the SUMMARY.
const CASE_TIMEOUT_MS = 240_000;
const CHILD_TIMEOUT_MS = 200_000;
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');
const BOOT_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbGuardChild.ts');
const LOCK_HOLDER = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'lockHolder.ts');
const WRITE_HOLDER = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbWriteHolder.ts');

const tempDirs: string[] = [];
const holders: Array<{ pid: number; exited: Promise<unknown>; alive: () => boolean }> = [];

afterEach(async () => {
    for (const h of holders.splice(0)) {
        if (h.alive()) {
            killProcessTree(h.pid);
            await h.exited;
        }
    }
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

interface Case {
    repo: string;
    dbFile: string;
    backupRoot: string;
}

/** A temp repo with a data/bot.db built by `build` (WAL, checkpointed, no companions) and a backup root. */
function newCase(build: (db: Database.Database) => void): Case {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'csb-dbupgrade-')));
    tempDirs.push(root);
    const repo = path.join(root, 'repo');
    const backupRoot = path.join(root, 'backups');
    fs.mkdirSync(repo);
    fs.mkdirSync(backupRoot);
    makeTempRepo(repo);
    const dbFile = path.join(repo, 'data', 'bot.db');
    const db = new Database(dbFile);
    try {
        db.pragma('journal_mode = WAL');
        build(db);
        db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        db.close();
    }
    for (const s of ['-wal', '-shm']) fs.rmSync(`${dbFile}${s}`, { force: true });
    return { repo, dbFile, backupRoot };
}

const current = (db: Database.Database): void => {
    migrateSchema(db);
};

function mainPlusWal(p: string): string {
    const h = createHash('sha256');
    h.update(fs.readFileSync(p));
    if (fs.existsSync(`${p}-wal`)) h.update(fs.readFileSync(`${p}-wal`));
    return h.digest('hex');
}

function removeSentinelLockFile(): void {
    for (const f of [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`]) fs.rmSync(path.join(defaultLockDir(), f), { force: true });
}

interface UpgradeRun {
    r: CliResult;
    out: string;
    loaded: string[];
}

function upgrade(c: Case, args: string[]): UpgradeRun {
    // Plan 24-31 (D-636): db-upgrade.ts reads the older build's per-user lock folder under its home, so
    // the child gets a temp home (removed after the case), never the operator's real profile.
    const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'csb-dbupgrade-home-')));
    tempDirs.push(home);
    const r = spawnRailedChild(process.execPath, [UPGRADE_CHILD, ...args], {
        cwd: c.repo,
        withVitestEnv: false,
        envOverrides: { DB_PATH: c.dbFile },
        homeOverride: home,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    const out = `${r.stdout}\n${r.stderr}`;
    const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('LOADED '));
    expect(line, `the child printed its loaded modules:\n${out}`).toBeDefined();
    expect(out).not.toContain('FIXTURE_SETUP_ERROR');
    return { r, out, loaded: JSON.parse(must(line, 'the LOADED line').slice('LOADED '.length)) as string[] };
}

/** The bot's own database load (the boot child of dbGuards.test.ts) on the case's file, from its folder. */
function bootOpen(c: Case): string {
    const r = spawnRailedChild(process.execPath, [BOOT_CHILD, 'boot', c.dbFile], {
        cwd: c.repo,
        withVitestEnv: false,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    return `${r.stdout}\n${r.stderr}`;
}

const backupFolders = (c: Case): string[] => fs.readdirSync(c.backupRoot).filter((n) => /^\d{4}-\d{2}-\d{2}(-\d+)?$/.test(n));
const withLock = <T>(fn: () => Promise<T>): Promise<T> =>
    withSentinelWalletMutex(async () => {
        try {
            return await fn();
        } finally {
            removeSentinelLockFile();
        }
    });

describe('npm run db:upgrade (D-54): backup first, never while a bot runs, proven on temp copies only', () => {
    it('refuses without --backup-root and changes nothing', { timeout: CASE_TIMEOUT_MS }, async () => {
        await withLock(async () => {
            const c = newCase((db) => {
                applyV4Schema(db);
            });
            const before = mainPlusWal(c.dbFile);
            const u = upgrade(c, []);
            expect(u.r.status, u.out).toBe(1);
            expect(u.out).toContain('DB_UPGRADE_NO_BACKUP_ROOT');
            expect(mainPlusWal(c.dbFile)).toBe(before);
            expect(backupFolders(c)).toEqual([]);
        });
    });

    it('refuses with DB_UPGRADE_BOT_RUNNING while a bot holds the process lock: database untouched, no backup', { timeout: CASE_TIMEOUT_MS }, async () => {
        await withLock(async () => {
            const c = newCase((db) => {
                applyV4Schema(db);
            });
            const before = mainPlusWal(c.dbFile);
            const child = spawnRailedChildAsync(process.execPath, [LOCK_HOLDER, 'default', sentinelWalletAddress()], {
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            let lines = '';
            let code: number | null | undefined;
            const exited = new Promise((resolve) =>
                child.once('close', (x) => {
                    code = x;
                    resolve(x);
                }),
            );
            holders.push({ pid: child.pid as number, exited, alive: () => code === undefined });
            child.stdout?.on('data', (d: Buffer) => (lines += d.toString('utf8')));
            const deadline = Date.now() + 60_000;
            while (!lines.includes('ACQUIRED')) {
                if (code !== undefined || Date.now() > deadline) throw new Error(`the lock holder did not acquire: ${lines}`);
                await new Promise((r) => setTimeout(r, 20));
            }
            const u = upgrade(c, ['--backup-root', c.backupRoot]);
            expect(u.r.status, u.out).toBe(1);
            expect(u.out).toContain('DB_UPGRADE_BOT_RUNNING');
            expect(mainPlusWal(c.dbFile)).toBe(before);
            expect(probeExistingDb(c.dbFile).userVersion).toBe(4);
            expect(fs.readdirSync(c.backupRoot), 'no backup was taken').toEqual([]);
            // Release the holder before the lock file is removed (an open lock file cannot be removed on Windows).
            killProcessTree(child.pid as number);
            await exited;
        });
    });

    it(
        'refuses with DB_UPGRADE_BOT_RUNNING while another connection holds a write transaction: database untouched, no backup',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            await withLock(async () => {
                const c = newCase((db) => {
                    applyV4Schema(db);
                });
                // The writer is a process of its own (fixtures/dbWriteHolder.ts; its header says why): this
                // process holds no SQLite connection, so the hash reads below cannot drop the writer's locks.
                const child = spawnRailedChildAsync(process.execPath, [WRITE_HOLDER, c.dbFile], {
                    timeoutMs: CHILD_TIMEOUT_MS,
                });
                let lines = '';
                let code: number | null | undefined;
                const exited = new Promise((resolve) =>
                    child.once('close', (x) => {
                        code = x;
                        resolve(x);
                    }),
                );
                holders.push({ pid: child.pid as number, exited, alive: () => code === undefined });
                child.stdout?.on('data', (d: Buffer) => (lines += d.toString('utf8')));
                child.stderr?.on('data', (d: Buffer) => (lines += d.toString('utf8')));
                const deadline = Date.now() + 60_000;
                while (!lines.includes('READY')) {
                    if (code !== undefined || Date.now() > deadline) throw new Error(`the write holder did not start its transaction: ${lines}`);
                    await new Promise((r) => setTimeout(r, 20));
                }
                const before = mainPlusWal(c.dbFile);
                const u = upgrade(c, ['--backup-root', c.backupRoot]);
                expect(u.r.status, u.out).toBe(1);
                expect(u.out).toContain('DB_UPGRADE_BOT_RUNNING');
                // D-636: a writer holding a write transaction when db:upgrade starts is refused at the exclusive open; it no longer reaches takeExclusive.
                expect(u.out).toContain('Another process has the database');
                expect(mainPlusWal(c.dbFile)).toBe(before);
                expect(fs.readdirSync(c.backupRoot), 'no backup was taken').toEqual([]);
                // The OS releases the holder's locks when it dies; its transaction wrote nothing.
                killProcessTree(child.pid as number);
                await exited;
                expect(probeExistingDb(c.dbFile).userVersion).toBe(4);
            });
        },
    );

    it(
        'an older database: backed up and verified first, then upgraded, never loading src/utils/db.ts; the bot then opens it',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            await withLock(async () => {
                const c = newCase((db) => {
                    applyV4Schema(db);
                });
                const u = upgrade(c, ['--backup-root', c.backupRoot]);
                expect(u.r.status, u.out).toBe(0);
                const folders = backupFolders(c);
                expect(folders, 'one dated backup folder').toHaveLength(1);
                const folder = path.join(c.backupRoot, must(folders[0], 'the dated backup folder'));
                expect(u.out).toContain(`backup: ${folder} (verified)`);
                expect(u.out).toContain(`upgraded 4 → ${CURRENT_SCHEMA_VERSION}; legacy: none; backup: ${folder}`);
                // The backup holds the database as it was before the upgrade (version 4).
                const copy = new Database(path.join(folder, 'data', 'bot.db'), { readonly: true });
                try {
                    expect(copy.pragma('user_version', { simple: true })).toBe(4);
                } finally {
                    copy.close();
                }
                expect(probeExistingDb(c.dbFile).userVersion).toBe(CURRENT_SCHEMA_VERSION);
                expect(u.loaded).toContain('scripts/db-upgrade.ts');
                expect(u.loaded).toContain('src/infra/db/dbSchema.ts');
                expect(u.loaded.filter((f) => f === 'src/infra/db/index.ts')).toEqual([]);
                const boot = bootOpen(c);
                expect(boot).toContain(`OPENED ${c.dbFile} v${CURRENT_SCHEMA_VERSION}`);
                expect(boot).not.toContain('DB_REFUSED');
            });
        },
    );

    it('a failed backup leaves the database untouched (DB_UPGRADE_BACKUP_FAILED)', { timeout: CASE_TIMEOUT_MS }, async () => {
        await withLock(async () => {
            const c = newCase((db) => {
                applyV4Schema(db);
            });
            // A file the backup always requires is missing, so backup-state.ts fails: the chain-1
            // Ignition journal is in FIXED_REQUIRED (scripts/backup-state.ts). .bot-state.json.bak is
            // optional since 25-03, so removing it would no longer fail the backup.
            fs.rmSync(path.join(c.repo, ...CHAIN1_JOURNAL_REL.split('/')));
            const before = mainPlusWal(c.dbFile);
            const u = upgrade(c, ['--backup-root', c.backupRoot]);
            expect(u.r.status, u.out).toBe(1);
            expect(u.out).toContain('DB_UPGRADE_BACKUP_FAILED');
            expect(u.out).toContain('The database was not touched.');
            expect(mainPlusWal(c.dbFile)).toBe(before);
            expect(probeExistingDb(c.dbFile).userVersion).toBe(4);
            expect(backupFolders(c)).toEqual([]);
        });
    });

    it('a current database with no legacy data: "nothing to upgrade", exit 0, no backup, no write', { timeout: CASE_TIMEOUT_MS }, async () => {
        await withLock(async () => {
            const c = newCase(current);
            const before = mainPlusWal(c.dbFile);
            const u = upgrade(c, ['--backup-root', c.backupRoot]);
            expect(u.r.status, u.out).toBe(0);
            expect(u.out).toContain(`nothing to upgrade: ${c.dbFile} is at schema ${CURRENT_SCHEMA_VERSION} with no legacy data`);
            expect(mainPlusWal(c.dbFile)).toBe(before);
            expect(fs.readdirSync(c.backupRoot)).toEqual([]);
        });
    });

    it(
        "a current database holding a 'mainnet' trades row: backed up, the row rewritten to 'eth', then the bot opens it",
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            await withLock(async () => {
                const c = newCase((db) => {
                    migrateSchema(db);
                    db.prepare('INSERT INTO trades (token, chain, action, status) VALUES (?, ?, ?, ?)').run('0xabc', 'mainnet', 'buy', 'sold');
                });
                expect(bootOpen(c), 'refused before the upgrade').toContain('DB_REFUSED_PENDING_UPGRADE');
                const u = upgrade(c, ['--backup-root', c.backupRoot]);
                expect(u.r.status, u.out).toBe(0);
                const folder = path.join(c.backupRoot, must(backupFolders(c)[0], 'the dated backup folder'));
                expect(u.out).toContain(
                    `upgraded ${CURRENT_SCHEMA_VERSION} → ${CURRENT_SCHEMA_VERSION}; legacy: rewrote 1 trades row(s) from chain 'mainnet' to 'eth'; backup: ${folder}`,
                );
                const check = new Database(c.dbFile, { readonly: true });
                try {
                    expect(check.prepare('SELECT chain FROM trades').all()).toEqual([{ chain: 'eth' }]);
                } finally {
                    check.close();
                }
                const boot = bootOpen(c);
                expect(boot).toContain(`OPENED ${c.dbFile} v${CURRENT_SCHEMA_VERSION}`);
                expect(boot).not.toContain('DB_REFUSED_PENDING_UPGRADE');
            });
        },
    );

    it(
        'a current database with an empty trades table and a legacy .bot-state.json: backed up, imported, renamed to .bak, then the bot opens it',
        { timeout: CASE_TIMEOUT_MS },
        async () => {
            await withLock(async () => {
                const c = newCase(current);
                const json = path.join(c.repo, '.bot-state.json');
                const legacyJson = JSON.stringify({ sniped: { '0xAbC': { txHash: '0x01', timestamp: 1700000000000, status: 'sold' } } });
                fs.writeFileSync(json, legacyJson);
                expect(bootOpen(c), 'refused before the upgrade').toContain('DB_REFUSED_PENDING_UPGRADE');
                const u = upgrade(c, ['--backup-root', c.backupRoot]);
                expect(u.r.status, u.out).toBe(0);
                expect(u.out).toContain('legacy: imported 1 row(s) from .bot-state.json (renamed to .bot-state.json.bak); rewrote 1 trades row(s)');
                expect(fs.existsSync(json)).toBe(false);
                // 25-REVIEW IN-71: tempRepo already writes a .bot-state.json.bak fixture, so existence
                // alone held before the upgrade ran; the rename is proven by the content.
                expect(fs.readFileSync(`${json}.bak`, 'utf8'), 'the imported JSON was renamed to .bak').toBe(legacyJson);
                const check = new Database(c.dbFile, { readonly: true });
                try {
                    expect(check.prepare('SELECT token, chain, action, status FROM trades').all()).toEqual([
                        { token: '0xabc', chain: 'eth', action: 'buy', status: 'sold' },
                    ]);
                } finally {
                    check.close();
                }
                const boot = bootOpen(c);
                expect(boot).toContain(`OPENED ${c.dbFile} v${CURRENT_SCHEMA_VERSION}`);
                expect(boot).not.toContain('DB_REFUSED');
            });
        },
    );

    it('a newer database is refused (DB_REFUSED_NEWER_SCHEMA), untouched, no backup', { timeout: CASE_TIMEOUT_MS }, async () => {
        await withLock(async () => {
            const c = newCase((db) => {
                migrateSchema(db);
                db.pragma(`user_version = ${CURRENT_SCHEMA_VERSION + 1}`);
            });
            const before = mainPlusWal(c.dbFile);
            const u = upgrade(c, ['--backup-root', c.backupRoot]);
            expect(u.r.status, u.out).toBe(1);
            expect(u.out).toContain('DB_REFUSED_NEWER_SCHEMA');
            expect(mainPlusWal(c.dbFile)).toBe(before);
            expect(fs.readdirSync(c.backupRoot)).toEqual([]);
        });
    });
});
