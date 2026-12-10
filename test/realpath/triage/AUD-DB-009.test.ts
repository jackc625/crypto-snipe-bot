// test/realpath/triage/AUD-DB-009.test.ts
// Phase 24 plan 24-14 Task 1 (R13, D-50, OD-57; AC-66): AUD-DB-009, the Telegram bot token is
// written to the logs on every failed alert. The token is part of the request URL
// (https://api.telegram.org/bot<token>/sendMessage), and src/utils/notifier.ts logs the whole axios
// error as `err`; pino serialises its enumerable fields, and err.config.url carries the URL.
//
// Setup: one railed child (spawnRailedChild, VITEST unset so the production send path runs, its own
// case ledger checked: rails started, only loopback connections, nothing denied) runs
// fixtures/notifierFailedAlert.ts from a throwaway working folder, with a sentinel bot token of the
// real shape (<digits>:<35 characters>) through envOverrides. A loopback server stands in for the
// Telegram API and answers both alerts (sendTelegramAlert and sendCtxAlert) with HTTP 500. The real
// logger writes JSON lines to the child's stdout; the test reads every stdout and stderr line.
//
// Correct: both failures are still logged (the path is reached), and no line holds the sentinel
// token, raw or percent-encoded. Observed before the fix: both failure lines held it (inside
// err.config.url). Fixed by Phase 24 plan 24-14 (OD-57, D-50): the failure log carries only
// { op: 'notifier.telegram.failed', status, code, message } with the message redacted.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { harnessState } from '../harness/chain';
import { fixedBug } from '../harness/fixedBug';

// One railed child that loads ts-node (headroom for a loaded machine; measured times in the SUMMARY).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'notifierFailedAlert.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

/** A sentinel of the real bot-token shape; the ':' makes its percent-encoded form differ. */
const SENTINEL_TOKEN = '7012345678:AAH-SENTINELtoken_0123456789abcdefXYZ';

function tempFolder(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-aud-db-009-${label}-`)));
    harnessState().disposers.push(async () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
    return dir;
}

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-db009-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

/** The child's own rail ledger: the rails started, every connection was loopback, nothing was denied. */
function expectRailedLoopbackOnly(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: Array<{ kind: string; target?: { class?: string } }> = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
            if (line.trim() !== '') entries.push(JSON.parse(line) as { kind: string });
    }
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

function describeRun(r: CliResult): string {
    return `status ${r.status}\nstdout (tail):\n${r.stdout.slice(-3000)}\nstderr (tail):\n${r.stderr.slice(-2000)}`;
}

describe('AUD-DB-009: a failed Telegram alert writes the bot token to the logs', () => {
    it(
        'token-logged-on-failed-alert: both failed alerts are logged and no log line holds the token (raw or percent-encoded)',
        { timeout: TEST_TIMEOUT_MS },
        (ctx) => {
            const cwd = tempFolder('cwd');
            const ledgerRunId = newCaseId('alert');
            const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE], {
                cwd,
                withVitestEnv: false,
                envOverrides: { TELEGRAM_BOT_TOKEN: SENTINEL_TOKEN, TELEGRAM_CHAT_ID: '1' },
                ledgerRunId,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            onTestFailed(() => {
                console.error(`[AUD-DB-009] ${describeRun(run)}`);
            });
            // The path check (AC-09): the child sent both alerts to the stand-in server and ended cleanly.
            expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
            expect(run.status, 'the child exited 0').toBe(0);
            const done = run.stdout.split(/\r?\n/).find((l) => l.startsWith('ALERTS_DONE '));
            expect(done, 'the child printed ALERTS_DONE').toBeDefined();
            expect(JSON.parse(done!.slice('ALERTS_DONE '.length)), 'both alerts reached the stand-in Telegram server').toEqual({ requests: 2 });
            expectRailedLoopbackOnly(ledgerRunId);

            const lines = `${run.stdout}\n${run.stderr}`.split(/\r?\n/).filter((l) => l.trim() !== '');
            const encoded = encodeURIComponent(SENTINEL_TOKEN);
            const seen = {
                alertFailureLines: lines.filter((l) => l.includes('Telegram alert error')).length,
                linesWithToken: lines.filter((l) => l.includes(SENTINEL_TOKEN) || l.includes(encoded)).length,
            };
            // closes-finding: AUD-DB-009
            fixedBug(ctx, 'AUD-DB-009', {
                claim: 'token-logged-on-failed-alert',
                correct: { alertFailureLines: 2, linesWithToken: 0 },
                actual: seen,
            });
            // What each failure line carries instead (was: the whole axios error as err, holding the token).
            const failures = lines.filter((l) => l.includes('Telegram alert error')).map((l) => JSON.parse(l) as Record<string, unknown>);
            for (const f of failures) {
                expect(f.op).toBe('notifier.telegram.failed');
                expect(f.status).toBe(500);
                expect(typeof f.message).toBe('string');
                // err is the plain { code, message } summary, never the axios error (no config, request or response).
                const err = f.err as Record<string, unknown>;
                expect(err.message).toBe(f.message);
                expect(err.config, 'no request config is logged').toBeUndefined();
                expect(err.request, 'no request is logged').toBeUndefined();
                expect(err.response, 'no response is logged').toBeUndefined();
            }
        },
    );
});
