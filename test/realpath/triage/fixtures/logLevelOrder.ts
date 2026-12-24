// test/realpath/triage/fixtures/logLevelOrder.ts
// Phase 23 plan 23-13 Task 3 (AUDIT-02): the child process for AUD-DB-005.test.ts. Started only
// through spawnRailedChild with VITEST unset (withVitestEnv: false), so the env loader takes its
// production branch and reads .env, from a throwaway working folder whose inert .env sets
// LOG_LEVEL=debug and one probe key (the real .env is never involved; the rails block it underneath).
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5; D-03): it loads what the bot loads, in the bot's order: the
// config init src/app/main.ts calls first (plan 27-19: src/config/loadEnv.ts initConfig with LOG_LEVEL
// held back), then src/utils/logger (the bot's first project module after its direct-entry guard), then
// src/config.
//
// The first statement deletes LOG_LEVEL: the child's sentinel env sets it (test/.env.test), and a
// shell value always wins over the file, so without the delete the file's value could never apply.
// The modules are imported dynamically, so nothing loads before the delete. It prints one JSON line,
// { vitest, envFileLoaded, levelInProcessEnv, loggerLevel }:
//   vitest             whether VITEST was set (must be false, or the proof says nothing about
//                      production);
//   envFileLoaded      whether the .env file's probe key reached process.env (the loader really
//                      read the file);
//   levelInProcessEnv  process.env.LOG_LEVEL after the loader and src/config loaded;
//   loggerLevel        the level of the logger src/utils/logger.ts created.
// A failed import prints FIXTURE_SETUP_ERROR <why> and exits 3, so the parent reports it as a real
// failure (AC-09).

import { initChildLogger } from '../../../rails/initChild.ts';

delete process.env.LOG_LEVEL;

const PROBE_KEY = 'FAKE_ENV_PROBE_KEY';
const PROBE_VALUE = 'from-fake-env-file';

function setupError(why: string): never {
    process.stdout.write(`FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

async function main(): Promise<void> {
    const vitestSet = !!process.env.VITEST;
    try {
        (await import('../../../../src/config/loadEnv.ts')).initConfig({ holdBack: ['LOG_LEVEL'] });
    } catch (err) {
        setupError(`import of the env loader failed: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`);
    }
    let loggerLevel: string;
    try {
        const { logger } = await import('../../../../src/infra/logger.ts');
        await initChildLogger();
        loggerLevel = logger.level;
    } catch (err) {
        setupError(`import of src/utils/logger failed: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`);
    }
    try {
        // Plan 27-17 (OD-63): the settings validation, the config module the boot loads (the legacy CONFIG module is gone).
        await import('../../../../src/config/requiredEnv.ts');
    } catch (err) {
        setupError(`import of src/config failed: ${String((err as { message?: unknown } | null | undefined)?.message ?? err)}`);
    }
    const envFileLoaded = process.env[PROBE_KEY] === PROBE_VALUE;
    const levelInProcessEnv = process.env.LOG_LEVEL ?? null;
    process.stdout.write(`${JSON.stringify({ vitest: vitestSet, envFileLoaded, levelInProcessEnv, loggerLevel })}\n`);
    process.exit(0);
}

main().catch((err: unknown) => setupError(String((err as { message?: string } | null | undefined)?.message ?? err)));

// Makes this file a module, so its names stay out of the global scope (it has no static import).
export {};
