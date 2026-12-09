// test/realpath/triage/fixtures/childCase.ts
// Phase 24 plan 24-14: shared helpers for the triage tests that run one railed child per case on
// throwaway folders (AUD-DB-010, AUD-DB-026, secretRedaction, preflightKeys). Nothing here mocks
// anything or opens data/; every folder is under the OS temp folder and removed by the harness's
// disposers after the test (harness/setup.ts runs them).

import { expect } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { REPO_ROOT, type CliResult } from '../../../rails/spawnRailedChild';
import { migrateSchema } from '../../../../src/utils/dbSchema';
import { harnessState } from '../../harness/chain';

export const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
export const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

/** A fresh folder under the OS temp folder, removed after the test. */
export function tempFolder(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-24-14-${label}-`)));
    harnessState().disposers.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    return dir;
}

let caseCounter = 0;
/** A per-case rail ledger run id (removed after the test). */
export function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-2414-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

export interface LedgerEntry {
    kind: string;
    target?: { host?: string; class?: string };
}

export function readCaseLedger(runId: string): LedgerEntry[] {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
    }
    return entries;
}

/** The child's own rail ledger: the rails started, every connection was loopback, nothing was denied. */
export function expectRailedLoopbackOnly(runId: string): void {
    const entries = readCaseLedger(runId);
    expect(
        entries.some((e) => e.kind === 'worker-start'),
        'the child ran with the rails',
    ).toBe(true);
    expect(
        entries.filter((e) => e.kind === 'net-allow' && e.target?.class !== 'loopback'),
        'only loopback connections',
    ).toEqual([]);
    expect(
        entries.filter((e) => /deny|blocked|tripwire/.test(e.kind)),
        'nothing denied',
    ).toEqual([]);
}

/** The tail of a child's output, for onTestFailed. */
export function describeRun(r: CliResult): string {
    return `status ${r.status}\nstdout (tail):\n${r.stdout.slice(-4000)}\nstderr (tail):\n${r.stderr.slice(-2000)}`;
}

/** Non-empty output lines of a child, stdout then stderr. */
export function outputLines(r: CliResult): string[] {
    return `${r.stdout}\n${r.stderr}`.split(/\r?\n/).filter((l) => l.trim() !== '');
}

/**
 * A real database built by the real migrations up to `version` (default: the current one), in WAL
 * mode, checkpointed into the main file, closed, with its -wal and -shm removed. `seed` runs on the
 * open connection before the checkpoint (rows a case needs).
 */
export function seedDatabase(dir: string, opts: { seed?: (db: Database.Database) => void; olderVersion?: number } = {}): string {
    const file = path.join(dir, 'bot.db');
    const setup = new Database(file);
    try {
        setup.pragma('journal_mode = WAL');
        migrateSchema(setup);
        opts.seed?.(setup);
        if (opts.olderVersion !== undefined) setup.pragma(`user_version = ${opts.olderVersion}`);
        setup.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        setup.close();
    }
    for (const suffix of ['-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
    return file;
}

/** One SHA-256 over the main file's bytes followed by the -wal file's bytes (absent or empty adds nothing). */
export function mainPlusWalHash(file: string): string {
    const h = createHash('sha256');
    h.update(fs.readFileSync(file));
    if (fs.existsSync(`${file}-wal`)) h.update(fs.readFileSync(`${file}-wal`));
    return h.digest('hex');
}
