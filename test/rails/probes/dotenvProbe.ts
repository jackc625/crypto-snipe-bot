// test/rails/probes/dotenvProbe.ts
// Phase 22 plan 22-10 Task 2 - SAFE-02 src layer, D-01: loads one module in a real child
// process and prints how many .env read attempts the setup layer recorded. Run ONLY as a
// railed child through test/rails/spawnRailedChild.ts.
//
//   node test/rails/probes/dotenvProbe.ts loader|config|notifier
//
// Phase 25 plan 25-15 (CLEAN-04, SPEC R5): the src/ dotenv site is the shared env loader.
//   loader    the config init (src/config/loadEnv.ts initConfig, plan 27-19), what an entry point
//             calls first: the one src/ site that reads .env, under its VITEST gate.
//   config,   the config module or the notifier loaded alone: neither reads .env any more, so
//   notifier  either one makes zero attempts with VITEST unset too.
//
// The last stdout line is a bare number, the env-read-blocked entries in this process's
// ledger. It is printed only after the target really loaded, so a probe that cannot load its
// target can never read as "0 attempts" (review concern L239@e2e59f6):
//   exit 2  unknown target argument
//   exit 3  the setup-layer .env block is not installed in this process
//   exit 4  the target module failed to import (including a wrong path)
//   exit 5  this process's ledger holds no worker-start entry (the count would be meaningless)

import { createRequire } from 'node:module';

const core = createRequire(import.meta.filename)('../core.cjs') as {
    railsStatus(): { envBlockInstalled: boolean };
    readLedger(): Array<{ kind: string }>;
};

// test/rails/probes/ is three levels below the repo root.
const TARGETS: Record<string, () => Promise<unknown>> = {
    loader: async () => {
        (await import('../../../src/config/loadEnv.ts')).initConfig();
    },
    // Plan 27-17 (OD-63): the config module the boot loads first is the settings validation (the legacy CONFIG module is gone).
    config: () => import('../../../src/config/requiredEnv.ts'),
    notifier: () => import('../../../src/infra/notifier.ts'),
};

async function run(): Promise<void> {
    const target = process.argv.at(2);
    const load = target !== undefined && Object.prototype.hasOwnProperty.call(TARGETS, target) ? TARGETS[target] : undefined;
    if (!load) {
        process.stderr.write(`dotenvProbe: unknown target ${String(target)}\n`);
        process.exit(2);
    }
    if (!core.railsStatus().envBlockInstalled) {
        process.stderr.write('dotenvProbe: the .env block is not installed\n');
        process.exit(3);
    }
    try {
        await load();
    } catch (err) {
        process.stderr.write(`dotenvProbe: import of ${String(target)} failed: ${(err as Error).message}\n`);
        process.exit(4);
    }
    const ledger = core.readLedger();
    if (!ledger.some((e) => e.kind === 'worker-start')) {
        process.stderr.write('dotenvProbe: this process has no rail ledger entries\n');
        process.exit(5);
    }
    process.stdout.write(`\n${ledger.filter((e) => e.kind === 'env-read-blocked').length}\n`);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
