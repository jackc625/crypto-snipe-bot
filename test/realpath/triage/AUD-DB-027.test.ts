// test/realpath/triage/AUD-DB-027.test.ts
// Phase 24 plan 24-25 Task 4 (D-120): AUD-DB-027 (24-REVIEW.md CR-02, S1).
//
// The finding: every Telegram send of src/utils/notifier.ts (sendTelegramAlert, sendCtxAlert) uses
// parse_mode "Markdown", Telegram's legacy Markdown, where an unmatched `_`, `*`, backtick or `[` is an
// unclosed entity, and Telegram answers such a message with HTTP 400 "can't parse entities". The catch
// only logs a warning, so the alert is lost. The alerts that tell the operator the bot stopped or a
// position has no anti-rug put the raw error text in the message, and an ethers v6 error message
// almost always holds a `code=` token with an underscore (CALL_EXCEPTION, UNKNOWN_ERROR, NETWORK_ERROR).
// No in-process test can see it: under Vitest the notifier refuses before axios.post.
//
// How (on the real mechanism): one railed child (spawnRailedChild, VITEST unset so the production send
// path runs, its own case ledger checked: rails started, only loopback connections, nothing denied)
// runs fixtures/notifierFailedAlert.ts in its markdown-400 mode from a throwaway working folder. Its
// loopback server stands in for Telegram's sendMessage and answers as Telegram does for legacy
// Markdown (400 to a Markdown text with an unclosed entity, 200 otherwise). The child sends one
// sendTelegramAlert (the BOT STOPPED alert's shape) and one sendCtxAlert (the ANTI-RUG NOT ARMED
// alert's shape), each holding a raw ethers error.
//   - markdown-alert-lost: correct: both alerts are delivered, with their full text. Observed before
//     the fix: both were refused (HTTP 400) and none was delivered; the notifier only logged "Telegram
//     alert error". Since the fix the notifier resends a text Telegram refused as Markdown (HTTP 400)
//     once as plain text, and the bot escapes raw error text in its alerts (escapeTelegramMarkdown).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { must } from '../../helpers/must.ts';

// One railed node child (headroom for a loaded machine).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'notifierFailedAlert.ts');
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
/** A sentinel of the real bot-token shape. */
const SENTINEL_TOKEN = '7012345678:AAH-SENTINELtoken_0123456789abcdefXYZ';

function tempFolder(label: string): string {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `csb-aud-db-027-${label}-`)));
    harnessState().disposers.push(async () => {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });
    return dir;
}

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-db027-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => {
        fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true });
    });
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
    return `status ${String(r.status)}\nstdout (tail):\n${r.stdout.slice(-3000)}\nstderr (tail):\n${r.stderr.slice(-2000)}`;
}

describe('AUD-DB-027: a Markdown alert holding a raw error is refused by Telegram and lost', () => {
    it(
        'markdown-alert-lost: Telegram answers 400 to both alerts holding code=CALL_EXCEPTION / UNKNOWN_ERROR, and neither is delivered',
        { timeout: TEST_TIMEOUT_MS },
        (ctx) => {
            const cwd = tempFolder('cwd');
            const ledgerRunId = newCaseId('markdown');
            const run = spawnRailedChild(process.execPath, [FIXTURE, 'markdown-400'], {
                cwd,
                withVitestEnv: false,
                envOverrides: { TELEGRAM_BOT_TOKEN: SENTINEL_TOKEN, TELEGRAM_CHAT_ID: '1' },
                ledgerRunId,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            onTestFailed(() => {
                console.error(`[AUD-DB-027] ${describeRun(run)}`);
            });
            // The path check (AC-09): the child sent both alerts to the stand-in server and ended cleanly.
            expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
            expect(run.status, 'the child exited 0').toBe(0);
            const done = run.stdout.split(/\r?\n/).find((l) => l.startsWith('ALERTS_DONE '));
            expect(done, 'the child printed ALERTS_DONE').toBeDefined();
            const out = JSON.parse(must(done, 'done').slice('ALERTS_DONE '.length)) as {
                requests: number;
                refused: number;
                sent: string[];
                delivered: string[];
            };
            expect(out.sent).toHaveLength(2);
            expect(out.refused, 'the stand-in server refused the Markdown sends').toBeGreaterThanOrEqual(1);
            expectRailedLoopbackOnly(ledgerRunId);

            // closes-finding: AUD-DB-027
            fixedBug(ctx, 'AUD-DB-027', {
                claim: 'markdown-alert-lost',
                correct: { delivered: out.sent },
                actual: { delivered: out.delivered },
            });
        },
    );
});
