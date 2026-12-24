// test/unit/rails/fixtures/ledgerRunChild.ts
//
// Phase 26 plan 26-04: the real setup() and teardown of test/rails/ledgerRun.ts in a process of their
// own, so a case run id never touches the live run's ledger. Started only by
// test/unit/rails/forkLedgerProject.test.ts through spawnRailedChild, with a ledgerRunId.
//
// Args: <project name>. The project object Vitest passes to a globalSetup carries the project's name;
// ledgerRun also accepts it under config.name. Both are given, as Vitest's TestProject has both.

async function run(): Promise<void> {
    const name = process.argv[2];
    const { setup } = await import('../../../rails/ledgerRun.ts');
    const teardown = setup({ name, config: { name } });
    teardown();
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});

// Makes this file a module, so its run() is its own.
export {};
