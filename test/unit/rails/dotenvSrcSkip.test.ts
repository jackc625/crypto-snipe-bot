// test/unit/rails/dotenvSrcSkip.test.ts
// Phase 22 plan 22-10 Task 2 - SAFE-02 src layer, D-01: every reachable dotenv site skips the
// .env file under Vitest, each proven by a child process that actually loads it. Without
// VITEST the site attempts the read, and the env-independent setup layer blocks it (the real
// file is never read). scripts/preflight.ts reaches the DB layer, so it never runs without
// VITEST here. The production path is proven with a fake .env in a throwaway folder and a
// loopback fake instead of Telegram.
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5, AC-15, AC-66): the two src/ sites (the config module and the
// notifier) are replaced by the shared env loader, which every entry point imports first. The loader's
// VITEST gate is now the src/ site, proven statically (it is the one src/ module that names dotenv)
// and as a rail (probe target `loader`); the config module and the notifier are shown to read no .env
// even with VITEST unset. Modules are found by the symbols they export (test/helpers/sourceGraph.ts),
// never by a file name.
//
// Phase 25 plan 25-16 (CLEAN-04, AC-13, AC-15; D-11): pause, resume and preflight no longer call dotenv
// themselves; each imports an env entry module first, so the gate they pass is the loader's. Case (e)
// now checks that route statically and keeps the loader's railed case; (c) and (d) still run the three
// scripts as railed children, with and without VITEST, and show they reach the loader's gate.
//
// Phase 27 plan 27-19 (D-08, AC-21, AC-30): the env entry modules are deleted; each entry calls the config
// init (initConfig, exported by the loader) itself. Case (e) checks that pause, resume and preflight call it
// as the first statement of their runCli(), and the probe target `loader` calls it.

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ts from 'typescript';
import { loadRepoModules, moduleExporting, resolveSpecifier } from '../../helpers/sourceGraph.ts';
import { checkSpawnLimits, REPO_ROOT, spawnRailedChild, type CliResult } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');

function lastLine(s: string): string {
    const lines = s.split(/\r?\n/).filter((l) => l.trim() !== '');
    return lines.length === 0 ? '' : must(lines[lines.length - 1], 'the last line').trim();
}

// The same text is RESULT_MARKER in test/rails/probes/notifierProdPathProbe.ts. Case (f) finds the
// probe's result by this marker, not as the last line: the notifier's pino logger writes to stdout
// asynchronously, so its log line from the failing send can arrive after the result (Linux CI, PR #6).
const PROD_PATH_RESULT_MARKER = 'NOTIFIER_PROD_PATH_RESULT ';

function prodPathResult(stdout: string): unknown {
    const lines = stdout.split(/\r?\n/).filter((l) => l.startsWith(PROD_PATH_RESULT_MARKER));
    expect(lines, 'the probe printed exactly one result line').toHaveLength(1);
    return JSON.parse(must(lines[0], 'the result line').slice(PROD_PATH_RESULT_MARKER.length));
}

function runProbe(target: 'loader' | 'config' | 'notifier', withVitestEnv: boolean): CliResult {
    return spawnRailedChild(process.execPath, ['test/rails/probes/dotenvProbe.ts', target], {
        withVitestEnv,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
}

let caseCounter = 0;

function newCaseId(label: string): string {
    caseCounter += 1;
    return `case-${label}-${process.pid}-${caseCounter}-${Date.now()}`;
}

interface LedgerEntry {
    kind: string;
    target?: { class?: string } | string | null;
}

// Reads every process's ledger in one case folder, then removes the folder. The wrapper's
// ledger gate cannot see case folders, so the same safety facts are asserted here.
function takeCaseLedger(runId: string): LedgerEntry[] {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
            if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
        }
    }
    fs.rmSync(dir, { recursive: true, force: true });
    return entries;
}

function count(entries: LedgerEntry[], kind: string): number {
    return entries.filter((e) => e.kind === kind).length;
}

function expectNoOutsideReach(entries: LedgerEntry[]): void {
    expect(count(entries, 'telegram-deny')).toBe(0);
    const nonLoopback = entries.filter((e) => e.kind === 'net-allow' && (typeof e.target !== 'object' || e.target === null || e.target.class !== 'loopback'));
    expect(nonLoopback).toEqual([]);
}

function runScriptCase(script: 'pause' | 'resume', withVitestEnv: boolean): { result: CliResult; entries: LedgerEntry[] } {
    const ledgerRunId = newCaseId(script);
    const args = script === 'pause' ? ['scripts/pause.ts', '--reason', 'probe'] : ['scripts/resume.ts'];
    const result = spawnRailedChild(process.execPath, args, {
        envOverrides: { DASHBOARD_API_KEY: '' },
        withVitestEnv,
        ledgerRunId,
        timeoutMs: CHILD_TIMEOUT_MS,
    });
    return { result, entries: takeCaseLedger(ledgerRunId) };
}

function expectScriptReachedKeyCheck(result: CliResult, entries: LedgerEntry[]): void {
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain('DASHBOARD_API_KEY not set');
    // A wrong ledger folder would otherwise read as "0 attempts".
    expect(count(entries, 'worker-start')).toBeGreaterThanOrEqual(1);
    expectNoOutsideReach(entries);
}

describe('dotenv gate at the reachable sites (SAFE-02 src layer, D-01)', () => {
    // Plan 28-50: parsing all of src/ takes about 4 s in a full run and more than the unit project's 5 s with coverage on.
    it('in src/, only the env loader names dotenv; the config module and the notifier do not (plan 25-15)', { timeout: 30_000 }, () => {
        const mods = loadRepoModules(['src']);
        const loader = moduleExporting(mods, 'loadEnvOnce');
        // Plan 27-17 (OD-63): the config module the boot loads is the settings validation (the legacy CONFIG module is gone).
        const config = moduleExporting(mods, 'validateEnvVars');
        const notifier = moduleExporting(mods, 'sendTelegramAlert');
        const namesDotenv = (specs: string[]): boolean => specs.some((s) => s === 'dotenv' || s.startsWith('dotenv/'));
        expect([...mods.values()].filter((m) => namesDotenv(m.specifiers)).map((m) => m.file)).toEqual([loader.file]);
        expect(namesDotenv(config.specifiers), config.file).toBe(false);
        expect(namesDotenv(notifier.specifiers), notifier.file).toBe(false);
    });

    it('(a) the env loader with VITEST set: the site makes zero .env read attempts', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbe('loader', true);
        expect(r.status).toBe(0);
        expect(lastLine(r.stdout)).toBe('0');
    });

    it('(b) the env loader without VITEST: the read is attempted and the setup layer blocks it', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbe('loader', false);
        expect(r.status).toBe(0);
        expect(lastLine(r.stdout)).toMatch(/^\d+$/);
        expect(Number(lastLine(r.stdout))).toBeGreaterThanOrEqual(1);
    });

    it('(b) config without VITEST: loaded alone, it makes zero .env read attempts (it no longer loads .env)', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbe('config', false);
        expect(r.status).toBe(0);
        expect(lastLine(r.stdout)).toBe('0');
    });

    it('(b) notifier without VITEST: loaded alone, it makes zero .env read attempts (it no longer loads .env)', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbe('notifier', false);
        expect(r.status).toBe(0);
        expect(lastLine(r.stdout)).toBe('0');
    });

    it('(c) pause with VITEST set: reaches its key check with zero .env read attempts', { timeout: TEST_TIMEOUT_MS }, () => {
        const { result, entries } = runScriptCase('pause', true);
        expectScriptReachedKeyCheck(result, entries);
        expect(count(entries, 'env-read-blocked')).toBe(0);
    });

    it('(c) pause without VITEST: the read is attempted and blocked', { timeout: TEST_TIMEOUT_MS }, () => {
        const { result, entries } = runScriptCase('pause', false);
        expectScriptReachedKeyCheck(result, entries);
        expect(count(entries, 'env-read-blocked')).toBeGreaterThanOrEqual(1);
    });

    it('(c) resume with VITEST set: reaches its key check with zero .env read attempts', { timeout: TEST_TIMEOUT_MS }, () => {
        const { result, entries } = runScriptCase('resume', true);
        expectScriptReachedKeyCheck(result, entries);
        expect(count(entries, 'env-read-blocked')).toBe(0);
    });

    it('(c) resume without VITEST: the read is attempted and blocked', { timeout: TEST_TIMEOUT_MS }, () => {
        const { result, entries } = runScriptCase('resume', false);
        expectScriptReachedKeyCheck(result, entries);
        expect(count(entries, 'env-read-blocked')).toBeGreaterThanOrEqual(1);
    });

    it('(d) preflight with VITEST set: finishes its report with zero .env read attempts', { timeout: TEST_TIMEOUT_MS }, () => {
        // Runs only with VITEST set: it reaches the DB layer. DASHBOARD_API_KEY stays at its
        // sentinel because the imported src/config module requires it, and an early exit there
        // would read as a false "0 attempts" for the loader's gate the script passes first (plan 25-16).
        const ledgerRunId = newCaseId('preflight');
        const result = spawnRailedChild(process.execPath, ['scripts/preflight.ts'], { ledgerRunId, timeoutMs: CHILD_TIMEOUT_MS });
        const entries = takeCaseLedger(ledgerRunId);
        // 0 or 1 is a finished preflight report; 2 is an uncaught throw and null a timeout.
        expect([0, 1]).toContain(result.status);
        // The report was printed: exit 0 or 1 alone would also fit a child that ran nothing (plan 26-04).
        expect(result.stdout + result.stderr).toMatch(/\b(PASS|FAIL)\s+\w/);
        expect(count(entries, 'worker-start')).toBeGreaterThanOrEqual(1);
        expect(count(entries, 'env-read-blocked')).toBe(0);
        expectNoOutsideReach(entries);
    });

    // Plan 23-19 (CHAR-06): each dotenv site is loaded in a railed child with VITEST set
    // (0.4 to 1 s per child), and its own case ledger must hold zero env-read-blocked entries after the child really
    // reached the site. A call that loads dotenv outside the gate is attempted, refused by the setup
    // layer and recorded, so the real .env is never opened. The other half of the gate (without VITEST
    // the read is attempted) is (b) and (c). Plan 25-15 replaced the config and notifier sites by the
    // env loader. Plan 25-16: the three script sites (pause, resume, preflight) are replaced by the
    // loader's gate. Plan 27-19 (D-08): each script names no dotenv and the first statement of its runCli()
    // calls the config init (initConfig, exported by the loader module), so the loader is the one site
    // left; test/unit/env/entryEnvFirst.test.ts checks the same for every entry point.
    it(
        '(e) the env loader is the one dotenv site and loads dotenv only under the VITEST gate; pause, resume and preflight reach it through the first call of their runCli',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const mods = loadRepoModules(['src', 'scripts']);
            const loader = moduleExporting(mods, 'loadEnvOnce');
            expect(moduleExporting(mods, 'initConfig').file).toBe(loader.file);
            for (const script of ['scripts/pause.ts', 'scripts/resume.ts', 'scripts/preflight.ts']) {
                const m = mods.get(script);
                expect(m, `${script} exists`).toBeDefined();
                const mod = must(m, `module ${script}`);
                expect(
                    mod.specifiers.filter((sp) => sp === 'dotenv' || sp.startsWith('dotenv/')),
                    `${script} names no dotenv`,
                ).toEqual([]);
                const initImport = mod.sf.statements.find(
                    (st): st is ts.ImportDeclaration =>
                        ts.isImportDeclaration(st) &&
                        resolveSpecifier(script, (st.moduleSpecifier as ts.StringLiteral).text) === loader.file &&
                        st.importClause?.namedBindings !== undefined &&
                        ts.isNamedImports(st.importClause.namedBindings) &&
                        st.importClause.namedBindings.elements.some((e) => e.name.text === 'initConfig' && e.propertyName === undefined),
                );
                expect(initImport, `${script}: imports initConfig from the loader module`).toBeDefined();
                const runCli = mod.sf.statements.find((st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && st.name?.text === 'runCli');
                const first = runCli?.body?.statements[0];
                const firstCallsInit =
                    first !== undefined &&
                    ts.isExpressionStatement(first) &&
                    ts.isCallExpression(first.expression) &&
                    ts.isIdentifier(first.expression.expression) &&
                    first.expression.expression.text === 'initConfig';
                expect(firstCallsInit, `${script}: the first statement of runCli() calls initConfig`).toBe(true);
            }
            const ledgerRunId = newCaseId('site');
            const result = spawnRailedChild(process.execPath, ['test/rails/probes/dotenvProbe.ts', 'loader'], {
                ledgerRunId,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            const entries = takeCaseLedger(ledgerRunId);
            expect(count(entries, 'env-read-blocked'), 'the env loader env-read-blocked').toBe(0);
            expect([result.status, lastLine(result.stdout)], 'env loader probe (exit, attempts)').toEqual([0, '0']);
            expect(count(entries, 'worker-start'), 'the env loader worker-start').toBeGreaterThanOrEqual(1);
            expectNoOutsideReach(entries);
        },
    );

    it('(f) production path without VITEST: the loader loads a fake .env first and the notifier posts as before', { timeout: TEST_TIMEOUT_MS }, () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-prod-path-'));
        try {
            fs.writeFileSync(path.join(tmp, '.env'), 'FAKE_ENV_PROBE_KEY=from-fake-env-file\n');
            const r = spawnRailedChild(process.execPath, [path.join(REPO_ROOT, 'test', 'rails', 'probes', 'notifierProdPathProbe.ts')], {
                cwd: tmp,
                withVitestEnv: false,
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            expect(r.stderr).not.toContain('notifierProdPathProbe:');
            expect(r.status).toBe(0);
            expect(prodPathResult(r.stdout)).toEqual({
                vitest: false,
                loaderLoadedEnv: true,
                configLoadedEnv: false,
                notifierLoadedEnv: false,
                calls: [
                    { host: 'api.telegram.org', tokenInPath: true },
                    { host: 'api.telegram.org', tokenInPath: true },
                    { host: 'api.telegram.org', tokenInPath: true },
                ],
                bodies: [
                    { chat_id: '1', text: 'plain', parse_mode: 'Markdown' },
                    { chat_id: '1', text: '[ETH] ctx', parse_mode: 'Markdown' },
                    { chat_id: '1', text: 'failing', parse_mode: 'Markdown' },
                ],
                failurePathResolved: true,
                refused: 0,
                telegramDenied: 0,
            });
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    it('ledgerRunId accepts only case-<lowercase> ids and never affects enforcement', () => {
        for (const bad of ['', 'vpu-1', 'case-UPPER', 'case-a_b', 'case-../x', 'CASE-a']) {
            expect(() => {
                checkSpawnLimits(process.execPath, ['-v'], { ledgerRunId: bad });
            }).toThrow(/\[limit: ledgerRunId\]/);
        }
        expect(() => {
            checkSpawnLimits(process.execPath, ['-v'], { ledgerRunId: 'case-ok-1' });
        }).not.toThrow();
    });
});
