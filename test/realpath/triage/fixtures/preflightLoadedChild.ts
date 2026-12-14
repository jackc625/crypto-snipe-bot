// test/realpath/triage/fixtures/preflightLoadedChild.ts
// Phase 24 plan 24-14 Task 3 (AC-61; review L335@0b6e6a0): the child process for
// test/realpath/preflightKeys.test.ts. Started only through spawnRailedChild (VITEST unset, a
// throwaway working folder so no .env is found, DB_PATH a temp database, sentinel env plus
// envOverrides). It runs the operator CLI exactly as `npm run preflight` does (it loads
// scripts/preflight.ts and calls its runCli(), which ends the process with its own exit code) and, from
// the 'exit' event, prints the modules the run loaded:
//   LOADED ["src/utils/envNumber.ts", "node_modules/dotenv/lib/main.js", ...]
// every require.cache entry added after this fixture started, repo-relative with forward slashes,
// node_modules entries included (unlike test/integration/fixtures/loadedModulesProbe.ts), so a test
// can assert that a settings failure stops before the Telegram client, the logger or the chain
// registry is loaded.
//
// argv: [KEY=VALUE ...] sets keys that test/.env.test does not carry (so spawnRailedChild's
// envOverrides cannot name them: a key a Phase 24 fix deleted, such as MEV_MAX_PRIORITY_FEE_GWEI)
// in this process's own env before the CLI loads, the way an operator's stale .env line would.

import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const preloaded = new Set(Object.keys(require.cache));

process.on('exit', () => {
    const loaded: string[] = [];
    for (const file of Object.keys(require.cache)) {
        if (preloaded.has(file)) continue;
        const rel = path.relative(REPO_ROOT, file);
        if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        loaded.push(rel.split(path.sep).join('/'));
    }
    loaded.sort();
    fs.writeSync(1, `\nLOADED ${JSON.stringify(loaded)}\n`);
});

if (process.env.VITEST) {
    fs.writeSync(1, 'FIXTURE_SETUP_ERROR VITEST is set: this child must run the production branches\n');
    process.exit(3);
}
for (const pair of process.argv.slice(2)) {
    const eq = pair.indexOf('=');
    if (eq <= 0 || !/^[A-Z][A-Z0-9_]*$/.test(pair.slice(0, eq))) {
        fs.writeSync(1, `FIXTURE_SETUP_ERROR bad KEY=VALUE argument ${JSON.stringify(pair)}\n`);
        process.exit(3);
    }
    process.env[pair.slice(0, eq)] = pair.slice(eq + 1);
}
// The CLI reads its own flags from process.argv; it gets none here.
process.argv.splice(2);

async function run(): Promise<void> {
    const { runCli } = await import('../../../../scripts/preflight.ts');
    runCli();
}

void run().catch((e) => {
    console.error(e);
    process.exit(1);
});
