// test/realpath/secretRedaction.test.ts
// Phase 24 plan 24-14 Task 2 (R13, AC-66, AC-67; D-50, OD-57; AUD-DB-009, AUD-DB-010): no API key
// and no bot token reaches a log line, a Telegram body or an err field on the operator's preflight
// path, in any encoding.
//
// Every case runs railed children (spawnRailedChild, VITEST unset so the production notifier and
// database branches run; each child's own ledger checked: rails started, only loopback
// connections, nothing denied) of fixtures/preflightRpcFailure.ts on throwaway folders and a temp
// up-to-date database. The stand-in RPC answers HTTP 500 to everything, so every RPC check fails
// with ethers' HTTP-level error (whose message quotes the request URL); the stand-in Telegram API
// answers 500, so every preflight alert fails too and the notifier logs the failure (AC-66 "a failed
// alert and a failed preflight RPC check"). The bot token is a sentinel of the real shape.
//
// AC-66: the sentinel key as a path segment, a query parameter value, URL userinfo, and a
// percent-encoded segment; for each, both the operator CLI (scripts/preflight.ts) and the boot path
// (preflight()) run, and neither the key (raw, percent-encoded, decoded) nor the token (raw or
// percent-encoded) appears in any output line (which holds every log line and every err field) or
// any Telegram body.
// AC-67: with Telegram unset the CLI still prints the failing-key list and makes no Telegram request;
// an RPC URL with no key goes through the same redaction without error.
//
// RED runs (before the AUD-DB-010 fix, recorded in the plan SUMMARY): the four AC-66 cases fail on
// their key/token assertions; the two AC-67 cases pass before and after (regression guards).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../rails/spawnRailedChild';
import {
    describeRun,
    expectRailedLoopbackOnly,
    newCaseId,
    outputLines,
    readCaseLedger,
    seedDatabase,
    tempFolder,
    TS_NODE_BIN,
} from './triage/fixtures/childCase';

// Two railed children per case (headroom for a loaded machine; measured times in the SUMMARY).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 240_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'preflightRpcFailure.ts');
const TOKEN = '7012345678:AAH-SENTINELtoken_0123456789abcdefXYZ';

interface StandIns {
    rpcRequests: number;
    telegramBodies: Array<{ text?: string } | string>;
}

interface ModeRun {
    run: CliResult;
    standIns: StandIns;
    lines: string[];
    texts: string[];
    ledgerRunId: string;
}

function runMode(mode: 'cli' | 'boot', template: string, envOverrides: Record<string, string> = {}): ModeRun {
    const cwd = tempFolder(`redact-${mode}-cwd`);
    const dbFile = seedDatabase(tempFolder(`redact-${mode}-db`));
    const ledgerRunId = newCaseId(`redact-${mode}`);
    const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE, mode, template, '500'], {
        cwd,
        withVitestEnv: false,
        envOverrides: { ENABLED_CHAINS: 'eth', DB_PATH: dbFile, TELEGRAM_BOT_TOKEN: TOKEN, ...envOverrides },
        ledgerRunId,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    onTestFailed(() => {
        console.error(`[secretRedaction ${mode} ${template}] ${describeRun(run)}`);
    });
    expect(run.stdout, `${mode}: the fixture reported no setup error`).not.toContain('FIXTURE_SETUP_ERROR');
    const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('STANDINS '));
    expect(line, `${mode}: the child printed STANDINS`).toBeDefined();
    expectRailedLoopbackOnly(ledgerRunId);
    const standIns = JSON.parse(line!.slice('STANDINS '.length)) as StandIns;
    const texts = standIns.telegramBodies.map((b) => (typeof b === 'string' ? b : JSON.stringify(b)));
    return { run, standIns, lines: outputLines(run).filter((l) => !l.startsWith('STANDINS ')), texts, ledgerRunId };
}

/** Every spelling of a sentinel that must not appear. */
function spellings(...values: string[]): string[] {
    const out = new Set<string>();
    for (const v of values) {
        out.add(v);
        out.add(encodeURIComponent(v));
        try {
            out.add(decodeURIComponent(v));
        } catch {
            // not percent-encoded
        }
    }
    return [...out];
}

function leaks(texts: string[], forbidden: string[]): string[] {
    return texts.filter((t) => forbidden.some((f) => t.toLowerCase().includes(f.toLowerCase())));
}

const ENCODINGS: Array<{ name: string; template: string; key: string; extra?: string[] }> = [
    { name: 'path segment', template: 'http://127.0.0.1:{PORT}/v2/SENTINELKEY123', key: 'SENTINELKEY123' },
    { name: 'query parameter', template: 'http://127.0.0.1:{PORT}/rpc?apikey=SENTINELKEY123&network=mainnet', key: 'SENTINELKEY123' },
    { name: 'URL userinfo', template: 'http://keyuser:SENTINELKEY123@127.0.0.1:{PORT}/', key: 'SENTINELKEY123', extra: ['keyuser'] },
    { name: 'percent-encoded segment', template: 'http://127.0.0.1:{PORT}/v3/SENTINEL%2FKEY123', key: 'SENTINEL%2FKEY123' },
];

describe('R13 secret redaction on the operator preflight path (AC-66, AC-67)', () => {
    for (const enc of ENCODINGS) {
        it(`AC-66 ${enc.name}: a failed preflight RPC check and a failed alert leak neither the key nor the bot token`, { timeout: TEST_TIMEOUT_MS }, () => {
            const forbidden = spellings(enc.key, TOKEN, ...(enc.extra ?? []));
            const cli = runMode('cli', enc.template);
            const boot = runMode('boot', enc.template);
            // The path checks: both failed on the RPC checks after asking the stand-in RPC; the boot
            // path's alerts reached the stand-in Telegram API, which refused them, and the notifier
            // logged each refusal (the failed-alert path of AC-66).
            expect(cli.run.status, 'the CLI exited 1').toBe(1);
            expect(cli.run.stdout).toContain('FAIL rpc-chainid');
            expect(cli.standIns.rpcRequests).toBeGreaterThan(0);
            expect(boot.run.status, 'the boot preflight exited 1').toBe(1);
            expect(boot.standIns.rpcRequests).toBeGreaterThan(0);
            expect(
                boot.texts.some((t) => t.includes('PREFLIGHT FATAL') && t.includes('rpc-chainid')),
                'the RPC failure was alerted',
            ).toBe(true);
            expect(boot.lines.filter((l) => l.includes('Telegram alert error')).length, 'each refused alert was logged').toBe(
                boot.standIns.telegramBodies.length,
            );

            expect(leaks(cli.lines, forbidden), 'CLI output lines (log lines and their err fields)').toEqual([]);
            expect(leaks(boot.lines, forbidden), 'boot output lines (log lines and their err fields)').toEqual([]);
            expect(leaks(boot.texts, forbidden), 'Telegram bodies').toEqual([]);
            // The err fields on their own (every JSON log line's err, details.err and reason).
            const errFields = boot.lines
                .concat(cli.lines)
                .filter((l) => l.startsWith('{'))
                .map((l) => JSON.parse(l) as { err?: unknown; reason?: unknown; details?: { err?: unknown } })
                .flatMap((o) => [o.err, o.reason, o.details?.err].filter((x) => x !== undefined).map((x) => JSON.stringify(x)));
            expect(errFields.length, 'the failures carried err or reason fields').toBeGreaterThan(0);
            expect(leaks(errFields, forbidden)).toEqual([]);
        });
    }

    it('AC-67 Telegram unset: the CLI still prints the failing-key list and makes no Telegram request', { timeout: TEST_TIMEOUT_MS }, () => {
        const cli = runMode('cli', 'http://127.0.0.1:{PORT}/v2/SENTINELKEY123', { TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' });
        expect(cli.run.status, 'the CLI exited 1').toBe(1);
        const all = cli.lines.join('\n');
        expect(all, 'the failing-key list names the unset Telegram keys').toContain('TELEGRAM_BOT_TOKEN');
        expect(all).toContain('TELEGRAM_CHAT_ID');
        expect(cli.standIns.telegramBodies, 'no Telegram request').toEqual([]);
        expect(readCaseLedger(cli.ledgerRunId).filter((e) => e.kind === 'net-allow' && e.target?.class === 'telegram')).toEqual([]);
        expect(leaks(cli.lines, spellings('SENTINELKEY123'))).toEqual([]);
    });

    it('AC-67 keyless RPC URL: the failure goes through the same redaction without error', { timeout: TEST_TIMEOUT_MS }, () => {
        const cli = runMode('cli', 'http://127.0.0.1:{PORT}');
        // A crash in the redaction would end the CLI with exit 2 ('Preflight CLI crashed').
        expect(cli.run.status, 'the CLI exited 1, not 2').toBe(1);
        expect(cli.run.stdout).toContain('FAIL rpc-chainid: RPC unreachable');
        expect(cli.run.stdout).not.toContain('Preflight CLI crashed');
        expect(cli.standIns.telegramBodies).toEqual([]);
    });
});
