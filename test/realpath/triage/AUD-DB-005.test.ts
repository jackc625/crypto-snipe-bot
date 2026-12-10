// test/realpath/triage/AUD-DB-005.test.ts
// Phase 23 plan 23-13 Task 3 (AUDIT-02, D-07, D-08): AUD-DB-005 (S3, RC-23), LOG_LEVEL in .env is
// never applied.
//
// The finding (as registered in Phase 23): src/config.ts imported the logger (src/utils/logger.ts,
// which creates its pino logger with process.env.LOG_LEVEL || 'info' when it is first imported) one
// line before it loaded .env, and src/bot.ts imports the logger before config. So a LOG_LEVEL set in
// .env reached process.env only after the logger had already read it.
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5; D-03, Phase 24 D-53): .env now loads once, as each entry
// point's first import, through the shared loader. To keep this behavior until Phase 29, src/main.ts
// imports the variant that holds LOG_LEVEL back (src/env/loadLegacyLogOrder.ts): every other key
// loads before the logger, but a LOG_LEVEL set only in .env still never reaches process.env or the
// logger. The claim and its values are unchanged.
//
// How (review concern Codex 23-13 HIGH: with VITEST set the env load is skipped, so a railed child
// that keeps it proves nothing about production): fixtures/logLevelOrder.ts runs as a railed child
// with VITEST unset (withVitestEnv: false, the form test/unit/rails/dotenvSrcSkip.test.ts case (f)
// already runs), from a throwaway working folder holding an inert .env that sets LOG_LEVEL=debug and
// one probe key. Its first statement deletes LOG_LEVEL (the sentinel env sets it, and a shell value
// always wins over the file), then it imports, in the bot's order, the legacy-log-order env entry
// module, src/utils/logger and src/config. Before the marker the test requires vitest false and the
// file loaded (its probe key reached process.env, envFileLoaded), so the proof cannot pass in test
// mode or with no file loaded; it also requires LOG_LEVEL to stay out of process.env (the hold-back).
//   Correct:  { loggerLevel: 'debug' }, the .env value applied to the logger.
//   Observed: { loggerLevel: 'info' }, the default, because the .env value never reaches the logger.
// The child's own case ledger is checked: the rails started, no network use, nothing denied.
//
// Phase 29 reading (card OD-10): dropping the LOG_LEVEL hold-back (src/main.ts importing the plain
// env entry module), or reading the level lazily, flips the claim to "looks fixed". The finding's
// rationale holds: a fix is a behavior change, because debug output carries whole ethers error
// objects (RPC URLs with API keys, AUD-TX-014), so it should land after redaction.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';

// One railed child that loads ts-node, the env loader, the logger and src/config. The explicit limit is headroom for a child
// process on a loaded machine (measured times are in the plan summary).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'logLevelOrder.ts');
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-db005-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

/** The child's own rail ledger: the rails started, no network was used and nothing was denied. */
function expectRailedNoNetwork(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: Array<{ kind: string }> = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n'))
            if (line.trim() !== '') entries.push(JSON.parse(line) as { kind: string });
    }
    expect(
        entries.some((e) => e.kind === 'worker-start'),
        'the child ran with the rails',
    ).toBe(true);
    expect(entries.filter((e) => e.kind.startsWith('net-') || /deny|blocked|tripwire/.test(e.kind))).toEqual([]);
}

function describeRun(r: CliResult): string {
    return `status ${r.status}\nstdout (tail):\n${r.stdout.slice(-2000)}\nstderr (tail):\n${r.stderr.slice(-2000)}`;
}

describe('AUD-DB-005: LOG_LEVEL in .env is never applied, because the logger is created before .env is loaded', () => {
    it('log-level-from-env-file-not-applied: with VITEST unset and LOG_LEVEL=debug in .env, the logger runs at info', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const cwd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'csb-aud-db-005-')));
        harnessState().disposers.push(async () => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
        // An inert .env in the throwaway working folder: LOG_LEVEL and one probe key, no secret.
        fs.writeFileSync(path.join(cwd, '.env'), 'LOG_LEVEL=debug\nFAKE_ENV_PROBE_KEY=from-fake-env-file\n');

        const ledgerRunId = newCaseId('order');
        const r = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE], {
            cwd,
            withVitestEnv: false,
            ledgerRunId,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        onTestFailed(() => {
            console.error(`[AUD-DB-005] ${describeRun(r)}`);
        });
        // The path check (AC-09): the child ran to its result line under the rails.
        expect(r.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
        expect(r.status, 'the child exited 0').toBe(0);
        const last =
            r.stdout
                .split(/\r?\n/)
                .filter((l) => l.trim() !== '')
                .pop() ?? '';
        const result = JSON.parse(last) as { vitest: boolean; envFileLoaded: boolean; levelInProcessEnv: string | null; loggerLevel: string };
        expectRailedNoNetwork(ledgerRunId);
        // The proof is about production: VITEST was unset and the env loader really read the .env file,
        // holding its LOG_LEVEL back (D-03).
        expect(result.vitest, 'the child ran with VITEST unset').toBe(false);
        expect(result.envFileLoaded, 'the env loader loaded the .env file').toBe(true);
        expect(result.levelInProcessEnv, 'the .env LOG_LEVEL is held back from process.env').toBeNull();

        knownBug(ctx, 'AUD-DB-005', {
            claim: 'log-level-from-env-file-not-applied',
            correct: { loggerLevel: 'debug' },
            observed: { loggerLevel: 'info' },
            actual: { loggerLevel: result.loggerLevel },
            expectedPlain: 'Setting LOG_LEVEL=debug in .env makes the bot log at debug level.',
            actualPlain:
                'LOG_LEVEL in .env does nothing: the entry point loads .env but holds LOG_LEVEL back (D-03, src/env/loadLegacyLogOrder.ts), so the bot always logs at info.',
        });
    });
});
