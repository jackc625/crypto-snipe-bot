// test/realpath/triage/AUD-DB-010.test.ts
// Phase 24 plan 24-14 Task 2 (R13, D-50, OD-57; AC-66): AUD-DB-010, a failed preflight RPC check
// puts the RPC URL, with its API key, into the fatal log and the Telegram message. Every preflight
// check that wraps an RPC error builds its reason from the ethers error message, and for an
// HTTP-level RPC error that message ends with info={ "requestUrl": "<the RPC URL>", ... }.
//
// Setup: two railed children (spawnRailedChild, VITEST unset so the production notifier and
// database branches run, each with its own case ledger: rails started, only loopback connections,
// nothing denied) run fixtures/preflightRpcFailure.ts from throwaway working folders, with
// ENABLED_CHAINS=eth and ETH_RPC_URL=http://127.0.0.1:<port>/v2/SENTINELKEY123, a loopback stand-in
// RPC that answers HTTP 500 to everything (a provider refusing), and DB_PATH a temp up-to-date
// database. One child runs the operator CLI (scripts/preflight.ts, `npm run preflight`); the other
// runs preflight(), the path the bot's boot runs, which also sends one Telegram alert per failure to
// a loopback stand-in for the Telegram API (answering 200, recording each body).
//
// Correct: the key appears (raw or percent-encoded) in no output line of either child and in no
// Telegram body. Observed before the fix: 4 CLI FAIL lines, 5 boot fatal lines and 4 Telegram
// alerts carried it. Fixed by Phase 24 plan 24-14 (OD-57, D-50): every preflight reason and detail
// built from an error passes through redactText (src/utils/redact.ts) before it is stored.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { describeRun, expectRailedLoopbackOnly, newCaseId, outputLines, seedDatabase, tempFolder } from './fixtures/childCase.ts';
import { must } from '../../helpers/must.ts';

// Two railed node children that load the preflight graph (headroom for a loaded machine;
// measured times in the SUMMARY).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 240_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'preflightRpcFailure.ts');
const KEY = 'SENTINELKEY123';

interface StandIns {
    rpcRequests: number;
    telegramBodies: Array<{ text?: string } | string>;
}

function runMode(mode: 'cli' | 'boot'): { run: CliResult; standIns: StandIns } {
    const cwd = tempFolder(`db010-${mode}-cwd`);
    const dbFile = seedDatabase(tempFolder(`db010-${mode}-db`));
    const ledgerRunId = newCaseId(`db010-${mode}`);
    const run = spawnRailedChild(process.execPath, [FIXTURE, mode, `http://127.0.0.1:{PORT}/v2/${KEY}`, '200'], {
        cwd,
        withVitestEnv: false,
        envOverrides: { ENABLED_CHAINS: 'eth', DB_PATH: dbFile },
        ledgerRunId,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    onTestFailed(() => {
        console.error(`[AUD-DB-010 ${mode}] ${describeRun(run)}`);
    });
    expect(run.stdout, `${mode}: the fixture reported no setup error`).not.toContain('FIXTURE_SETUP_ERROR');
    const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('STANDINS '));
    expect(line, `${mode}: the child printed STANDINS`).toBeDefined();
    expectRailedLoopbackOnly(ledgerRunId);
    return { run, standIns: JSON.parse(must(line, 'line').slice('STANDINS '.length)) as StandIns };
}

const holdsKey = (s: string): boolean => s.includes(KEY) || s.includes(encodeURIComponent(KEY));

describe('AUD-DB-010: a failed preflight RPC check leaks the RPC URL and its key', () => {
    it(
        'rpc-key-in-preflight-failure: neither the CLI nor the boot preflight prints the key, and no Telegram alert carries it',
        { timeout: TEST_TIMEOUT_MS },
        (ctx) => {
            const cli = runMode('cli');
            const boot = runMode('boot');
            // The path checks (AC-09): both children failed preflight on the RPC checks, after asking the
            // stand-in RPC; the boot path alerted through the stand-in Telegram API.
            expect(cli.run.status, 'the CLI exited 1 (a FATAL check)').toBe(1);
            expect(cli.run.stdout, 'the CLI printed the failing RPC check').toContain('FAIL rpc-chainid');
            expect(cli.standIns.rpcRequests, 'the CLI asked the stand-in RPC').toBeGreaterThan(0);
            expect(cli.standIns.telegramBodies, 'the CLI sends no Telegram message').toEqual([]);
            expect(boot.run.status, 'the boot preflight exited 1').toBe(1);
            expect(boot.standIns.rpcRequests, 'the boot preflight asked the stand-in RPC').toBeGreaterThan(0);
            const texts = boot.standIns.telegramBodies.map((b) => (typeof b === 'string' ? b : (b.text ?? '')));
            expect(
                texts.some((t) => t.includes('PREFLIGHT FATAL') && t.includes('rpc-chainid')),
                'the boot preflight alerted the RPC failure',
            ).toBe(true);

            const seen = {
                cliLinesWithKey: outputLines(cli.run).filter(holdsKey).length,
                bootLinesWithKey: outputLines(boot.run).filter(holdsKey).length,
                telegramBodiesWithKey: texts.filter(holdsKey).length,
            };
            // closes-finding: AUD-DB-010
            fixedBug(ctx, 'AUD-DB-010', {
                claim: 'rpc-key-in-preflight-failure',
                correct: { cliLinesWithKey: 0, bootLinesWithKey: 0, telegramBodiesWithKey: 0 },
                actual: seen,
            });
            // What the failing check still says (was: the whole ethers message with info.requestUrl and the key).
            expect(cli.run.stdout).toContain('FAIL rpc-chainid: RPC unreachable');
            expect(cli.run.stdout).toContain('http://127.0.0.1:');
        },
    );
});
