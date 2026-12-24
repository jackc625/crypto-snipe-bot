// test/integration/fixtures/dbUpgradeChild.ts
// Phase 24 plan 24-14 Task 6 (D-54, OD-74): the child process for test/integration/dbUpgrade.test.ts.
// Started only through spawnRailedChild (the rails preload, the inert sentinel env, VITEST unset so
// the script runs as the operator would run it), with its working directory a throwaway repo-like
// folder (fixtures/tempRepo.ts) and DB_PATH its data/bot.db.
//
// argv: the script's own arguments (for example --backup-root <folder>). It runs scripts/db-upgrade.ts
// exactly as `npm run db:upgrade -- <args>` does (it loads the script and calls its runCli(), which ends
// the process with its own exit code) and, from the 'exit' event, prints the repo modules the run loaded:
//   LOADED ["scripts/db-upgrade.ts", "src/utils/dbSchema.ts", ...]
//   EVALUATED ["src/env/loadEnv.ts", ...]
// LOADED is every repo module Node loaded (node_modules left out), so the test can show it never
// loads src/utils/db.ts. Node loads the script's whole import graph before it runs any of it, so
// EVALUATED lists the ones that had started to run by the exit: what a refusal let run. Both come from
// test/helpers/recordLoads.ts.

import * as fs from 'node:fs';
import { recordEvaluations, recordLoads, repoLoads } from '../../helpers/recordLoads.ts';

const loads = recordLoads();
const evaluated = recordEvaluations(loads);

process.on('exit', () => {
    fs.writeSync(1, `\nLOADED ${JSON.stringify(repoLoads(loads).sort())}\n`);
    fs.writeSync(1, `EVALUATED ${JSON.stringify(evaluated().sort())}\n`);
});

if (process.env.VITEST) {
    fs.writeSync(1, 'FIXTURE_SETUP_ERROR VITEST is set: this child runs the script as the operator would\n');
    process.exit(3);
}

async function run(): Promise<void> {
    const { runCli } = await import('../../../scripts/db-upgrade.ts');
    runCli();
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
