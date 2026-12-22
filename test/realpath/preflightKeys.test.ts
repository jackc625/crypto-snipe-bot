// test/realpath/preflightKeys.test.ts
// Phase 24 plan 24-14 Task 3 (AC-61, R10; D-10, D-17, D-19; OD-16, OD-55, OD-25; review
// L335@0b6e6a0, L341, L342): the operator's preflight names every missing, invalid and stale setting
// in one run, before any runtime module loads, and prints every registered key's effective value.
//
// Every case runs the operator CLI (scripts/preflight.ts, `npm run preflight`) in a railed child
// (fixtures/preflightLoadedChild.ts through spawnRailedChild: VITEST unset, a throwaway working
// folder with no .env, DB_PATH a temp up-to-date database, the sentinel env plus envOverrides; its
// own case ledger: rails started, only loopback connections, nothing denied). The child prints the
// modules the run loaded (require.cache, node_modules included) at exit.
//
//   (a) Telegram listener configured (the sentinel env sets its three keys) and TELEGRAM_ALLOW_MODE
//       unset: FAIL naming TELEGRAM_ALLOW_MODE and its allowed values;
//   (b) MAX_OPEN_POSITIONS=ten: FAIL naming the key, the allowed range and the default;
//   (c) MEV_MAX_PRIORITY_FEE_GWEI=5: a warning that it is no longer used (D-17), not a failure;
//   (d) every registered key's effective value is printed, the gas ceilings with "(confirm this
//       value)", and no secret-named key's value is printed;
//   (e) five invalid settings at once (three malformed or out-of-range numbers, the missing mode and
//       a broken cross-key rule) are all named in one run, and the run loads no chain registry, no
//       provider, no Telegram client, no Telegram listener, no alpha-drop module, no logger and no
//       notifier;
//   (f) ETH_RPC_URL and its alias ALCHEMY_URL set and different (plan 27-17, AC-28, NAC-8): one WARN
//       naming both keys and neither URL.
// RED (before the two-stage CLI, recorded in the plan SUMMARY): (a), (b), (c), (d) and (e) fail;
// (e)'s loaded-module assertion also fails under the named mutation "collectEnvProblems imports the
// predicate from src/telegramListener.ts".
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild, type CliResult } from '../rails/spawnRailedChild.ts';
import { CHAIN_ENV_NUMBER_SPECS, CHAIN_PREFIXES, ENV_NUMBER_SPECS, ENV_RULE_KEYS } from '../../src/config/envNumber.ts';
import { describeRun, expectRailedLoopbackOnly, newCaseId, outputLines, seedDatabase, tempFolder } from './triage/fixtures/childCase.ts';
import { must } from '../helpers/must.ts';

// One railed child per case (headroom for a loaded machine; measured times in the SUMMARY).
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'preflightLoadedChild.ts');
const DASH_SECRET = 'dashSENTINEL-never-printed-0123456789';

interface Run {
    run: CliResult;
    lines: string[];
    loaded: string[];
}

function runPreflight(label: string, envOverrides: Record<string, string>, planted: string[] = []): Run {
    const cwd = tempFolder(`keys-${label}-cwd`);
    const dbFile = seedDatabase(tempFolder(`keys-${label}-db`));
    const ledgerRunId = newCaseId(`keys-${label}`);
    const run = spawnRailedChild(process.execPath, [FIXTURE, ...planted], {
        cwd,
        withVitestEnv: false,
        envOverrides: { DB_PATH: dbFile, DASHBOARD_API_KEY: DASH_SECRET, ...envOverrides },
        ledgerRunId,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    onTestFailed(() => {
        console.error(`[preflightKeys ${label}] ${describeRun(run)}`);
    });
    expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
    const loadedLine = run.stdout.split(/\r?\n/).find((l) => l.startsWith('LOADED '));
    expect(loadedLine, 'the child printed its loaded modules').toBeDefined();
    expectRailedLoopbackOnly(ledgerRunId);
    // A secret-named value is never printed (the dashboard key here is a distinctive sentinel).
    expect(run.stdout + run.stderr).not.toContain(DASH_SECRET);
    return {
        run,
        lines: outputLines(run).filter((l) => !l.startsWith('LOADED ')),
        loaded: JSON.parse(must(loadedLine, 'loadedLine').slice('LOADED '.length)) as string[],
    };
}

/** The settings-stage line for a key: `  FAIL setting <key>: <message>` (plain text, no logger). */
function failLine(r: Run, key: string): string | undefined {
    return r.lines.find((l) => l.startsWith(`  FAIL setting ${key}: `));
}

describe('AC-61: preflight names every missing, invalid and stale setting (R10)', () => {
    it(
        '(a) the Telegram listener is configured and TELEGRAM_ALLOW_MODE is unset: FAIL naming the key and its allowed values',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runPreflight('a', { TELEGRAM_ALLOW_MODE: '' });
            expect(r.run.status).toBe(1);
            const line = failLine(r, 'TELEGRAM_ALLOW_MODE');
            expect(line, 'a FAIL line names TELEGRAM_ALLOW_MODE').toBeDefined();
            expect(line).toContain('sender, channel, both or either');
        },
    );

    it('(b) MAX_OPEN_POSITIONS=ten: FAIL naming the key, the allowed range and the default', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runPreflight('b', { MAX_OPEN_POSITIONS: 'ten' });
        expect(r.run.status).toBe(1);
        const spec = must(ENV_NUMBER_SPECS.MAX_OPEN_POSITIONS, 'ENV_NUMBER_SPECS.MAX_OPEN_POSITIONS');
        const line = failLine(r, 'MAX_OPEN_POSITIONS');
        expect(line, 'a FAIL line names MAX_OPEN_POSITIONS').toBeDefined();
        expect(line).toContain('(set to ten)');
        expect(line).toContain(`from ${spec.min} to ${spec.max}`);
        expect(line).toContain(`the default ${String(spec.default)}`);
    });

    it('(c) MEV_MAX_PRIORITY_FEE_GWEI=5 still set: a warning that it is no longer used, not a failure', { timeout: TEST_TIMEOUT_MS }, () => {
        // The deleted key is not in test/.env.test, so the child sets it in its own env (fixture argv).
        const r = runPreflight('c', {}, ['MEV_MAX_PRIORITY_FEE_GWEI=5']);
        const warn = r.lines.find((l) => l.startsWith('  WARN setting MEV_MAX_PRIORITY_FEE_GWEI: '));
        expect(warn, 'a WARN line names the deleted key').toBeDefined();
        expect(warn).toContain('MEV_MAX_PRIORITY_FEE_GWEI is no longer used (deleted in Phase 24, D-17); remove it from .env');
        expect(failLine(r, 'MEV_MAX_PRIORITY_FEE_GWEI'), 'the deleted key is not a failure').toBeUndefined();
        // Not a failure: the settings stage passed, so the checks ran (they fail here only because the
        // sentinel RPC is unreachable).
        expect(
            r.lines.some((l) => l.includes('Preflight stopped before the checks')),
            'the settings stage did not stop the run',
        ).toBe(false);
        expect(r.run.stdout).toContain('FAIL rpc-chainid');
    });

    // Phase 27 plan 27-17 (AC-28, NAC-8; OD-63, AUD-DB-011): ETH_RPC_URL and its alias ALCHEMY_URL both
    // set and different: ETH_RPC_URL is used, and the settings stage prints one WARN line naming both
    // keys and neither URL (an RPC URL can carry an API key). Loopback URLs (the rails allow no other).
    it('(f) ETH_RPC_URL and ALCHEMY_URL set and different: one WARN naming both keys and neither URL', { timeout: TEST_TIMEOUT_MS }, () => {
        const ethUrl = 'http://127.0.0.1:1/eth-primary-SENTINEL-0123';
        const aliasUrl = 'http://127.0.0.1:1/alias-SENTINEL-4567';
        const r = runPreflight('f', { ETH_RPC_URL: ethUrl, ALCHEMY_URL: aliasUrl });
        const warns = r.lines.filter((l) => l.startsWith('  WARN setting ') && (l.includes('ETH_RPC_URL') || l.includes('ALCHEMY_URL')));
        expect(warns, 'one WARN line about the eth RPC URL').toHaveLength(1);
        expect(warns[0]).toMatch(/^ {2}WARN setting ETH_RPC_URL: /);
        expect(warns[0]).toContain('ALCHEMY_URL');
        for (const secret of [ethUrl, aliasUrl, 'eth-primary-SENTINEL', 'alias-SENTINEL']) expect(r.run.stdout + r.run.stderr).not.toContain(secret);
        expect(failLine(r, 'ETH_RPC_URL'), 'a conflict is a warning, not a failure').toBeUndefined();
    });

    it(
        '(d) every registered key\'s effective value is printed, the gas ceilings marked "(confirm this value)", no secret value',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runPreflight('d', { ETH_MAX_GAS_PRICE_GWEI: '', ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: '' });
            const all = r.lines.join('\n');
            const keys = [
                ...Object.keys(ENV_NUMBER_SPECS),
                ...CHAIN_PREFIXES.flatMap((p) => Object.keys(CHAIN_ENV_NUMBER_SPECS).map((s) => `${p}_${s}`)),
                ...ENV_RULE_KEYS.map((k) => k.key),
            ];
            expect(
                keys.filter((k) => !all.includes(`SETTING ${k} = `)),
                'every registered key has a SETTING line',
            ).toEqual([]);
            expect(all).toContain('SETTING ETH_MAX_GAS_PRICE_GWEI = 100 (default) (confirm this value)');
            expect(all).toContain('SETTING ETH_ANTIRUG_MAX_GAS_PRICE_GWEI = 300 (default) (confirm this value)');
            expect(all).toContain('SETTING MAX_OPEN_POSITIONS = 10 (set)');
            expect(all).toContain('SETTING TELEGRAM_ALLOW_MODE = either (set)');
        },
    );

    it(
        '(e) five invalid settings are all named in one run, before any chain registry, provider, Telegram client, logger or notifier loads',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runPreflight('e', {
                MAX_OPEN_POSITIONS: 'ten',
                ETH_ANTIRUG_GAS_MULTIPLIER: '1000',
                TRAILING_STOP_PCT: 'abc',
                TELEGRAM_ALLOW_MODE: '',
                ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: '50',
                ETH_MAX_GAS_PRICE_GWEI: '100',
            });
            expect(r.run.status).toBe(1);
            for (const key of ['MAX_OPEN_POSITIONS', 'ETH_ANTIRUG_GAS_MULTIPLIER', 'TRAILING_STOP_PCT', 'TELEGRAM_ALLOW_MODE']) {
                expect(failLine(r, key), `a FAIL line names ${key}`).toBeDefined();
            }
            const cross = failLine(r, 'ETH_MAX_GAS_PRICE_GWEI + ETH_ANTIRUG_MAX_GAS_PRICE_GWEI');
            expect(cross, 'the cross-key rule is named with both keys').toBeDefined();
            expect(cross).toContain('ETH_ANTIRUG_MAX_GAS_PRICE_GWEI (50 gwei)');
            expect(cross).toContain('ETH_MAX_GAS_PRICE_GWEI (100 gwei)');
            expect(cross).toContain('1.125');
            expect(
                r.lines.some((l) => l.startsWith('Preflight stopped before the checks: 5 setting problems')),
                'the stage-1 total',
            ).toBe(true);
            // Stage 1 stopped the run: nothing that parses settings at load or construction was loaded.
            const forbidden = (f: string): boolean =>
                f === 'src/chain/index.ts' ||
                f === 'src/infra/providers/index.ts' ||
                f.startsWith('node_modules/telegram/') ||
                f === 'src/detection/telegramListener.ts' ||
                f === 'src/detection/alphaDrop.ts' ||
                f === 'src/infra/logger.ts' ||
                f === 'src/infra/notifier.ts' ||
                f === 'src/ops/preflight/index.ts' ||
                f === 'src/config/requiredEnv.ts' ||
                f === 'src/infra/db/index.ts';
            expect(r.loaded.filter(forbidden)).toEqual([]);
            // The record covers the run: the settings stage itself was loaded.
            expect(r.loaded).toContain('src/config/envNumber.ts');
            expect(r.loaded).toContain('scripts/preflight.ts');
        },
    );
});
