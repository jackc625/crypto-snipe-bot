// test/unit/config/fixtures/readTimingChild.ts
// Phase 27 plan 27-16 (QUAL-04, AC-30): the child test/unit/config/readTiming.test.ts starts through
// spawnRailedChild with VITEST unset, DASHBOARD_HOST=from-shell in its shell and a NEW temp directory
// as its cwd, holding a fake .env (DASHBOARD_HOST=from-file, DASHBOARD_PORT=9191,
// SNIPE_COOLDOWN_MS=1234). Never imported by a test: run only as a child.
//
// Before the loader: DASHBOARD_PORT is removed from the shell (unset) and SNIPE_COOLDOWN_MS is set
// blank. Then it loads .env as an entry point does (the plain loader first), reads through the config
// readers, removes DASHBOARD_PORT again and calls the loader a second time.
// Prints one last line: the JSON of what it read.

export {};

delete process.env.DASHBOARD_PORT;
process.env.SNIPE_COOLDOWN_MS = '';

void (async (): Promise<void> => {
    await import('../../../../src/config/load.ts');
    const config = await import('../../../../src/config/envNumber.ts');
    const { loadEnvOnce } = await import('../../../../src/config/loadEnv.ts');
    const shellBeatsFile = config.readEnvText('DASHBOARD_HOST');
    const fileFillsUnset = config.readEnvNumber('DASHBOARD_PORT');
    const blankShellIsDefault = config.readEnvNumber('SNIPE_COOLDOWN_MS');
    const blankShellText = config.readEnvText('SNIPE_COOLDOWN_MS');
    delete process.env.DASHBOARD_PORT;
    loadEnvOnce();
    const secondLoadAddsNothing = config.readEnvText('DASHBOARD_PORT') ?? null;
    const vitestBefore = config.isVitest();
    process.env.VITEST = '1';
    const vitestAfter = config.isVitest();
    process.stdout.write(
        `${JSON.stringify({ shellBeatsFile, fileFillsUnset, blankShellIsDefault, blankShellText, secondLoadAddsNothing, vitestFlag: [vitestBefore, vitestAfter] })}\n`,
    );
})().catch((e: unknown) => {
    process.stderr.write(`readTimingChild: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(4);
});
