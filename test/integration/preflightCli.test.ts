// Phase 20 / Plan 20-05 / OPS-LIVE-10 — `npm run preflight` operator CLI tests.
//
// scripts/preflight.ts runs preflightDryRun(registry) from Plan 20-02 and decides
// its own exit code from the result list. Contract:
//   - exit 0  when every check.passed === true
//   - exit 1  when ≥1 check.passed === false (any FATAL)
//   - exit 2  on uncaught throw
//   - Does NOT spawn startMultiChainBot (OPS-LIVE-10 hard requirement)
//
// Phase 28 plan 28-25 (TEST-06; AUD-TESTI-014): every case runs the real CLI as a railed child
// (test/rails/spawnRailedChild.ts: the sentinel test env, never the parent env, every RPC on 127.0.0.1:1)
// on a temporary database the real migrations built (DB_PATH), and asserts the lines the CLI prints for
// the checks it ran:
//   * the sentinel env: the ETH RPC refuses, so the CLI prints FAIL rpc-chainid and its failed total, and
//     exits 1;
//   * a reachable stand-in RPC on loopback that answers the chain id, a fresh block and a funded wallet,
//     and 0x for every getCode: PASS rpc-chainid, then FAIL honeypot-checker-code naming the address the
//     CLI asked the stand-in for;
//   * neither run prints a bot-startup line, and a run's loaded modules (recorded at exit by
//     test/integration/fixtures/loadedModulesProbe.ts) never include the module that exports
//     startMultiChainBot (plan 23-31, CHAR-06; the module is found by the symbol it exports, not by its
//     file name, and no source file is read as text).
// Before 28-25 the header promised mocked unit tests of the exit-code branch that did not exist, and the
// checker case accepted any failure line from an unreachable RPC (AUD-TESTI-014).
//
// Nothing here is mocked.

import { afterEach, describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { spawnRailedChild, spawnRailedChildAsync, type CliResult } from '../rails/spawnRailedChild.ts';
import { migrateSchema } from '../../src/infra/db/dbSchema.ts';
import { must } from '../helpers/must.ts';

const PROBE = 'test/integration/fixtures/loadedModulesProbe.ts';
const CHILD_TIMEOUT_MS = 110_000;
const tempDirs: string[] = [];

afterEach(() => {
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

interface LoadRecord {
    loaded: { file: string; exports: string[] }[];
}

function tempDir(label: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `csb-preflight-${label}-`));
    tempDirs.push(dir);
    return dir;
}

/** A database the real migrations built, checkpointed and closed (the CLI reads it through a probe copy). */
function tempDatabase(): string {
    const file = path.join(tempDir('db'), 'bot.db');
    const db = new Database(file);
    try {
        db.pragma('journal_mode = WAL');
        migrateSchema(db);
        db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
        db.close();
    }
    return file;
}

/** The text of every line the CLI printed: a JSON log line's msg, or the line itself. */
function printed(r: CliResult): string[] {
    return `${r.stdout}\n${r.stderr}`
        .split(/\r?\n/)
        .filter((l) => l.trim() !== '')
        .map((l) => {
            if (!l.startsWith('{')) return l;
            const msg = (JSON.parse(l) as { msg?: unknown }).msg;
            return typeof msg === 'string' ? msg : l;
        });
}

const STARTUP_LINE = /Starting multi-chain bot|Multi-chain bot fully started/;

/** The last ETH block a stand-in answers, a moment old (rpc-block-age allows the chain's tolerance). */
function freshBlock(): Record<string, unknown> {
    const hex = (n: number | bigint): string => `0x${n.toString(16)}`;
    return {
        number: hex(21_000_000),
        hash: `0x${'11'.repeat(32)}`,
        parentHash: `0x${'22'.repeat(32)}`,
        timestamp: hex(Math.floor(Date.now() / 1000) - 2),
        nonce: '0x0000000000000000',
        difficulty: '0x0',
        gasLimit: hex(30_000_000),
        gasUsed: hex(0),
        miner: `0x${'00'.repeat(20)}`,
        extraData: '0x',
        baseFeePerGas: hex(10_000_000_000),
        transactions: [],
    };
}

interface StandInRpc {
    url: string;
    getCodeOf: string[];
    close(): Promise<void>;
}

/** A loopback JSON-RPC stand-in for ETH: chain id 1, a fresh block, 10 ETH for any balance, 0x for any code. */
async function standInRpc(): Promise<StandInRpc> {
    const getCodeOf: string[] = [];
    const answer = (req: { id?: unknown; method?: unknown; params?: unknown }): Record<string, unknown> => {
        const params = Array.isArray(req.params) ? (req.params as unknown[]) : [];
        const ok = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id: req.id, result });
        switch (req.method) {
            case 'eth_chainId':
                return ok('0x1');
            case 'net_version':
                return ok('1');
            case 'eth_blockNumber':
                return ok(`0x${(21_000_000).toString(16)}`);
            case 'eth_getBlockByNumber':
                return ok(freshBlock());
            case 'eth_getBalance':
                return ok(`0x${(10n * 10n ** 18n).toString(16)}`);
            case 'eth_getCode':
                getCodeOf.push(String(params[0]).toLowerCase());
                return ok('0x');
            default:
                return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `stand-in: ${String(req.method)} not answered` } };
        }
    };
    const srv = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => (body += c.toString('utf8')));
        req.on('end', () => {
            const parsed = JSON.parse(body) as unknown;
            const reply = Array.isArray(parsed) ? parsed.map((r) => answer(r as Record<string, unknown>)) : answer(parsed as Record<string, unknown>);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(reply));
        });
    });
    await new Promise<void>((resolve) =>
        srv.listen(0, '127.0.0.1', () => {
            resolve();
        }),
    );
    const { port } = srv.address() as net.AddressInfo;
    return {
        url: `http://127.0.0.1:${port}`,
        getCodeOf,
        close: () =>
            new Promise<void>((resolve) =>
                srv.close(() => {
                    resolve();
                }),
            ),
    };
}

/** Run the CLI as a railed child while this process keeps serving (a stand-in RPC answers it). */
function runPreflightAsync(envOverrides: Record<string, string>): Promise<CliResult> {
    const child = spawnRailedChildAsync(process.execPath, ['scripts/preflight.ts'], { envOverrides, timeoutMs: CHILD_TIMEOUT_MS });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    return new Promise((resolve) =>
        child.once('close', (status) => {
            resolve({ status, stdout, stderr });
        }),
    );
}

// Each subprocess test starts the real CLI (11-13 s under the full parallel run, 110 s kill limit per child).
describe('npm run preflight CLI (OPS-LIVE-10)', { timeout: 150_000 }, () => {
    it('on the sentinel env the ETH RPC refuses: FAIL rpc-chainid, the failed total, exit 1, and no bot-startup line', () => {
        const r = spawnRailedChild(process.execPath, ['scripts/preflight.ts'], {
            envOverrides: { ENABLED_CHAINS: 'eth', DB_PATH: tempDatabase() },
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        const lines = printed(r);
        expect(r.status, lines.join('\n')).toBe(1);
        expect(lines).toContain('--- SETTINGS --- every setting is valid');
        expect(lines).toContain('--- ETH ---');
        expect(lines.filter((l) => l.startsWith('  FAIL rpc-chainid: '))).toHaveLength(1);
        expect(lines.filter((l) => /^Preflight failed: \d+ of \d+ checks failed$/.test(l))).toHaveLength(1);
        expect(lines.filter((l) => STARTUP_LINE.test(l))).toEqual([]);
    });

    it('with a reachable stand-in RPC whose getCode answers 0x: PASS rpc-chainid, then FAIL honeypot-checker-code naming the address it asked for, exit 1, and no bot-startup line', async () => {
        const rpc = await standInRpc();
        try {
            const r = await runPreflightAsync({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: rpc.url, DB_PATH: tempDatabase() });
            const lines = printed(r);
            expect(r.status, lines.join('\n')).toBe(1);
            expect(lines).toContain('  PASS rpc-chainid');
            const checker = lines.filter((l) => l.startsWith('  FAIL honeypot-checker-code: '));
            expect(checker, lines.join('\n')).toHaveLength(1);
            const named = /^ {2}FAIL honeypot-checker-code: HoneypotChecker has no code at (0x[0-9a-fA-F]{40}) \(EOA \/ undeployed\)/.exec(
                must(checker[0], 'the checker line'),
            );
            expect(named, must(checker[0], 'the checker line')).not.toBeNull();
            expect(rpc.getCodeOf).toContain(must(named?.[1], 'the address').toLowerCase());
            expect(lines.filter((l) => STARTUP_LINE.test(l))).toEqual([]);
        } finally {
            await rpc.close();
        }
    });

    // Plan 23-31 (CHAR-06): this test was "Static OPS-LIVE-10 invariant: scripts/preflight.ts does
    // not import bot.ts / invoke startMultiChainBot", a read of the script's text. The bot can only
    // start through startMultiChainBot, which exists only once its module is loaded, so a run that
    // never loads that module can never start the bot, whichever file the module lives in.
    it('OPS-LIVE-10 invariant: a real run of scripts/preflight.ts never loads the module that exports startMultiChainBot', () => {
        const out = path.join(tempDir('load'), 'loaded.json');
        const r = spawnRailedChild(process.execPath, [PROBE, out, 'scripts/preflight.ts', '--run'], {
            envOverrides: { DB_PATH: tempDatabase() },
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        const output = r.stdout + r.stderr;

        // The CLI ran its checks to its own end: 1, a FATAL check (every RPC of the sentinel env refuses).
        expect(r.status, output).toBe(1);
        expect(fs.existsSync(out), `no load record was written: ${output}`).toBe(true);
        const record = JSON.parse(fs.readFileSync(out, 'utf8')) as LoadRecord;
        // The record covers the real run: the preflight checks themselves were loaded ...
        expect(
            record.loaded.some((m) => m.exports.includes('preflightDryRun')),
            JSON.stringify(record.loaded.map((m) => m.file)),
        ).toBe(true);
        // ... and nothing that can start the bot was.
        expect(record.loaded.filter((m) => m.exports.includes('startMultiChainBot')).map((m) => m.file)).toEqual([]);
    });
});
