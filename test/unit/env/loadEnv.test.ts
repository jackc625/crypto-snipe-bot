// test/unit/env/loadEnv.test.ts
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5: AC-14, AC-15; D-03): the shared env loader, run for real in
// railed children (test/unit/env/fixtures/loadEnvProbe.ts) with VITEST unset or set per case and a
// NEW temp directory as the cwd, holding a fake .env (FAKE_ENV_PROBE_KEY and LOG_LEVEL=debug). The
// real .env is never involved: the loader reads <cwd>/.env, the temp file, and the rails block the
// repo's .env underneath.
//
// The modules are found by what they export and call (test/helpers/sourceGraph.ts), never by a file
// name: the loader exports loadEnvOnce; the plain entry module's top level calls loadEnvOnce() with no
// argument; the legacy-log-order entry module's top level calls it with a holdBack array containing
// 'LOG_LEVEL'. Both entry modules export nothing (an export only tests read would be an unused export
// to knip, AC-10/AC-56).
//
// Cases: one load copies the file's keys and a second load of any kind does nothing (AC-14, also when
// one entry module follows the other: R5 adjacency); a key the shell already set keeps its shell
// value; the legacy-log-order module leaves a LOG_LEVEL that only .env sets unset and the plain one
// loads it (D-03); VITEST '' loads, '0', 'abc' and 'true' skip the file (the truthiness of the old
// config-module gate).

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT, loadRepoModules, moduleExporting, type RepoModule } from '../../helpers/sourceGraph';
import { spawnRailedChild } from '../../rails/spawnRailedChild';

const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
const PROBE = path.join(REPO_ROOT, 'test', 'unit', 'env', 'fixtures', 'loadEnvProbe.ts');
const FAKE_ENV_TEXT = 'FAKE_ENV_PROBE_KEY=from-fake-env-file\nLOG_LEVEL=debug\n';
const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;

type Variant = 'plain' | 'legacy';

/** How a top-level `loadEnvOnce(...)` call classifies: no argument = plain; { holdBack: [..'LOG_LEVEL'..] } = legacy. */
function variantOf(call: ts.CallExpression): Variant | 'other' {
    if (call.arguments.length === 0) return 'plain';
    const [arg] = call.arguments;
    if (call.arguments.length !== 1 || !ts.isObjectLiteralExpression(arg)) return 'other';
    for (const p of arg.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) || p.name.text !== 'holdBack') continue;
        if (ts.isArrayLiteralExpression(p.initializer) && p.initializer.elements.some((e) => ts.isStringLiteralLike(e) && e.text === 'LOG_LEVEL'))
            return 'legacy';
    }
    return 'other';
}

/** The variants among the modules whose top level calls loadEnvOnce. */
function topLevelCallers(mods: Map<string, RepoModule>): Array<{ mod: RepoModule; variant: Variant | 'other' }> {
    const out: Array<{ mod: RepoModule; variant: Variant | 'other' }> = [];
    for (const mod of mods.values()) {
        for (const s of mod.sf.statements) {
            if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression)) continue;
            const callee = s.expression.expression;
            if (ts.isIdentifier(callee) && callee.text === 'loadEnvOnce') out.push({ mod, variant: variantOf(s.expression) });
        }
    }
    return out;
}

const mods = loadRepoModules(['src']);
const loader = moduleExporting(mods, 'loadEnvOnce');
const callers = topLevelCallers(mods);
const byVariant = (v: Variant): RepoModule[] => callers.filter((c) => c.variant === v).map((c) => c.mod);
const abs = (m: RepoModule): string => path.join(REPO_ROOT, m.file);

interface ProbeOut {
    firstAdded: string[];
    values: { FAKE_ENV_PROBE_KEY: string | null; LOG_LEVEL: string | null };
    secondAdded: string[];
    /** With --dotenv-shell: the `fast` option of every dotenv parse call (null when absent). */
    parseFast?: Array<boolean | null>;
}

interface ProbeOpts {
    dropLogLevel?: boolean;
    shell?: Record<string, string>;
    /** The temp cwd's .env text (default FAKE_ENV_TEXT). */
    envText?: string;
    /** In place of the file: no .env at all, or a directory named .env (unreadable, EISDIR). */
    envFile?: 'missing' | 'directory';
    /** The probe plants DOTENV_ENCODING=utf16le, DOTENV_DEBUG=true, DOTENV_FAST=true and records parse's fast option. */
    dotenvShell?: boolean;
}

/** One probe run: its JSON result, its whole stdout and stderr, and the base name of its temp cwd. */
function runProbeRaw(first: Variant, vitestCase: string, opts: ProbeOpts = {}): { out: ProbeOut; stdout: string; stderr: string; dir: string } {
    const second: Variant = first === 'plain' ? 'legacy' : 'plain';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-load-env-'));
    try {
        if (opts.envFile === 'directory') fs.mkdirSync(path.join(tmp, '.env'));
        else if (opts.envFile !== 'missing') fs.writeFileSync(path.join(tmp, '.env'), opts.envText ?? FAKE_ENV_TEXT);
        const args = [TS_NODE_BIN, '--transpile-only', PROBE, abs(loader), abs(byVariant(first)[0]), abs(byVariant(second)[0]), vitestCase];
        if (opts.dropLogLevel) args.push('--drop-log-level');
        if (opts.dotenvShell) args.push('--dotenv-shell');
        const r = spawnRailedChild(process.execPath, args, {
            cwd: tmp,
            withVitestEnv: false,
            inheritedEnv: opts.shell,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        expect(r.status, `probe ${first}/${vitestCase}: status ${String(r.status)}\nstderr:\n${r.stderr.slice(-2000)}`).toBe(0);
        const lines = r.stdout.split(/\r?\n/).filter((l) => l.trim() !== '');
        return { out: JSON.parse(lines[lines.length - 1]) as ProbeOut, stdout: r.stdout, stderr: r.stderr, dir: path.basename(tmp) };
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

function runProbe(first: Variant, vitestCase: string, opts: ProbeOpts = {}): ProbeOut {
    return runProbeRaw(first, vitestCase, opts).out;
}

/** The loader's own stderr lines (each starts `env: `). */
const envLines = (stderr: string): string[] => stderr.split(/\r?\n/).filter((l) => l.startsWith('env: '));

/** The .env path the loader names, ending in the probe's temp cwd (the full form may differ by OS). */
const ENV_PATH_END = (dir: string): RegExp => new RegExp(`[\\\\/]${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]\\.env`);

describe('env loader (CLEAN-04, AC-14, AC-15, D-03)', () => {
    it('the loader and exactly one plain and one legacy-log-order entry module are found by what they export and call', () => {
        expect(callers.filter((c) => c.variant === 'other').map((c) => c.mod.file)).toEqual([]);
        for (const v of ['plain', 'legacy'] as Variant[]) {
            const found = byVariant(v);
            expect(
                found.map((m) => m.file),
                `${v} entry modules`,
            ).toHaveLength(1);
            expect(found[0].imports, `the ${v} entry module imports the loader`).toEqual([loader.file]);
            expect([...found[0].exports], `the ${v} entry module exports nothing`).toEqual([]);
        }
    });

    it(
        'AC-14: one load copies the file keys; a second load of any kind, a duplicate loader instance included, does nothing',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            expect(runProbe('plain', 'unset', { dropLogLevel: true })).toEqual({
                firstAdded: ['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL'],
                values: { FAKE_ENV_PROBE_KEY: 'from-fake-env-file', LOG_LEVEL: 'debug' },
                secondAdded: [],
            });
        },
    );

    it(
        'D-03 and R5 adjacency: the legacy-log-order module holds LOG_LEVEL back, and the plain module imported after it adds nothing',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            expect(runProbe('legacy', 'unset', { dropLogLevel: true })).toEqual({
                firstAdded: ['FAKE_ENV_PROBE_KEY'],
                values: { FAKE_ENV_PROBE_KEY: 'from-fake-env-file', LOG_LEVEL: null },
                secondAdded: [],
            });
        },
    );

    it('a key the shell already set keeps its shell value (the file never overrides)', { timeout: TEST_TIMEOUT_MS }, () => {
        // LOG_LEVEL=info comes from the child's own environment (the rails load test/.env.test); the
        // fake file says debug.
        expect(runProbe('plain', 'unset', { shell: { FAKE_ENV_PROBE_KEY: 'from-shell' } })).toEqual({
            firstAdded: [],
            values: { FAKE_ENV_PROBE_KEY: 'from-shell', LOG_LEVEL: 'info' },
            secondAdded: [],
        });
    });

    // 25-REVIEW IN-02 (OD-77, D-13): "the shell wins" is an own-property check, as dotenv's populate
    // makes it. `key in process.env` also matches Object.prototype names, so a .env key such as
    // toLocaleString was treated as already set by the shell and never loaded.
    it('IN-02: a .env key named like an Object.prototype member loads (own-property check, as dotenv populate)', { timeout: TEST_TIMEOUT_MS }, () => {
        expect(runProbe('plain', 'unset', { dropLogLevel: true, envText: `${FAKE_ENV_TEXT}toLocaleString=from-fake-env-file\n` })).toEqual({
            firstAdded: ['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL', 'toLocaleString'],
            values: { FAKE_ENV_PROBE_KEY: 'from-fake-env-file', LOG_LEVEL: 'debug' },
            secondAdded: [],
        });
    });

    // 25-REVIEW IN-01 (OD-77, D-13): dotenv 18 reads ENCODING, DEBUG and FAST from DOTENV_* /
    // DOTENV_CONFIG_* when the options are absent. Unpinned, a shell DOTENV_ENCODING=utf16le makes the
    // file yield no keys, DOTENV_DEBUG makes dotenv print its own lines (U+2506 on stdout, U+25C7 on
    // stderr), and DOTENV_FAST switches the parser. The loader passes all three, so none changes anything.
    it(
        'IN-01: a shell DOTENV_ENCODING, DOTENV_DEBUG or DOTENV_FAST changes nothing (encoding, debug and fast are pinned)',
        { timeout: TEST_TIMEOUT_MS },
        () => {
            const r = runProbeRaw('plain', 'unset', { dropLogLevel: true, dotenvShell: true });
            expect(r.out).toEqual({
                firstAdded: ['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL'],
                values: { FAKE_ENV_PROBE_KEY: 'from-fake-env-file', LOG_LEVEL: 'debug' },
                secondAdded: [],
                parseFast: [false],
            });
            expect(r.stdout, 'no dotenv debug line on stdout').not.toContain('\u2506');
            expect(r.stderr, 'no dotenv banner on stderr').not.toContain('\u25C7');
        },
    );

    // 25-REVIEW WR-01 (OD-77, D-13): dotenv returns a read error instead of throwing, and the loader
    // ignored it, so a missing or unreadable .env passed with no output at all. Exactly one stderr line
    // now names the path; ENOENT (no file, a legitimate shell-only setup) is told apart from any other
    // error, which carries its code. The probe loads three more times; the once-guard keeps one line.
    it('WR-01: a missing .env writes one stderr line naming the path and the shell-only fallback', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbeRaw('plain', 'unset', { dropLogLevel: true, envFile: 'missing' });
        expect(r.out).toEqual({ firstAdded: [], values: { FAKE_ENV_PROBE_KEY: null, LOG_LEVEL: null }, secondAdded: [] });
        const lines = envLines(r.stderr);
        expect(lines, `stderr:\n${r.stderr}`).toHaveLength(1);
        expect(lines[0]).toMatch(/^env: no \.env at .+; using the shell environment only$/);
        expect(lines[0]).toMatch(ENV_PATH_END(r.dir));
    });

    it('WR-01: an unreadable .env (a directory, EISDIR) writes one stderr line with the error code', { timeout: TEST_TIMEOUT_MS }, () => {
        const r = runProbeRaw('plain', 'unset', { dropLogLevel: true, envFile: 'directory' });
        expect(r.out).toEqual({ firstAdded: [], values: { FAKE_ENV_PROBE_KEY: null, LOG_LEVEL: null }, secondAdded: [] });
        const lines = envLines(r.stderr);
        expect(lines, `stderr:\n${r.stderr}`).toHaveLength(1);
        expect(lines[0]).toMatch(/^env: \.env at .+ could not be read \(EISDIR\); using the shell environment only$/);
        expect(lines[0]).toMatch(ENV_PATH_END(r.dir));
    });

    // 25-REVIEW WR-30 (OD-77, D-13): dotenv 17 printed `injecting env (N) from .env` on every load; the
    // loader's quiet: true removed it. One stderr line now gives the count of keys .env supplied, with
    // the keys the shell already set and the keys held back (D-03), once per process and never under
    // Vitest. stdout is untouched.
    it('WR-30: a load writes one stderr line with the count of keys .env supplied; under Vitest nothing', { timeout: TEST_TIMEOUT_MS }, () => {
        const countLine = (r: { stderr: string; dir: string }, text: string): void => {
            const lines = envLines(r.stderr);
            expect(lines, `stderr:\n${r.stderr}`).toHaveLength(1);
            expect(lines[0].startsWith('env: loaded '), lines[0]).toBe(true);
            expect(lines[0]).toMatch(ENV_PATH_END(r.dir));
            expect(lines[0].replace(/ from .+ \(/, ' from <path> (')).toBe(text);
        };
        countLine(
            runProbeRaw('plain', 'unset', { dropLogLevel: true }),
            'env: loaded 2 keys from <path> (2 in the file, 0 already set by the shell, 0 held back)',
        );
        countLine(
            runProbeRaw('legacy', 'unset', { dropLogLevel: true }),
            'env: loaded 1 key from <path> (2 in the file, 0 already set by the shell, 1 held back)',
        );
        countLine(
            runProbeRaw('plain', 'unset', { shell: { FAKE_ENV_PROBE_KEY: 'from-shell' } }),
            'env: loaded 0 keys from <path> (2 in the file, 2 already set by the shell, 0 held back)',
        );
        const skipped = runProbeRaw('plain', 'true', { dropLogLevel: true });
        expect(envLines(skipped.stderr), `stderr:\n${skipped.stderr}`).toEqual([]);
    });

    it("AC-15: VITEST '' loads the file; '0', 'abc' and 'true' skip it", { timeout: TEST_TIMEOUT_MS }, () => {
        expect(runProbe('plain', 'empty', { dropLogLevel: true }).firstAdded).toEqual(['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL']);
        for (const c of ['0', 'abc', 'true']) {
            expect(runProbe('plain', c, { dropLogLevel: true }), `VITEST=${c}`).toEqual({
                firstAdded: [],
                values: { FAKE_ENV_PROBE_KEY: null, LOG_LEVEL: null },
                secondAdded: [],
            });
        }
    });
});
