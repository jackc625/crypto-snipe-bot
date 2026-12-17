// test/rails/initChild.ts
//
// Phase 27 plan 27-18 (STRUCT-04; CONTEXT D-08): the explicit inits for the test children that run the bot's
// modules in a plain Node process (spawned by a test, no Vitest, so test/rails/initSetup.ts does not reach them).
// A child is an entry like app/main.ts and the scripts: it calls each init once, where that module opened before,
// with the input the module read then. Never imported by a test file.

/** The database (D-08), on the path the module computed when it loaded: DB_PATH and the Vitest flag, read now. */
export async function initChildDb(): Promise<void> {
    const { initDb } = await import('../../src/infra/db/index.ts');
    initDb({ path: process.env.DB_PATH, vitest: !!process.env.VITEST });
}
