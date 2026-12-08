// test/realpath/triage/AUD-SCRIPTS-020.test.ts
// Phase 24 plan 24-31 Task 2 (card OD-74, ruling D-54; operator ruling D-636): AUD-SCRIPTS-020
// (24-REVIEW.md CR-27).
//
// The finding: the database at schema 7 was last written by a build that took its single-instance
// lock in a per-user folder under its own process's home (3b7f30c1:src/utils/processLock.ts:76-87:
// `<home>/AppData/Local/crypto-snipe-bot/locks/<wallet>.lock` on Windows, `<home>/.local/state/
// crypto-snipe-bot/locks` elsewhere), and that home follows USERPROFILE or HOME, so the folder can be
// anywhere. `npm run db:upgrade` (scripts/db-upgrade.ts) and the new boot (src/main.ts runMain) lock
// only the machine-wide folder (D-07), and in WAL mode `BEGIN EXCLUSIVE` does not see an idle
// connection: the upgrade commits under a running old bot, and the new boot starts a second signer
// for the wallet.
//
// How (D-636): railed children only, on a throwaway repo-like folder (test/integration/fixtures/
// tempRepo.ts) holding an older-schema data/bot.db (the current tables with user_version set back to
// 7), never data/. Every child runs with its own temp homeOverride, so `os.homedir()` resolves under a
// temp folder and never the operator's home; every holder runs under a different temp home from the
// process it blocks ("any home"). The processes:
//   - fixtures/dbOpenHolder.ts keeps the database open and idle, as a running bot does (READY), or
//     prints BUSY when its first read is refused;
//   - test/integration/fixtures/lockHolder.ts takes acquireProcessLock in a folder given as its
//     <lockDir>: the old build's own mechanism and its `<wallet>.lock` file name, so it is a live
//     legacy per-user lock when that folder is a legacy one;
//   - test/integration/fixtures/dbUpgradeChild.ts runs scripts/db-upgrade.ts as `npm run db:upgrade`
//     does (VITEST unset, DB_PATH the temp database, the temp repo as its working folder);
//   - fixtures/AUD-SCRIPTS-020-boot.ts runs the real runMain with a temp machine-wide lock folder, two
//     temp legacy folders and the temp database, its startBot printing STARTED; its `dirs` mode prints
//     legacyPerUserLockDirs();
//   - fixtures/AUD-SCRIPTS-020-midbackup.ts runs db:upgrade paused right after its backup line.
// Every db-upgrade child takes the machine-wide lock of the rails' sentinel wallet, so each runs inside
// withSentinelWalletMutex and the sentinel lock file is removed afterwards (as dbUpgrade.test.ts does).
// Nothing is mocked: the holders, the locks, the backup and the database are real.
//
// Claims:
//   (a) db-open-elsewhere-not-refused      a database holder keeps the database open: db:upgrade must
//       refuse DB_UPGRADE_BOT_RUNNING naming the database (main file and -wal byte-identical, no
//       backup folder) and the boot must refuse DB_OPEN_ELSEWHERE without STARTED (bytes unchanged).
//   (b) legacy-lock-second-home-not-refused  a live legacy lock in the second of the boot's two legacy
//       folders: the boot must refuse PROCESS_LOCK_HELD naming that file.
//       legacy-lock-upgrade-home-not-refused  a live legacy lock in the db-upgrade child's own legacy
//       folder (the 3b7f30c1 folder under its homeOverride): db:upgrade must refuse
//       DB_UPGRADE_BOT_RUNNING before any backup.
//       legacy-dirs-not-computed  a child with a temp homeOverride prints legacyPerUserLockDirs(): the
//       3b7f30c1 folder under the homeOverride, then under os.userInfo().homedir, and creates neither.
//   (c) killed-holders-block-or-boot-not-refused (AC-26)  with a database holder and a legacy holder
//       alive the boot must be refused; once both are force-killed a new db:upgrade runs to its
//       "upgraded" line and a new boot prints STARTED, with no cleanup in between.
//   (d) open-during-backup-not-refused  a process that opens the database after db:upgrade's backup
//       has begun must be refused (BUSY) while db:upgrade commits (exit 0, "upgraded").
//
// Nothing here touches the network, data/, the machine's real lock files other than the sentinel
// wallet's machine-wide one, or the operator's profile; every file is under the OS temp folder and
// removed after the test.

import { afterAll, describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { killProcessTree, REPO_ROOT, spawnRailedChild, spawnRailedChildAsync, type CliResult } from '../../rails/spawnRailedChild';
import { migrateSchema } from '../../../src/utils/dbSchema';
import { defaultLockDir } from '../../../src/utils/processLock';
import { makeTempRepo } from '../../integration/fixtures/tempRepo';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { sentinelWalletAddress, withSentinelWalletMutex } from '../harness/sentinelWalletMutex';
import { describeRun, expectRailedLoopbackOnly, mainPlusWalHash, newCaseId, outputLines, TS_NODE_BIN } from './fixtures/childCase';

// Real timers, captured when this module loads (no scenario runs here, so they are the real ones).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));

// The script (one ts-node child) plus backup-state.ts twice (build and verify, each a ts-node child
// running git and tar): the times dbUpgrade.test.ts measured, with headroom; a claim runs up to two.
const CHILD_TIMEOUT_MS = 200_000;
const HOLDER_START_MS = 90_000;
const TEST_TIMEOUT_MS = 600_000;
const OLDER_VERSION = 7;
const UPGRADE_CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'dbUpgradeChild.ts');
const MIDBACKUP_CHILD = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'AUD-SCRIPTS-020-midbackup.ts');
const BOOT_CHILD = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'AUD-SCRIPTS-020-boot.ts');
const DB_HOLDER = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'dbOpenHolder.ts');
const LOCK_HOLDER = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'lockHolder.ts');
const IS_WIN = process.platform === 'win32';

/** The 3b7f30c1 per-user lock folder under a home folder (3b7f30c1:src/utils/processLock.ts:81-87). */
function legacyDirUnder(home: string): string {
    return IS_WIN ? path.join(home, 'AppData', 'Local', 'crypto-snipe-bot', 'locks') : path.join(home, '.local', 'state', 'crypto-snipe-bot', 'locks');
}

/** The operator's real legacy folder (the OS user's profile): only ever checked for existence here. */
const OS_USER_LEGACY_DIR = legacyDirUnder(os.userInfo().homedir);

afterAll(() => {
    // D-636 reads, never creates: no run of this file may leave the legacy folder in the OS user's profile.
    expect(fs.existsSync(OS_USER_LEGACY_DIR), `${OS_USER_LEGACY_DIR} must not be created by any child of this file`).toBe(false);
});

/** A fresh folder under the OS temp folder (real path), removed after the test. */
function tempDir(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-24-31-s020-${label}-`)));
    harnessState().disposers.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    return dir;
}

interface Case {
    repo: string;
    dbFile: string;
    backupRoot: string;
}

/** A temp repo whose data/bot.db is at user_version 7 (WAL, checkpointed, no companions), and a backup root. */
function newCase(label: string): Case {
    const root = tempDir(label);
    const repo = path.join(root, 'repo');
    const backupRoot = path.join(root, 'backups');
    fs.mkdirSync(repo);
    fs.mkdirSync(backupRoot);
    makeTempRepo(repo);
    const dbFile = path.join(repo, 'data', 'bot.db');
    const setup = new Database(dbFile);
    try {
        setup.pragma('journal_mode = WAL');
        migrateSchema(setup);
        setup.pragma(`user_version = ${OLDER_VERSION}`);
        setup.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        setup.close();
    }
    for (const s of ['-wal', '-shm']) fs.rmSync(`${dbFile}${s}`, { force: true });
    return { repo, dbFile, backupRoot };
}

const backupFolders = (c: Case): string[] => fs.readdirSync(c.backupRoot).filter((n) => /^\d{4}-\d{2}-\d{2}(-\d+)?$/.test(n));
const sentinelLockFiles = (): string[] => [`${sentinelWalletAddress()}.lock`, `${sentinelWalletAddress()}.lock-journal`].map((f) => path.join(defaultLockDir(), f));

/** Run `fn` holding the sentinel wallet's test mutex; the sentinel's machine-wide lock file is removed afterwards. */
async function withSentinel<T>(fn: () => Promise<T>): Promise<T> {
    return withSentinelWalletMutex(async () => {
        try {
            return await fn();
        } finally {
            for (const f of sentinelLockFiles()) fs.rmSync(f, { force: true });
        }
    });
}

interface UpgradeRun {
    r: CliResult;
    out: string;
    refusal: string | undefined;
    upgraded: boolean;
}

function upgradeResult(r: CliResult): UpgradeRun {
    const out = `${r.stdout}\n${r.stderr}`;
    const lines = outputLines(r);
    return { r, out, refusal: lines.find((l) => l.startsWith('db-upgrade: refused: ')), upgraded: lines.some((l) => l.startsWith(`upgraded ${OLDER_VERSION} → `)) };
}

/** db:upgrade on the case's database in a railed child with its own temp home. */
async function upgrade(c: Case, home: string, label: string): Promise<UpgradeRun> {
    const ledgerRunId = newCaseId(`s020-${label}`);
    const r = await withSentinel(async () =>
        spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', UPGRADE_CHILD, '--backup-root', c.backupRoot], {
            cwd: c.repo,
            withVitestEnv: false,
            envOverrides: { DB_PATH: c.dbFile },
            homeOverride: home,
            ledgerRunId,
            timeoutMs: CHILD_TIMEOUT_MS,
        }),
    );
    onTestFailed(() => console.error(`[AUD-SCRIPTS-020 upgrade ${label}] ${describeRun(r)}`));
    expect(`${r.stdout}\n${r.stderr}`).not.toContain('FIXTURE_SETUP_ERROR');
    expectRailedLoopbackOnly(ledgerRunId);
    return upgradeResult(r);
}

interface BootRun {
    r: CliResult;
    started: boolean;
    refusal: { code: string; message: string } | null;
}

/** The boot entry's runMain in a railed child with its own temp home and temp machine-wide lock folder. */
function boot(home: string, legacyDirs: [string, string], dbPath: string, label: string): BootRun {
    const lockDir = tempDir(`lock-${label}`);
    const r = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', BOOT_CHILD, 'boot', lockDir, legacyDirs[0], legacyDirs[1], dbPath], {
        withVitestEnv: false,
        homeOverride: home,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    onTestFailed(() => console.error(`[AUD-SCRIPTS-020 boot ${label}] ${describeRun(r)}`));
    const lines = outputLines(r);
    expect(lines.filter((l) => l.startsWith('ERROR ')), describeRun(r)).toEqual([]);
    const refused = lines.find((l) => l.startsWith('REFUSED '));
    let refusal: BootRun['refusal'] = null;
    if (refused) {
        const m = /^REFUSED (\S+) (.*)$/.exec(refused);
        refusal = { code: m ? m[1] : refused, message: m ? (JSON.parse(m[2]) as string) : '' };
    }
    return { r, started: lines.includes('STARTED'), refusal };
}

interface Holder {
    lines: () => string[];
    alive: () => boolean;
    kill: () => Promise<void>;
}

/** Start a railed holder child and wait until it prints one of `until` (or ends). */
async function startHolder(args: string[], home: string, label: string, until: RegExp): Promise<Holder> {
    const child = spawnRailedChildAsync(process.execPath, args, { homeOverride: home, timeoutMs: TEST_TIMEOUT_MS });
    let stdout = '';
    let stderr = '';
    let running = true;
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    const ended = new Promise<void>((resolve) => child.once('close', () => resolve()));
    void ended.then(() => {
        running = false;
    });
    const kill = async (): Promise<void> => {
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended;
    };
    harnessState().disposers.push(kill);
    onTestFailed(() => console.error(`[AUD-SCRIPTS-020 holder ${label}] stdout:\n${stdout}\nstderr:\n${stderr.slice(-4000)}`));
    const lines = (): string[] => stdout.split(/\r?\n/).filter((l) => l !== '');
    const deadline = REAL_DATE_NOW() + HOLDER_START_MS;
    while (!lines().some((l) => until.test(l))) {
        if (!running) break;
        if (REAL_DATE_NOW() > deadline) throw new Error(`holder ${label} printed nothing matching ${until} within ${HOLDER_START_MS} ms:\n${stdout}\n${stderr}`);
        await realSleep(20);
    }
    return { lines, alive: () => running, kill };
}

async function startDbHolder(dbFile: string, home: string, label: string): Promise<Holder> {
    return startHolder([TS_NODE_BIN, '--transpile-only', DB_HOLDER, dbFile], home, label, /^(READY|BUSY|ERROR) /);
}

async function startLockHolder(lockDir: string, home: string, label: string): Promise<Holder> {
    const h = await startHolder(['-r', 'ts-node/register/transpile-only', LOCK_HOLDER, lockDir, sentinelWalletAddress()], home, label, /^(ACQUIRED|REFUSED|ERROR)/);
    expect(h.lines().some((l) => l.startsWith('ACQUIRED')), `the legacy holder ${label} acquired ${lockDir}: ${h.lines().join(' | ')}`).toBe(true);
    return h;
}

const holderState = (h: Holder): string => (h.lines().find((l) => /^(READY|BUSY|ERROR) /.test(l)) ?? 'NONE').split(' ')[0];
const sameDir = (a: string, b: string): boolean => (IS_WIN ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

describe('AUD-SCRIPTS-020: db:upgrade and the boot against a bot of an older build, any home (D-636)', () => {
    it('(a) a process with the database open: db:upgrade and the boot refuse, the database untouched', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const c = newCase('a');
        const holder = await startDbHolder(c.dbFile, tempDir('home-a-holder'), 'a-db');
        expect(holderState(holder), 'the database holder has the database open').toBe('READY');
        const before = mainPlusWalHash(c.dbFile);
        const u = await upgrade(c, tempDir('home-a-upgrade'), 'a');
        const afterUpgrade = mainPlusWalHash(c.dbFile);
        const backups = backupFolders(c);
        const bootBefore = mainPlusWalHash(c.dbFile);
        const b = boot(tempDir('home-a-boot'), [tempDir('legacy-a-1'), tempDir('legacy-a-2')], c.dbFile, 'a');
        const afterBoot = mainPlusWalHash(c.dbFile);
        expect(holder.alive(), 'the database holder stayed alive through both runs').toBe(true);
        await holder.kill();
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'db-open-elsewhere-not-refused',
            correct: { upgradeRefusedNamingDb: true, upgradeBytesUnchanged: true, backupFolders: 0, bootRefusal: 'DB_OPEN_ELSEWHERE', bootStarted: false, bootBytesUnchanged: true },
            observed: { upgradeRefusedNamingDb: false, upgradeBytesUnchanged: false, backupFolders: 1, bootRefusal: null, bootStarted: true, bootBytesUnchanged: true },
            actual: {
                upgradeRefusedNamingDb: u.r.status === 1 && u.refusal !== undefined && u.refusal.includes('DB_UPGRADE_BOT_RUNNING') && u.refusal.includes(c.dbFile),
                upgradeBytesUnchanged: afterUpgrade === before,
                backupFolders: backups.length,
                bootRefusal: b.refusal?.code ?? null,
                bootStarted: b.started,
                bootBytesUnchanged: afterBoot === bootBefore,
            },
            expectedPlain: 'With another process holding the database open, npm run db:upgrade refuses before any backup and the bot refuses to start, the database untouched.',
            actualPlain: 'db:upgrade backs up and upgrades the database under the idle holder, and the boot starts the bot beside it.',
        });
    });

    it('(b) a live legacy per-user lock: refused in the boot\'s second legacy folder and in db:upgrade\'s own; legacyPerUserLockDirs() names both homes and creates nothing', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        // The boot: a legacy holder in the second of its two legacy folders.
        const c = newCase('b');
        const second = path.join(tempDir('legacy-b-2'), 'locks');
        const bootHolder = await startLockHolder(second, tempDir('home-b-holder1'), 'b-legacy-boot');
        const b = boot(tempDir('home-b-boot'), [path.join(tempDir('legacy-b-1'), 'locks'), second], c.dbFile, 'b');
        await bootHolder.kill();
        const heldFile = path.join(second, `${sentinelWalletAddress()}.lock`);
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'legacy-lock-second-home-not-refused',
            correct: { bootRefusal: 'PROCESS_LOCK_HELD', namesFile: true, bootStarted: false },
            observed: { bootRefusal: null, namesFile: false, bootStarted: true },
            actual: { bootRefusal: b.refusal?.code ?? null, namesFile: b.refusal?.message.includes(heldFile) ?? false, bootStarted: b.started },
            expectedPlain: 'A bot of the schema-7 build holding its per-user lock under another home refuses the new boot, naming the lock file.',
            actualPlain: 'The new boot checks only the machine-wide lock and starts a second signer for the wallet.',
        });

        // db:upgrade: a legacy holder in the db-upgrade child's own legacy folder (under its homeOverride).
        const upgradeHome = tempDir('home-b-upgrade');
        const upgradeHolder = await startLockHolder(legacyDirUnder(upgradeHome), tempDir('home-b-holder2'), 'b-legacy-upgrade');
        const before = mainPlusWalHash(c.dbFile);
        const u = await upgrade(c, upgradeHome, 'b');
        const after = mainPlusWalHash(c.dbFile);
        await upgradeHolder.kill();
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'legacy-lock-upgrade-home-not-refused',
            correct: { upgradeRefusal: 'DB_UPGRADE_BOT_RUNNING', bytesUnchanged: true, backupFolders: 0 },
            observed: { upgradeRefusal: null, bytesUnchanged: false, backupFolders: 1 },
            actual: { upgradeRefusal: u.refusal?.includes('DB_UPGRADE_BOT_RUNNING') ? 'DB_UPGRADE_BOT_RUNNING' : (u.refusal ?? null), bytesUnchanged: after === before, backupFolders: backupFolders(c).length },
            expectedPlain: 'A live per-user lock of the schema-7 build in db:upgrade\'s own legacy folder stops the upgrade before any backup.',
            actualPlain: 'db:upgrade never reads the legacy folder: it backs up and upgrades under the old bot.',
        });

        // legacyPerUserLockDirs() in a child with a temp homeOverride: both folders, neither created.
        const dirsHome = tempDir('home-b-dirs');
        const firstExpected = legacyDirUnder(dirsHome);
        const firstBefore = fs.existsSync(firstExpected);
        const secondBefore = fs.existsSync(OS_USER_LEGACY_DIR);
        const r = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', BOOT_CHILD, 'dirs'], { withVitestEnv: false, homeOverride: dirsHome, timeoutMs: CHILD_TIMEOUT_MS });
        onTestFailed(() => console.error(`[AUD-SCRIPTS-020 dirs] ${describeRun(r)}`));
        const line = outputLines(r).find((l) => l.startsWith('LEGACY_DIRS '));
        const dirs = line === undefined ? null : (JSON.parse(line.slice('LEGACY_DIRS '.length)) as string[]);
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'legacy-dirs-not-computed',
            correct: { dirs: [true, true], count: 2, createdFirst: false, createdSecond: false },
            observed: { dirs: null, count: 0, createdFirst: false, createdSecond: false },
            actual: {
                dirs: dirs === null ? null : [sameDir(dirs[0] ?? '', firstExpected), sameDir(dirs[1] ?? '', OS_USER_LEGACY_DIR)],
                count: dirs?.length ?? 0,
                createdFirst: !firstBefore && fs.existsSync(firstExpected),
                createdSecond: !secondBefore && fs.existsSync(OS_USER_LEGACY_DIR),
            },
            expectedPlain: 'The legacy folders are the schema-7 build\'s per-user folder under the home the process sees and under the OS user\'s own profile, computed without creating either.',
            actualPlain: 'No code works out the schema-7 build\'s per-user lock folders.',
        });
    });

    it('(c) AC-26: holders alive refuse the boot; once both are force-killed, db:upgrade and the boot run with no cleanup', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const c = newCase('c');
        const upgradeHome = tempDir('home-c-upgrade');
        const legacy = legacyDirUnder(upgradeHome);
        const dbHolder = await startDbHolder(c.dbFile, tempDir('home-c-dbholder'), 'c-db');
        expect(holderState(dbHolder)).toBe('READY');
        const lockHolder = await startLockHolder(legacy, tempDir('home-c-lockholder'), 'c-legacy');
        const bootLegacy: [string, string] = [legacy, path.join(tempDir('legacy-c-2'), 'locks')];
        const held = boot(tempDir('home-c-boot1'), bootLegacy, c.dbFile, 'c-held');
        // Force-kill both holders; their lock file and -wal/-shm stay on disk, untouched by the test.
        await dbHolder.kill();
        await lockHolder.kill();
        const u = await upgrade(c, upgradeHome, 'c');
        const after = boot(tempDir('home-c-boot2'), bootLegacy, c.dbFile, 'c-after');
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'killed-holders-block-or-boot-not-refused',
            correct: { bootRefusedWhileHeld: 'PROCESS_LOCK_HELD', heldBootStarted: false, upgradedAfterKill: true, bootStartedAfterKill: true },
            observed: { bootRefusedWhileHeld: null, heldBootStarted: true, upgradedAfterKill: true, bootStartedAfterKill: true },
            actual: { bootRefusedWhileHeld: held.refusal?.code ?? null, heldBootStarted: held.started, upgradedAfterKill: u.r.status === 0 && u.upgraded, bootStartedAfterKill: after.started && after.refusal === null },
            expectedPlain: 'While a database holder and a legacy holder live, the boot is refused; once both are force-killed, db:upgrade and the boot run with nothing to clean up.',
            actualPlain: 'The boot starts while both holders are alive.',
        });
    });

    it('(d) a process that opens the database after the backup has begun is refused while db:upgrade commits', { timeout: TEST_TIMEOUT_MS }, async (ctx) => {
        const c = newCase('d');
        const signals = tempDir('signals-d');
        const pauseFile = path.join(signals, 'paused');
        const resumeFile = path.join(signals, 'resume');
        const ledgerRunId = newCaseId('s020-d');
        let holder: Holder | undefined;
        const run = await withSentinel(async () => {
            const child = spawnRailedChildAsync(process.execPath, [TS_NODE_BIN, '--transpile-only', MIDBACKUP_CHILD, pauseFile, resumeFile, '--backup-root', c.backupRoot], {
                cwd: c.repo,
                withVitestEnv: false,
                envOverrides: { DB_PATH: c.dbFile },
                homeOverride: tempDir('home-d-upgrade'),
                ledgerRunId,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            let stdout = '';
            let stderr = '';
            child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
            child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
            let status: number | null | undefined;
            const exited = new Promise<void>((resolve) => child.once('close', (code) => {
                status = code;
                resolve();
            }));
            harnessState().disposers.push(async () => {
                if (status === undefined && child.pid !== undefined) killProcessTree(child.pid);
                await exited;
            });
            const deadline = REAL_DATE_NOW() + CHILD_TIMEOUT_MS;
            while (!fs.existsSync(pauseFile) && status === undefined) {
                if (REAL_DATE_NOW() > deadline) throw new Error(`db:upgrade never reached its backup line:\n${stdout}\n${stderr}`);
                await realSleep(50);
            }
            const paused = fs.existsSync(pauseFile);
            if (paused) {
                holder = await startDbHolder(c.dbFile, tempDir('home-d-holder'), 'd-db');
                fs.writeFileSync(resumeFile, 'resume\n');
            }
            await exited;
            return { paused, r: { status: status ?? null, stdout, stderr } as CliResult };
        });
        const u = upgradeResult(run.r);
        onTestFailed(() => console.error(`[AUD-SCRIPTS-020 midbackup] ${describeRun(run.r)}`));
        expect(u.out).not.toContain('FIXTURE_SETUP_ERROR');
        expectRailedLoopbackOnly(ledgerRunId);
        const holderLine = holder === undefined ? 'NONE' : holderState(holder);
        if (holder !== undefined) await holder.kill();
        knownBug(ctx, 'AUD-SCRIPTS-020', {
            claim: 'open-during-backup-not-refused',
            correct: { paused: true, holder: 'BUSY', upgradeExit: 0, upgraded: true },
            observed: { paused: true, holder: 'READY', upgradeExit: 0, upgraded: true },
            actual: { paused: run.paused, holder: holderLine, upgradeExit: run.r.status, upgraded: u.upgraded },
            expectedPlain: 'From its exclusive open to its commit, db:upgrade keeps every other process out of the database: one started during the backup cannot read it.',
            actualPlain: 'db:upgrade\'s connection sits idle between its backup and its upgrade transaction: a process opens and reads the database there, and the upgrade commits under it.',
        });
    });
});
