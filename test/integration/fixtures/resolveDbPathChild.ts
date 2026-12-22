// test/integration/fixtures/resolveDbPathChild.ts
//
// Phase 26 plan 26-04 (AC-25): the child for "AC-25 repo-root anchoring" in
// test/integration/dbGuards.test.ts, started through spawnRailedChild from a folder that is not the
// repo. Prints what the real resolveDbPath makes of ./data/bot.db under the real repo root. Text
// only: nothing is opened.

async function run(): Promise<void> {
    const { resolveDbPath } = await import('../../../src/infra/db/dbPath.ts');
    const { findRepoRoot } = await import('../../../src/infra/repoRoot.ts');
    console.log(resolveDbPath('./data/bot.db', findRepoRoot(), { vitest: false }));
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});

// Makes this file a module, so its run() is its own.
export {};
