// test/unit/env/fixtures/loadEnvProbe.ts
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5, AC-14, AC-15): loads the env loader the way entry points do,
// in a real child process, and reports what each load put into process.env. Run ONLY as a railed child
// started by test/unit/env/loadEnv.test.ts with withVitestEnv false and a NEW temp directory as its cwd,
// holding a fake .env (FAKE_ENV_PROBE_KEY and LOG_LEVEL=debug), so the only .env a load can reach is
// that fake file. The test finds the three modules by what they export and call (test/helpers/
// sourceGraph.ts) and passes their absolute paths, so this probe names no source file.
//
//   ts-node loadEnvProbe.ts <loader> <first entry module> <second entry module> <VITEST case> [--drop-log-level]
//
// VITEST case: unset | empty | 0 | abc | true, applied first. --drop-log-level deletes LOG_LEVEL (the
// rails set it from test/.env.test) so that only the fake .env sets it. Then:
//   1. the first entry module is imported (an entry point's first import);
//   2. every key that import added is deleted again, so a second load that did anything would show;
//   3. the second entry module is imported (one entry point importing another), loadEnvOnce() and
//      loadEnvOnce({ holdBack: [] }) are called, and a fresh copy of the loader module (a duplicate
//      module instance) is loaded and called.
// The last stdout line is JSON: { firstAdded, values, secondAdded }: the keys step 1 added (sorted),
// FAKE_ENV_PROBE_KEY and LOG_LEVEL right after step 1 (null when unset), and the keys step 3 added.
// Each module path is resolved against the repo root and must name a .ts file under src/, or the
// probe refuses it before loading anything (the path confinement test/unit/rails/spawnSites.test.ts
// requires for its computed require, as test/integration/fixtures/loadedModulesProbe.ts has).
//   exit 2  bad arguments, including a module path that is not a .ts file under src/
//   exit 3  the setup-layer .env block is not installed in this process
//   exit 4  a module failed to import

import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const core = require('../../../rails/core.cjs') as { railsStatus(): { envBlockInstalled: boolean } };

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const VITEST_CASES: Readonly<Record<string, string | undefined>> = { unset: undefined, empty: '', '0': '0', abc: 'abc', true: 'true' };
const WATCHED = ['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL'] as const;

function fail(code: number, message: string): never {
    process.stderr.write(`loadEnvProbe: ${message}\n`);
    process.exit(code);
}

function load(id: string): unknown {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require(id);
    } catch (err) {
        return fail(4, `import of ${id} failed: ${String((err as Error).message)}`);
    }
}

/** The absolute path of a .ts module under src/, resolved against the repo root; any other path exits 2. */
function srcModule(arg: string): string {
    const file = path.resolve(REPO_ROOT, arg);
    const rel = path.relative(REPO_ROOT, file);
    const parts = rel.split(path.sep);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel) || parts.includes('node_modules') || !/^src\/.+\.ts$/.test(parts.join('/'))) {
        return fail(2, `refusing ${JSON.stringify(arg)}: only a .ts module under src/ may be loaded`);
    }
    return file;
}

const [loaderArg, firstArg, secondArg, vitestCase, ...flags] = process.argv.slice(2);
if (!loaderArg || !firstArg || !secondArg || vitestCase === undefined || !Object.prototype.hasOwnProperty.call(VITEST_CASES, vitestCase)) {
    fail(2, `usage: <loader> <first> <second> <unset|empty|0|abc|true> [--drop-log-level], got ${JSON.stringify(process.argv.slice(2))}`);
}
if (flags.some((f) => f !== '--drop-log-level')) fail(2, `unknown flag in ${JSON.stringify(flags)}`);
const loaderPath = srcModule(loaderArg);
const firstPath = srcModule(firstArg);
const secondPath = srcModule(secondArg);
if (!core.railsStatus().envBlockInstalled) fail(3, 'the .env block is not installed');

const flag = VITEST_CASES[vitestCase];
if (flag === undefined) delete process.env.VITEST;
else process.env.VITEST = flag;
if (flags.includes('--drop-log-level')) delete process.env.LOG_LEVEL;

const keysNow = (): Set<string> => new Set(Object.keys(process.env));
const addedSince = (before: Set<string>): string[] =>
    Object.keys(process.env)
        .filter((k) => !before.has(k))
        .sort();

const beforeFirst = keysNow();
load(firstPath);
const firstAdded = addedSince(beforeFirst);
const values = Object.fromEntries(WATCHED.map((k) => [k, process.env[k] ?? null]));
for (const k of firstAdded) delete process.env[k];

const beforeSecond = keysNow();
load(secondPath);
const loader = load(loaderPath) as { loadEnvOnce(opts?: { holdBack?: readonly string[] }): void };
loader.loadEnvOnce();
loader.loadEnvOnce({ holdBack: [] });
delete require.cache[require.resolve(loaderPath)];
(load(loaderPath) as typeof loader).loadEnvOnce();
const secondAdded = addedSince(beforeSecond);

process.stdout.write(`\n${JSON.stringify({ firstAdded, values, secondAdded })}\n`);
