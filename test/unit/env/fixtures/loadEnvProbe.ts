// test/unit/env/fixtures/loadEnvProbe.ts
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5, AC-14, AC-15): loads the env loader the way entry points do,
// in a real child process, and reports what each load put into process.env. Run ONLY as a railed child
// started by test/unit/env/loadEnv.test.ts with withVitestEnv false and a NEW temp directory as its cwd,
// holding a fake .env (FAKE_ENV_PROBE_KEY and LOG_LEVEL=debug), so the only .env a load can reach is
// that fake file. The test finds the loader module by what it exports (test/helpers/sourceGraph.ts) and
// passes its absolute path, so this probe names no source file.
//
// Phase 27 plan 27-19 (D-08, AC-24, AC-30): an entry point loads .env through the config init,
// initConfig(), no longer through a side-effect import of an entry module (both deleted). The variants
// are the init's two forms: plain (no hold-back) and legacy (holdBack ['LOG_LEVEL'], D-03).
//
//   node loadEnvProbe.ts <loader> <first variant> <second variant> <VITEST case> [--drop-log-level] [--dotenv-shell]
//
// VITEST case: unset | empty | 0 | abc | true, applied first. --drop-log-level deletes LOG_LEVEL (the
// rails set it from test/.env.test) so that only the fake .env sets it. --dotenv-shell (25-REVIEW
// IN-01, OD-77) plants DOTENV_ENCODING=utf16le, DOTENV_DEBUG=true and DOTENV_FAST=true, the shell
// variables dotenv 18 reads when the loader does not pass those options (the rails scrub DOTENV_* at
// preload, so they are set here, after the rails install), and wraps dotenv's exported parse with a
// pass-through that records the `fast` option each call receives (dotenv's config calls parse through
// that same export); the result then also carries parseFast. Then:
//   1. the config init runs in the first variant (an entry point's first call);
//   2. every key that init added is deleted again, so a second load that did anything would show;
//   3. the config init is called again in the second variant (it must refuse with
//      AlreadyInitializedError, or the probe exits 4), loadEnvOnce() and loadEnvOnce({ holdBack: [] })
//      are called, and a fresh copy of the loader module (a duplicate module instance) is loaded and its
//      config init (the second variant) and loadEnvOnce() are called.
// The last stdout line is JSON: { firstAdded, values, secondAdded[, parseFast] }: the keys step 1 added
// (sorted), FAKE_ENV_PROBE_KEY and LOG_LEVEL right after step 1 (null when unset), the keys step 3
// added, and with --dotenv-shell the `fast` option of every dotenv parse call (null when absent).
// The loader path is resolved against the repo root and must name a .ts file under src/, or the
// probe refuses it before loading anything (the path confinement test/unit/rails/spawnSites.test.ts
// requires for its computed import(), as test/integration/fixtures/loadedModulesProbe.ts has).
//   exit 2  bad arguments, including a module path that is not a .ts file under src/
//   exit 3  the setup-layer .env block is not installed in this process
//   exit 4  a module failed to import, or the second config init did not refuse by name

import { createRequire } from 'node:module';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { must } from '../../../helpers/must.ts';

const core = createRequire(import.meta.filename)('../../../rails/core.cjs') as { railsStatus(): { envBlockInstalled: boolean } };

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');

const VITEST_CASES: Readonly<Record<string, string | undefined>> = { unset: undefined, empty: '', '0': '0', abc: 'abc', true: 'true' };
const WATCHED = ['FAKE_ENV_PROBE_KEY', 'LOG_LEVEL'] as const;

function fail(code: number, message: string): never {
    process.stderr.write(`loadEnvProbe: ${message}\n`);
    process.exit(code);
}

/** Import one module by its path; `query` gives a fresh copy of it (Node keeps ES modules by URL). */
async function load(id: string, query = ''): Promise<unknown> {
    const url = pathToFileURL(id).href + query;
    try {
        return await import(url);
    } catch (err) {
        return fail(4, `import of ${id} failed: ${String((err as { message?: unknown }).message)}`);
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

/** The config init's two forms (D-03): plain loads every key; legacy holds LOG_LEVEL back. */
const VARIANTS: Readonly<Record<string, { holdBack?: readonly string[] }>> = { plain: {}, legacy: { holdBack: ['LOG_LEVEL'] } };

const [loaderArg, firstArg, secondArg, vitestCase, ...flags] = process.argv.slice(2);
if (
    !loaderArg ||
    !Object.prototype.hasOwnProperty.call(VARIANTS, firstArg ?? '') ||
    !Object.prototype.hasOwnProperty.call(VARIANTS, secondArg ?? '') ||
    vitestCase === undefined ||
    !Object.prototype.hasOwnProperty.call(VITEST_CASES, vitestCase)
) {
    fail(2, `usage: <loader> <plain|legacy> <plain|legacy> <unset|empty|0|abc|true> [--drop-log-level], got ${JSON.stringify(process.argv.slice(2))}`);
}
if (flags.some((f) => f !== '--drop-log-level' && f !== '--dotenv-shell')) fail(2, `unknown flag in ${JSON.stringify(flags)}`);
const loaderPath = srcModule(loaderArg);
const firstOpts = must(VARIANTS[must(firstArg, 'the first variant argument')], 'the first config variant');
const secondOpts = must(VARIANTS[must(secondArg, 'the second variant argument')], 'the second config variant');
if (!core.railsStatus().envBlockInstalled) fail(3, 'the .env block is not installed');

const flag = VITEST_CASES[vitestCase];
if (flag === undefined) delete process.env.VITEST;
else process.env.VITEST = flag;
if (flags.includes('--drop-log-level')) delete process.env.LOG_LEVEL;

const dotenvShell = flags.includes('--dotenv-shell');
const parseFast: Array<boolean | null> = [];
if (dotenvShell) {
    process.env.DOTENV_ENCODING = 'utf16le';
    process.env.DOTENV_DEBUG = 'true';
    process.env.DOTENV_FAST = 'true';
    // The package's own exports object, the one its config() reads parse from.
    const dotenv = createRequire(import.meta.filename)('dotenv') as { parse: (src: string | Buffer, opts?: { fast?: unknown }) => Record<string, string> };
    const realParse = dotenv.parse;
    dotenv.parse = (src, opts) => {
        parseFast.push(typeof opts?.fast === 'boolean' ? opts.fast : null);
        return realParse(src, opts);
    };
}

const keysNow = (): Set<string> => new Set(Object.keys(process.env));
const addedSince = (before: Set<string>): string[] =>
    Object.keys(process.env)
        .filter((k) => !before.has(k))
        .sort();

interface Loader {
    initConfig(opts?: { holdBack?: readonly string[] }): void;
    loadEnvOnce(opts?: { holdBack?: readonly string[] }): void;
}

async function run(): Promise<void> {
    const loader = (await load(loaderPath)) as Loader;
    const beforeFirst = keysNow();
    loader.initConfig(firstOpts);
    const firstAdded = addedSince(beforeFirst);
    const values = Object.fromEntries(WATCHED.map((k) => [k, process.env[k] ?? null]));
    for (const k of firstAdded) Reflect.deleteProperty(process.env, k);

    const beforeSecond = keysNow();
    let refused = '';
    try {
        loader.initConfig(secondOpts);
    } catch (e) {
        refused = e instanceof Error ? e.name : String(e);
    }
    if (refused !== 'AlreadyInitializedError') fail(4, `the second config init did not refuse by name (got ${JSON.stringify(refused)})`);
    loader.loadEnvOnce();
    loader.loadEnvOnce({ holdBack: [] });
    const copy = (await load(loaderPath, '?copy=1')) as Loader;
    if (copy.loadEnvOnce === loader.loadEnvOnce) fail(4, 'the second copy of the loader is the first one');
    copy.initConfig(secondOpts);
    copy.loadEnvOnce();
    const secondAdded = addedSince(beforeSecond);

    process.stdout.write(`\n${JSON.stringify(dotenvShell ? { firstAdded, values, secondAdded, parseFast } : { firstAdded, values, secondAdded })}\n`);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
