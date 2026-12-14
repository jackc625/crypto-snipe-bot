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
// (require.cache, repo-relative, node_modules left out), so the test can show it never loads
// src/utils/db.ts.

import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const preloaded = new Set(Object.keys(require.cache));

process.on('exit', () => {
    const loaded: string[] = [];
    for (const file of Object.keys(require.cache)) {
        if (preloaded.has(file)) continue;
        const rel = path.relative(REPO_ROOT, file);
        if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        const parts = rel.split(path.sep);
        if (parts.includes('node_modules')) continue;
        loaded.push(parts.join('/'));
    }
    loaded.sort();
    fs.writeSync(1, `\nLOADED ${JSON.stringify(loaded)}\n`);
});

if (process.env.VITEST) {
    fs.writeSync(1, 'FIXTURE_SETUP_ERROR VITEST is set: this child runs the script as the operator would\n');
    process.exit(3);
}

async function run(): Promise<void> {
    const { runCli } = await import('../../../scripts/db-upgrade.ts');
    runCli();
}

void run().catch((e) => {
    console.error(e);
    process.exit(1);
});
