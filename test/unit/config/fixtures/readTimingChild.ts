// test/unit/config/fixtures/readTimingChild.ts
// Phase 27 plan 27-16 (QUAL-04, AC-30): the child test/unit/config/readTiming.test.ts starts through
// spawnRailedChild with VITEST unset, DASHBOARD_HOST=from-shell in its shell and a NEW temp directory
// as its cwd, holding a fake .env (DASHBOARD_HOST=from-file, DASHBOARD_PORT=9191,
// SNIPE_COOLDOWN_MS=1234, LOG_LEVEL=debug). Never imported by a test: run only as a child.
//
// Before the config init: DASHBOARD_PORT and LOG_LEVEL are removed from the shell (unset) and
// SNIPE_COOLDOWN_MS is set blank. Then it loads .env as an entry point does: plan 27-19 (D-08, AC-24,
// AC-30), the config init (initConfig) as its first call, with no hold-back (argv `plain`) or with
// LOG_LEVEL held back (argv `hold-back`, D-03). It reads through the config readers, removes
// DASHBOARD_PORT again, calls the config init a second time (which must refuse by name) and the loader
// a second time (which must add nothing).
// Prints one last line: the JSON of what it read.

export {};

const mode = process.argv.at(2);
if (mode !== 'plain' && mode !== 'hold-back') {
    process.stderr.write(`readTimingChild: unknown mode ${String(mode)} (plain or hold-back)\n`);
    process.exit(2);
}

delete process.env.DASHBOARD_PORT;
delete process.env.LOG_LEVEL;
process.env.SNIPE_COOLDOWN_MS = '';

void (async (): Promise<void> => {
    const { initConfig, loadEnvOnce } = await import('../../../../src/config/loadEnv.ts');
    initConfig(mode === 'hold-back' ? { holdBack: ['LOG_LEVEL'] } : {});
    const config = await import('../../../../src/config/envNumber.ts');
    const shellBeatsFile = config.readEnvText('DASHBOARD_HOST');
    const fileFillsUnset = config.readEnvNumber('DASHBOARD_PORT');
    const blankShellIsDefault = config.readEnvNumber('SNIPE_COOLDOWN_MS');
    const blankShellText = config.readEnvText('SNIPE_COOLDOWN_MS');
    const logLevel = config.readEnvText('LOG_LEVEL') ?? null;
    delete process.env.DASHBOARD_PORT;
    let secondInit: string | null = null;
    try {
        initConfig();
    } catch (e) {
        secondInit = e instanceof Error ? e.name : String(e);
    }
    loadEnvOnce();
    const secondLoadAddsNothing = config.readEnvText('DASHBOARD_PORT') ?? null;
    const vitestBefore = config.isVitest();
    process.env.VITEST = '1';
    const vitestAfter = config.isVitest();
    process.stdout.write(
        `${JSON.stringify({ shellBeatsFile, fileFillsUnset, blankShellIsDefault, blankShellText, logLevel, secondInit, secondLoadAddsNothing, vitestFlag: [vitestBefore, vitestAfter] })}\n`,
    );
})().catch((e: unknown) => {
    process.stderr.write(`readTimingChild: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(4);
});
