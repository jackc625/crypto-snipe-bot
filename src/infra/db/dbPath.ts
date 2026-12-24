// src/utils/dbPath.ts
//
// Phase 22 plan 22-09 (SAFE-05 + the SAFE-02 src layer): where the bot's SQLite file lives and
// whether it may be opened. db.ts and scripts/db-init.ts share these functions so both resolve
// the path the same way. This file holds no module-level state and opens nothing at import.
//
// Rails are env-independent where it matters: the one selector is VITEST, and src/main.ts refuses
// to start the bot when it is set. No other env var or flag relaxes any guard here.

import fs from 'fs';
import path from 'path';
import os from 'os';
import Database from 'better-sqlite3';
import { pendingLegacyItems } from './dbSchema.ts';

const IS_WIN = process.platform === 'win32';
const MEMORY_DB = ':memory:';

export interface ResolveDbPathOptions {
    vitest: boolean;
}

/**
 * Resolve the raw DB_PATH value to the absolute path the DB layer uses.
 *
 * - Under Vitest an unset or empty value gets a fresh per-worker temp file, never the repo
 *   default (E10): a test can never reach the live data folder through an empty sentinel.
 * - Outside Vitest an unset value is <repoRoot>/data/bot.db.
 * - A relative value is resolved against the repo root, never the current directory (AC-25).
 * - An absolute value is returned normalised.
 */
export function resolveDbPath(raw: string | undefined, repoRoot: string, opts: ResolveDbPathOptions): string {
    if (raw === undefined || raw === '') {
        if (opts.vitest) {
            const dir = path.join(os.tmpdir(), 'crypto-snipe-bot-test-db');
            fs.mkdirSync(dir, { recursive: true });
            const unique = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
            return path.join(dir, `${unique}.db`);
        }
        return path.join(repoRoot, 'data', 'bot.db');
    }
    if (raw === MEMORY_DB) return raw;
    return path.resolve(repoRoot, raw);
}

/** Win32: map "\\?\" prefixes, trailing dots/spaces and ":stream" names to what the OS opens. */
function normalizeWinForm(p: string): string {
    if (!IS_WIN) return p;
    let s = p;
    if (/^\\\\[?.]\\UNC\\/i.test(s)) s = '\\\\' + s.slice(8);
    else if (/^\\\\[?.]\\[A-Za-z]:/.test(s)) s = s.slice(4);
    const root = path.parse(s).root;
    const segments = s
        .slice(root.length)
        .split(/[\\/]+/)
        .map((x) => x.replace(/:.*$/, '').replace(/[. ]+$/, ''))
        .filter((x) => x !== '');
    return root + segments.join('\\');
}

/**
 * The real path of the nearest existing ancestor plus the remainder. Never opens the file, and
 * tolerates any path form (a rail block or a missing segment just moves one level up).
 */
export function canonicalDbPath(p: string): string {
    if (p === MEMORY_DB) return p;
    const abs = path.resolve(normalizeWinForm(p));
    const tail: string[] = [];
    let cur = abs;
    for (;;) {
        try {
            return path.join(normalizeWinForm(fs.realpathSync.native(cur)), ...tail);
        } catch {
            const parent = path.dirname(cur);
            if (parent === cur) return abs;
            tail.unshift(path.basename(cur));
            cur = parent;
        }
    }
}

function comparisonForm(p: string): string {
    const s = normalizeWinForm(p).replace(/[\\/]+$/, '');
    return IS_WIN ? s.toLowerCase() : s;
}

/** An Error carrying its DB_REFUSED_* code; the one copy, also thrown by connection.ts (27-14, AC-3). */
export function refusal(code: string, message: string): Error & { code: string } {
    const e = new Error(message) as Error & { code: string };
    e.code = code;
    return e;
}

/**
 * Under Vitest, refuse any path canonically inside <repoRoot>/data/ (SAFE-02, src layer; every
 * spelling of bot.db, -wal, -shm and -journal lands inside the folder).
 */
export function assertNotProdDbUnderVitest(p: string, repoRoot: string): void {
    if (p === MEMORY_DB) return;
    // Both forms, because <repo>/data can itself be a junction or symlink to somewhere else.
    const dataDirs = [comparisonForm(path.join(canonicalDbPath(repoRoot), 'data')), comparisonForm(canonicalDbPath(path.join(repoRoot, 'data')))];
    const target = comparisonForm(canonicalDbPath(p));
    if (dataDirs.some((dataDir) => target === dataDir || target.startsWith(dataDir + path.sep))) {
        throw refusal(
            'RAIL_DB_TRIPWIRE_SRC',
            `RAIL_DB_TRIPWIRE_SRC: refused to open ${path.resolve(p)} under Vitest: this guard protects the live bot DB (SAFE-02, src layer)`,
        );
    }
}

// ---------------------------------------------------------------------------
// Read-only probe and the guarded open (SAFE-05: AC-24, AC-26, D-08)
// ---------------------------------------------------------------------------

interface DbIdentity {
    dev: bigint;
    ino: bigint;
}

export interface DbProbe {
    exists: boolean;
    size: number;
    userVersion: number | null;
    schemaObjectCount: number | null;
    identity: DbIdentity | null;
    /**
     * Plan 24-23 Task 3 (AUD-DB-030): the legacy data npm run db:upgrade would convert (pendingLegacyItems,
     * read on the probe's copy), or null when it was not read (a missing or 0-byte file, or a probe
     * called without a legacy working folder).
     */
    pendingLegacy: string[] | null;
}

export interface OpenableCheckOptions {
    vitest: boolean;
    current: number;
}

export interface OpenGuardedDbOptions extends OpenableCheckOptions {
    /** Where a legacy .bot-state.json would be looked for (default: process.cwd(), as src/utils/db.ts uses). */
    legacyCwd?: string;
    /**
     * Fixture-only test hook: runs after the probe and before the read-write open, so a test
     * can swap or delete the file in that window. Production code never passes it, and no env
     * var or flag can set it.
     */
    raceHookForTests?: () => void;
}

interface SchemaFacts {
    userVersion: number;
    schemaObjectCount: number;
    pendingLegacy: string[] | null;
}

function readSchemaFacts(p: string, legacyCwd: string | undefined): SchemaFacts {
    const db = new Database(p, { readonly: true, fileMustExist: true, timeout: 5000 });
    try {
        return {
            userVersion: db.pragma('user_version', { simple: true }) as number,
            schemaObjectCount: (db.prepare('SELECT count(*) AS c FROM sqlite_master').get() as { c: number }).c,
            pendingLegacy: legacyCwd === undefined ? null : pendingLegacyItems(db, legacyCwd),
        };
    } finally {
        db.close();
    }
}

/**
 * A read-only open of a WAL-mode file still creates or rewrites its -shm and -wal companions
 * beside it (measured, 22-09). The probe must not, so WAL files are probed through a private
 * copy of the main file and its -wal in a throwaway probe folder. SQLite rebuilds the -shm
 * there; the real files are only read.
 *
 * Phase 24 plan 24-06 (D-51, OD-73, AUD-DB-025): the probe folder lives beside the database
 * (`.csb-db-probe-<pid>-<random>` in the database's own folder, under the same access as the
 * database), never in the OS temp folder, which other users and tools share. A probe that is
 * force-killed after its copy leaves that folder behind, so every probe first sweeps leftovers
 * beside the database: a probe folder whose owning process is no longer running, or that is older
 * than PROBE_STALE_MS (a probe takes milliseconds; the age rule covers a reused pid and a folder
 * whose name carries no pid). A folder whose owner is still running is never removed, so a
 * concurrent preflight or bot never deletes another process's active probe (review L153@0b6e6a0).
 */
function isWalMode(p: string): boolean {
    if (fs.existsSync(`${p}-wal`)) return true;
    const header = Buffer.alloc(20);
    const fd = fs.openSync(p, 'r');
    try {
        fs.readSync(fd, header, 0, 20, 0);
    } finally {
        fs.closeSync(fd);
    }
    return header[18] === 2 && header[19] === 2;
}

const PROBE_PREFIX = '.csb-db-probe-';
const PROBE_OWNER_RE = /^\.csb-db-probe-(\d+)-/;
const PROBE_STALE_MS = 10 * 60 * 1000;

/** Whether a process with this pid is running (EPERM: it is, owned by another OS account). */
function processAlive(pid: number): boolean {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/**
 * Remove leftover probe folders beside the database (see isWalMode's comment for the rule). A
 * leftover that cannot be removed now stays for the next start; it is beside the database, where
 * the database itself already is, and it never blocks the probe.
 */
function sweepLeftoverProbes(dbDir: string): void {
    let names: string[];
    try {
        names = fs.readdirSync(dbDir);
    } catch {
        return; // the probe's own folder creation below reports an unusable folder
    }
    const now = Date.now();
    for (const name of names) {
        if (!name.startsWith(PROBE_PREFIX)) continue;
        const full = path.join(dbDir, name);
        try {
            const st = fs.lstatSync(full);
            if (!st.isDirectory()) continue;
            const owner = PROBE_OWNER_RE.exec(name);
            const ownerGone = owner !== null && Number(owner[1]) !== process.pid && !processAlive(Number(owner[1]));
            const stale = now - st.mtimeMs > PROBE_STALE_MS;
            if (ownerGone || stale) fs.rmSync(full, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        } catch {
            // Vanished meanwhile (another sweep removed it) or not removable now: next start.
        }
    }
}

function readSchemaFactsNoTouch(p: string, legacyCwd: string | undefined): SchemaFacts {
    if (!isWalMode(p)) return readSchemaFacts(p, legacyCwd); // rollback-journal mode: a read-only open creates nothing

    const dbDir = path.dirname(path.resolve(p));
    sweepLeftoverProbes(dbDir);
    try {
        return readSchemaFactsFromProbeCopy(p, dbDir, legacyCwd);
    } catch {
        // Plan 24-23 Task 3 (AUD-DB-038, 24-REVIEW.md IN-30, D-51): a copy taken while a live writer
        // checkpoints can fail (EBUSY) or be torn. Copy once more into a fresh probe folder; if that
        // fails too, its error is thrown and the caller fails closed. The live file is never opened:
        // even a read-only WAL connection writes read marks to its -shm and can run wal-index
        // recovery.
        return readSchemaFactsFromProbeCopy(p, dbDir, legacyCwd);
    }
}

/** One probe: copy the main file and its -wal into a fresh probe folder beside it, read the copy, remove the folder. */
function readSchemaFactsFromProbeCopy(p: string, dbDir: string, legacyCwd: string | undefined): SchemaFacts {
    const dir = fs.mkdtempSync(path.join(dbDir, `${PROBE_PREFIX}${process.pid}-`));
    try {
        const copy = path.join(dir, 'probe.db');
        fs.copyFileSync(p, copy);
        if (fs.existsSync(`${p}-wal`)) fs.copyFileSync(`${p}-wal`, `${copy}-wal`);
        return readSchemaFacts(copy, legacyCwd);
    } finally {
        try {
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        } catch {
            // A leftover probe copy says nothing about whether the database is safe to open; it
            // stays beside the database and the next probe's sweep removes it.
        }
    }
}

/**
 * Metadata only for a missing or 0-byte file (no SQLite call, so nothing can be created);
 * otherwise read user_version and the schema object count without touching the file, and, when
 * legacyCwd is given, the pending legacy data (plan 24-23 Task 3, AUD-DB-030).
 */
export function probeExistingDb(p: string, legacyCwd?: string): DbProbe {
    let st: fs.BigIntStats;
    try {
        st = fs.statSync(p, { bigint: true });
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') {
            return { exists: false, size: 0, userVersion: null, schemaObjectCount: null, identity: null, pendingLegacy: null };
        }
        throw err;
    }
    const size = Number(st.size);
    const identity = { dev: st.dev, ino: st.ino };
    if (size === 0) return { exists: true, size, userVersion: null, schemaObjectCount: null, identity, pendingLegacy: null };
    const facts = readSchemaFactsNoTouch(p, legacyCwd);
    return { exists: true, size, userVersion: facts.userVersion, schemaObjectCount: facts.schemaObjectCount, identity, pendingLegacy: facts.pendingLegacy };
}

/** Refuse a DB the bot must not open; every refusal names the absolute path. */
export function assertDbOpenable(p: string, probe: DbProbe, opts: OpenableCheckOptions): void {
    const abs = path.resolve(p);
    const initHint = 'first-time creation is only through: npm run db:init';
    if (!opts.vitest) {
        if (!probe.exists) {
            throw refusal('DB_REFUSED_MISSING', `DB_REFUSED_MISSING: no database at ${abs}; refusing to create one at boot (${initHint})`);
        }
        if (probe.size === 0) {
            throw refusal('DB_REFUSED_EMPTY', `DB_REFUSED_EMPTY: database at ${abs} is 0 bytes; refusing to create a schema at boot (${initHint})`);
        }
        if (probe.userVersion === 0) {
            const schemaObjects = probe.schemaObjectCount ?? 0;
            const held = schemaObjects > 0 ? `, and it holds ${schemaObjects} schema objects so it must not be replaced` : '';
            throw refusal('DB_REFUSED_UNINITIALISED', `DB_REFUSED_UNINITIALISED: database at ${abs} has user_version 0${held} (${initHint})`);
        }
    }
    if (probe.userVersion !== null && probe.userVersion > opts.current) {
        throw refusal(
            'DB_REFUSED_NEWER_SCHEMA',
            `DB_REFUSED_NEWER_SCHEMA: database at ${abs} has schema version ${probe.userVersion}, this build supports up to ${opts.current}; refusing to open it`,
        );
    }
}

/**
 * Plan 24-14 Task 5 (AUD-DB-006, OD-74, D-54): the bot never changes the database by surprise. An
 * existing database below this build's schema, or one holding legacy data the deliberate upgrade
 * converts, is refused at start (both modes, before any pragma or write), naming the one step that
 * upgrades it after a fresh backup. Under Vitest a version-0 file is a fresh test database and is
 * not judged here (the caller creates it).
 */
function assertCurrentAndNoPendingUpgrade(p: string, version: number, current: number, pendingItems: readonly string[]): void {
    const abs = path.resolve(p);
    const step = 'Stop here and run npm run db:upgrade (it takes a fresh backup first), then start again.';
    if (version < current) {
        throw refusal('DB_REFUSED_OLDER_SCHEMA', `DB_REFUSED_OLDER_SCHEMA: ${abs} is at schema ${version}, this build needs ${current}. ${step}`);
    }
    if (pendingItems.length > 0) {
        throw refusal('DB_REFUSED_PENDING_UPGRADE', `DB_REFUSED_PENDING_UPGRADE: ${abs} has legacy data to upgrade (${pendingItems.join('; ')}). ${step}`);
    }
}

/**
 * Probe, refuse, then open read-write, without running any pragma or write. Every refusal the
 * probe can decide is made before the read-write open (plan 24-23 Task 3, AUD-DB-030): a missing,
 * empty, uninitialised or newer database, one below this build's schema, and one holding legacy
 * data to upgrade. Under Vitest a missing, empty or version-0 file is a fresh test database and
 * only the newer-schema refusal applies to it. Outside Vitest the checks are held at the write
 * boundary: fileMustExist never creates a file that vanished after the probe, the file must still
 * be the same one the probe saw (dev+ino), and user_version is re-read through the write handle
 * before the caller can write anything.
 *
 * A refusal raised after the read-write open (a race with the probe) throws WITHOUT closing the
 * handle: closing the last connection of a WAL database checkpoints its -wal into the main file and
 * deletes the -wal, which is a write (24-REVIEW.md WR-31; scripts/db-upgrade.ts keeps its connection
 * open on every refusal for the same reason). The refused process exits and the OS discards the
 * handle without a checkpoint.
 */
export function openGuardedDb(p: string, opts: OpenGuardedDbOptions): Database.Database {
    const probe = p === MEMORY_DB ? null : probeExistingDb(p, opts.legacyCwd ?? process.cwd());
    if (probe) {
        assertDbOpenable(p, probe, opts);
        if (probe.userVersion !== null && probe.userVersion !== 0) {
            assertCurrentAndNoPendingUpgrade(p, probe.userVersion, opts.current, probe.pendingLegacy ?? []);
        }
    }
    opts.raceHookForTests?.();
    if (opts.vitest) return new Database(p);

    const abs = path.resolve(p);
    let db: Database.Database;
    try {
        db = new Database(p, { fileMustExist: true });
    } catch (err) {
        if (!fs.existsSync(p)) {
            throw refusal(
                'DB_REFUSED_MISSING',
                `DB_REFUSED_MISSING: no database at ${abs}; it vanished before the write open and is not being created (first-time creation is only through: npm run db:init)`,
            );
        }
        throw err;
    }
    // From here on a refusal throws without db.close() (see the comment above this function).
    const after = fs.statSync(p, { bigint: true });
    if (!probe?.identity || after.dev !== probe.identity.dev || after.ino !== probe.identity.ino) {
        throw refusal(
            'DB_REFUSED_REPLACED',
            `DB_REFUSED_REPLACED: database at ${abs} changed identity between the version probe and the write open; refusing to open it`,
        );
    }
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version > opts.current) {
        throw refusal(
            'DB_REFUSED_NEWER_SCHEMA',
            `DB_REFUSED_NEWER_SCHEMA: database at ${abs} has schema version ${version}, this build supports up to ${opts.current}; refusing to open it`,
        );
    }
    if (version === 0) {
        throw refusal(
            'DB_REFUSED_UNINITIALISED',
            `DB_REFUSED_UNINITIALISED: database at ${abs} has user_version 0 at the write open (first-time creation is only through: npm run db:init)`,
        );
    }
    assertCurrentAndNoPendingUpgrade(p, version, opts.current, []);
    return db;
}

// ---------------------------------------------------------------------------
// The preflight's read of the database (Phase 24 plan 24-14 Task 4: AUD-DB-026, OD-74, D-54, D-51)
// ---------------------------------------------------------------------------

/** A pending buy row older than the stale cutoff (the columns src/utils/db.ts getStaleTradesQuery reads). */
export interface PreflightStaleTrade {
    id: number;
    token: string;
    chain: string;
    timestamp: number;
}

/** What the read-only preflight needs from the database, read from a probe copy beside it. */
export interface PreflightDbFacts {
    /** The file exists and is not empty. */
    exists: boolean;
    /** PRAGMA user_version of the copy (null when the file is missing or empty). */
    userVersion: number | null;
    /** The schema object count of the copy (null when missing or empty). */
    schemaObjectCount: number | null;
    /** Pending buy rows with timestamp < staleCutoffSec (the same SQL as db.ts getStaleTradesQuery). */
    staleTrades: PreflightStaleTrade[];
    /** chain_state.antirug_dry_run_started per asked chain (the same SQL as db.ts getAntirugDryRunStarted). */
    antirugDryRunStartedAt: Record<string, number | null>;
    /** trades rows still stamped chain 'mainnet' (what db.ts normalizeLegacyMainnetRows would rewrite). */
    legacyMainnetRows: number;
    /** A .bot-state.json in the working folder while the trades table is empty (what the JSON import would load). */
    legacyJsonPending: boolean;
}

export interface PreflightDbFactsOptions {
    /** Pending buys older than this unix second are stale (preflight passes now - STALE_WARN_SEC). */
    staleCutoffSec: number;
    /** The chains whose anti-rug dry-run start is read. */
    chains: readonly string[];
    /** Where the legacy .bot-state.json would be looked for (db.ts uses process.cwd()). */
    cwd?: string;
}

function tableExists(db: Database.Database, name: string): boolean {
    return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined;
}

function columnExists(db: Database.Database, table: string, column: string): boolean {
    return (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as Array<{ name: string }>).some((c) => c.name === column);
}

/**
 * Plan 24-14 Task 4 (AUD-DB-026, OD-74, D-54; D-51): everything the operator's preflight reads from
 * the database, without opening the database itself. The main file and its -wal and -journal
 * companions (when present) are copied into a probe folder beside the database (the same
 * `.csb-db-probe-<pid>-*` folder and leftover sweep as the boot's probe, D-51), only the copy is
 * opened (read-only), and the folder is removed in finally. The live file and its companions are
 * only read, so no pragma write, no user_version write, no migration and no -shm/-wal creation ever
 * reaches them. A missing or 0-byte file is reported as such (exists false) with no SQLite call.
 * Throws when the copy cannot be read (for example a copy torn by a live writer): the caller fails
 * closed.
 */
export function readPreflightDbFacts(dbPath: string, opts: PreflightDbFactsOptions): PreflightDbFacts {
    const empty: PreflightDbFacts = {
        exists: false,
        userVersion: null,
        schemaObjectCount: null,
        staleTrades: [],
        antirugDryRunStartedAt: Object.fromEntries(opts.chains.map((c) => [c, null])),
        legacyMainnetRows: 0,
        legacyJsonPending: false,
    };
    let st: fs.Stats;
    try {
        st = fs.statSync(dbPath);
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return empty;
        throw err;
    }
    if (st.size === 0) return { ...empty, exists: true };

    const dbDir = path.dirname(path.resolve(dbPath));
    sweepLeftoverProbes(dbDir);
    const dir = fs.mkdtempSync(path.join(dbDir, `${PROBE_PREFIX}${process.pid}-`));
    try {
        const copy = path.join(dir, 'probe.db');
        fs.copyFileSync(dbPath, copy);
        for (const suffix of ['-wal', '-journal']) {
            if (fs.existsSync(`${dbPath}${suffix}`)) fs.copyFileSync(`${dbPath}${suffix}`, `${copy}${suffix}`);
        }
        const db = new Database(copy, { readonly: true, fileMustExist: true, timeout: 5000 });
        try {
            const userVersion = db.pragma('user_version', { simple: true }) as number;
            const schemaObjectCount = (db.prepare('SELECT count(*) AS c FROM sqlite_master').get() as { c: number }).c;
            const facts: PreflightDbFacts = { ...empty, exists: true, userVersion, schemaObjectCount };
            if (tableExists(db, 'trades')) {
                facts.staleTrades = db
                    .prepare(`SELECT id, token, chain, timestamp FROM trades WHERE status = 'pending' AND action = 'buy' AND timestamp < ?`)
                    .all(opts.staleCutoffSec) as PreflightStaleTrade[];
                facts.legacyMainnetRows = (db.prepare(`SELECT COUNT(*) AS c FROM trades WHERE chain = 'mainnet'`).get() as { c: number }).c;
                const tradeCount = (db.prepare('SELECT COUNT(*) AS c FROM trades').get() as { c: number }).c;
                facts.legacyJsonPending = tradeCount === 0 && fs.existsSync(path.join(opts.cwd ?? process.cwd(), '.bot-state.json'));
            } else {
                facts.legacyJsonPending = fs.existsSync(path.join(opts.cwd ?? process.cwd(), '.bot-state.json'));
            }
            if (tableExists(db, 'chain_state') && columnExists(db, 'chain_state', 'antirug_dry_run_started')) {
                const q = db.prepare(`SELECT antirug_dry_run_started FROM chain_state WHERE chain = ?`);
                for (const chain of opts.chains) {
                    const row = q.get(chain) as { antirug_dry_run_started?: number | null } | undefined;
                    facts.antirugDryRunStartedAt[chain] = row?.antirug_dry_run_started ?? null;
                }
            }
            return facts;
        } finally {
            db.close();
        }
    } finally {
        try {
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        } catch {
            // A leftover probe copy stays beside the database, where the next probe's sweep removes it.
        }
    }
}
