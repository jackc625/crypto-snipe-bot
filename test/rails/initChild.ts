// test/rails/initChild.ts
//
// Phase 27 plan 27-18 (STRUCT-04; CONTEXT D-08, D-15): the explicit inits for the test children that run the bot's
// modules in a plain Node process (spawned by a test, no Vitest, so test/rails/initSetup.ts does not reach them).
// A child is an entry like app/main.ts and the scripts: it calls each init once, where that module opened before,
// with the input the module read then. Never imported by a test file.

/** The logger (D-15), at the level it read from LOG_LEVEL when it loaded. Before the database: its init can log. */
export async function initChildLogger(): Promise<void> {
    const { initLogger } = await import('../../src/infra/logger.ts');
    initLogger({ level: process.env.LOG_LEVEL });
}

/** The database (D-08), on the path the module computed when it loaded: DB_PATH and the Vitest flag, read now. */
export async function initChildDb(): Promise<void> {
    const { initDb } = await import('../../src/infra/db/index.ts');
    initDb({ path: process.env.DB_PATH, vitest: !!process.env.VITEST });
}

/**
 * Plan 27-19 (D-08): the settings validation (on the root logger), then the risk limits, the exit config and the
 * API, each run once where the bot's modules ran them as they loaded: called after the child loaded the bot's
 * modules.
 */
export async function initChildBotConfigs(): Promise<void> {
    (await import('../../src/config/requiredEnv.ts')).validateEnvVars((await import('../../src/infra/logger.ts')).logger);
    (await import('../../src/risk/riskConfig.ts')).initRiskConfig();
    (await import('../../src/exit/config.ts')).initExitConfig();
    (await import('../../src/api/init.ts')).initApi();
}
