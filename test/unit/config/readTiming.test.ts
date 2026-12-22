// test/unit/config/readTiming.test.ts
// Phase 27 plan 27-16 (QUAL-04, AC-30; threat T-27-31): every setting keeps today's read timing and
// precedence through the config module's readers, now that src/config/ is the only reader of
// process.env (AC-26).
//
// In this worker: a reader called twice, with process.env changed between the two calls, returns
// both values (a per-call read is never frozen at its first value), and a blank value reads as the
// default (D-19). In a railed child (fixtures/readTimingChild.ts) started with VITEST unset and a NEW
// temp directory as its cwd, holding a fake .env: the child loads .env the way an entry point does
// (plan 27-19, D-08: the config init as its first call), then reads through the readers. The shell's
// value beats the .env value; a key the shell leaves unset takes the .env value; a key the shell sets
// blank is not filled from .env and reads as the default; a second config init throws
// AlreadyInitializedError and a second load does nothing (.env loads once, AC-24); with LOG_LEVEL held
// back (D-03) the .env LOG_LEVEL stays out of process.env, and without it the .env value is read. The
// real .env is never involved: the loader reads <cwd>/.env, and the rails block the repo's .env.

import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ENV_NUMBER_SPECS, isVitest, readEnvNumber, readEnvText, readTextAssumedSet, settingsEnv } from '../../../src/config/envNumber.ts';
import { REPO_ROOT } from '../../helpers/sourceGraph.ts';
import { spawnRailedChild } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

const CHILD = path.join(REPO_ROOT, 'test', 'unit', 'config', 'fixtures', 'readTimingChild.ts');
/** The fake .env the child's temp cwd holds (fixtures/readTimingChild.ts reads these four keys). */
const FAKE_ENV_TEXT = 'DASHBOARD_HOST=from-file\nDASHBOARD_PORT=9191\nSNIPE_COOLDOWN_MS=1234\nLOG_LEVEL=debug\n';
const CHILD_TIMEOUT_MS = 110_000;

const TOUCHED = ['DASHBOARD_HOST', 'DASHBOARD_PORT', 'VITEST'] as const;
const saved = new Map<string, string | undefined>(TOUCHED.map((k) => [k, process.env[k]]));

afterEach(() => {
    for (const [k, v] of saved) {
        if (v === undefined) Reflect.deleteProperty(process.env, k);
        else process.env[k] = v;
    }
});

describe('the config readers read process.env on every call (AC-30)', () => {
    it('a text setting read twice with process.env changed between the reads returns both values', () => {
        process.env.DASHBOARD_HOST = 'first-host';
        expect(readEnvText('DASHBOARD_HOST')).toBe('first-host');
        process.env.DASHBOARD_HOST = 'second-host';
        expect(readEnvText('DASHBOARD_HOST')).toBe('second-host');
        delete process.env.DASHBOARD_HOST;
        expect(readEnvText('DASHBOARD_HOST')).toBeUndefined();
    });

    it('a setting an earlier check required is read per call, and an unset one reads as undefined, as the non-null assertion it replaces did', () => {
        process.env.DASHBOARD_HOST = 'first-host';
        expect(readTextAssumedSet('DASHBOARD_HOST')).toBe('first-host');
        process.env.DASHBOARD_HOST = 'second-host';
        expect(readTextAssumedSet('DASHBOARD_HOST')).toBe('second-host');
        delete process.env.DASHBOARD_HOST;
        expect(readTextAssumedSet('DASHBOARD_HOST')).toBeUndefined();
    });

    it('a numeric setting read twice returns both values, and a blank value reads as the default', () => {
        process.env.DASHBOARD_PORT = '9001';
        expect(readEnvNumber('DASHBOARD_PORT')).toBe(9001);
        process.env.DASHBOARD_PORT = '9002';
        expect(readEnvNumber('DASHBOARD_PORT')).toBe(9002);
        process.env.DASHBOARD_PORT = '   ';
        expect(readEnvNumber('DASHBOARD_PORT')).toBe(must(ENV_NUMBER_SPECS.DASHBOARD_PORT, 'the DASHBOARD_PORT spec').default);
    });

    it('the test-runner flag is read on every call, with the truthiness the env loader uses', () => {
        process.env.VITEST = 'true';
        expect(isVitest()).toBe(true);
        process.env.VITEST = '';
        expect(isVitest()).toBe(false);
        delete process.env.VITEST;
        expect(isVitest()).toBe(false);
        process.env.VITEST = '0';
        expect(isVitest()).toBe(true);
    });

    it('the env map the map readers get is the live process environment, so a key changed after the call is read as changed', () => {
        const env = settingsEnv();
        expect(env).toBe(process.env);
        process.env.DASHBOARD_HOST = 'after-the-call';
        expect(readEnvText('DASHBOARD_HOST', env)).toBe('after-the-call');
    });
});

describe('precedence shell, then .env, then default, and .env loads once (AC-30)', () => {
    /** One child run in a NEW temp cwd holding the fake .env; its last stdout line, parsed. */
    function runChild(mode: 'plain' | 'hold-back'): unknown {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-read-timing-'));
        try {
            fs.writeFileSync(path.join(tmp, '.env'), FAKE_ENV_TEXT);
            const r = spawnRailedChild(process.execPath, [CHILD, mode], {
                cwd: tmp,
                withVitestEnv: false,
                envOverrides: { DASHBOARD_HOST: 'from-shell' },
                timeoutMs: CHILD_TIMEOUT_MS,
            });
            expect(r.status, `child status ${String(r.status)}\nstderr:\n${r.stderr.slice(-2000)}`).toBe(0);
            const lines = r.stdout.split(/\r?\n/).filter((l) => l.trim() !== '');
            return JSON.parse(must(lines[lines.length - 1], 'the result line'));
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }

    it('in a railed child whose config init loads a fake .env first: the shell wins, .env fills an unset key, a blank shell value reads as the default, and a second init refuses by name', () => {
        expect(runChild('plain')).toEqual({
            shellBeatsFile: 'from-shell',
            fileFillsUnset: 9191,
            blankShellIsDefault: must(ENV_NUMBER_SPECS.SNIPE_COOLDOWN_MS, 'the SNIPE_COOLDOWN_MS spec').default,
            blankShellText: '',
            logLevel: 'debug',
            secondInit: 'AlreadyInitializedError',
            secondLoadAddsNothing: null,
            vitestFlag: [false, true],
        });
    }, 120_000);

    it("with holdBack ['LOG_LEVEL'] (D-03) the .env LOG_LEVEL stays out of process.env and every other key loads as without it", () => {
        expect(runChild('hold-back')).toEqual({
            shellBeatsFile: 'from-shell',
            fileFillsUnset: 9191,
            blankShellIsDefault: must(ENV_NUMBER_SPECS.SNIPE_COOLDOWN_MS, 'the SNIPE_COOLDOWN_MS spec').default,
            blankShellText: '',
            logLevel: null,
            secondInit: 'AlreadyInitializedError',
            secondLoadAddsNothing: null,
            vitestFlag: [false, true],
        });
    }, 120_000);
});
