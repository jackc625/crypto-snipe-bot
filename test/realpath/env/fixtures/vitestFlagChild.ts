// test/realpath/env/fixtures/vitestFlagChild.ts
// Phase 23 plan 23-23 (CHAR-03, AC-27 for the one variable the env matrix never varies in its own
// worker): the env load reads VITEST first (its skip gate), and unsetting it inside a Vitest worker
// would make it load .env from the repo root. So each of its five values runs here, in a railed
// child started by test/realpath/env/envMatrix.test.ts through spawnRailedChild with withVitestEnv
// false and a NEW temp directory as its cwd. That directory holds one fake .env whose only line sets
// FAKE_ENV_PROBE_KEY, so the only .env a load can reach is that fake file.
// Never imported by a test: run only as a child.
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5, Pitfall 4): the config module no longer loads .env; each
// entry point loads it first through the shared loader. So the child does what an entry point does:
// it calls the config init (plan 27-19: src/config/loadEnv.ts initConfig with no hold-back, the same
// VITEST gate the config module had), then loads the config module. The recorded {dotenvLoaded} is
// unchanged.
//
// Usage: node vitestFlagChild.ts <unset | empty | 0 | abc | valid>
// Prints two last lines:
//   loaded-keys: <the keys the loader import added to process.env, sorted, comma-separated>
//   {"dotenvLoaded":<boolean>}, whether FAKE_ENV_PROBE_KEY holds the value the fake file sets once
//   the loader and the config module have loaded.

import { initChildLogger } from '../../../rails/initChild.ts';

export {};

/** The value the fake .env in the child's temp cwd sets (envMatrix.test.ts writes the same text). */
const FAKE_ENV_VALUE = 'from-fake-env-file';
const FAKE_ENV_KEY = 'FAKE_ENV_PROBE_KEY';

/** The five values of AC-27, by case name; `valid` is the value a Vitest process holds. */
const FLAG_CASES: Readonly<Record<string, string | undefined>> = {
    unset: undefined,
    empty: '',
    '0': '0',
    abc: 'abc',
    valid: 'true',
};

const caseName = process.argv[2] ?? '';
if (!Object.prototype.hasOwnProperty.call(FLAG_CASES, caseName)) {
    process.stderr.write(`vitestFlagChild: unknown case ${JSON.stringify(caseName)}\n`);
    process.exit(2);
}
// The first thing the child does: set or delete the flag for this case.
const flagValue = FLAG_CASES[caseName];
if (flagValue === undefined) delete process.env.VITEST;
else process.env.VITEST = flagValue;
if (process.env[FAKE_ENV_KEY] !== undefined) {
    process.stderr.write(`vitestFlagChild: ${FAKE_ENV_KEY} was set before the loader ran\n`);
    process.exit(3);
}
void (async (): Promise<void> => {
    const before = new Set(Object.keys(process.env));
    (await import('../../../../src/config/loadEnv.ts')).initConfig();
    const added = Object.keys(process.env)
        .filter((k) => !before.has(k))
        .sort();
    // Plan 27-17 (OD-63): the config module the boot loads is the settings validation (the legacy CONFIG module is gone).
    await initChildLogger();
    await import('../../../../src/config/requiredEnv.ts');
    process.stdout.write(`loaded-keys: ${added.join(',')}\n`);
    process.stdout.write(`${JSON.stringify({ dotenvLoaded: process.env[FAKE_ENV_KEY] === FAKE_ENV_VALUE })}\n`);
})().catch((e: unknown) => {
    process.stderr.write(`vitestFlagChild: the loader or the config module failed to load: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(4);
});
