// test/realpath/triage/fixtures/preflightDbChild.ts
// Phase 24 plan 24-14 Task 4 (AUD-DB-026, OD-74, D-54, D-51): the child process for
// AUD-DB-026.test.ts. Started only through spawnRailedChild (the rails preload, the inert sentinel
// env, VITEST unset so the production branches run), with DB_PATH pointing at a throwaway temp
// database that the parent holds open, and the working directory in a throwaway temp folder (no
// .env, no .bot-state.json).
//
// It loads the preflight module the way scripts/preflight.ts does (require('src/preflight')) and runs
// only its database step: preflightDryRun on an empty chain registry (no chain check runs, so no RPC
// is asked), with the database path the CLI passes ({ dbPath }). It prints every result as
//   DB_STEP_DONE [{"check":...,"passed":...,"reason":...,"note":...}, ...]
// then exits 0 without closing anything. From the 'exit' event it prints the repo modules the run
// loaded (require.cache, repo-relative; node_modules left out):
//   LOADED ["src/preflight.ts", ...]
// Any setup failure prints FIXTURE_SETUP_ERROR <why> and exits 3 (AC-09).

import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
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

function setupError(why: string): never {
    fs.writeSync(1, `FIXTURE_SETUP_ERROR ${why}\n`);
    process.exit(3);
}

async function main(): Promise<void> {
    const dbPath = process.env.DB_PATH;
    if (!dbPath || !path.isAbsolute(dbPath)) setupError('DB_PATH must be an absolute temp path');
    if (process.env.VITEST) setupError('VITEST is set: this child must run the production branches');
    let mod: typeof import('../../../../src/preflight');
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        mod = require('../../../../src/preflight') as typeof import('../../../../src/preflight');
    } catch (err) {
        setupError(`import of src/preflight failed: ${String((err as Error)?.message ?? err)}`);
    }
    // The CLI's call (scripts/preflight.ts stage 2) on an empty registry: only the database step and
    // the chain-agnostic env rules run.
    const results = await (mod.preflightDryRun as (r: Map<string, never>, o: { dbPath: string }) => Promise<Array<Record<string, unknown>>>)(new Map(), {
        dbPath,
    });
    const shown = results.map((r) => ({ check: r.check, passed: r.passed, reason: r.reason ?? null, note: r.note ?? null }));
    fs.writeSync(1, `DB_STEP_DONE ${JSON.stringify(shown)}\n`);
    process.exit(0);
}

main().catch((err) => setupError(`unexpected: ${String((err as Error)?.message ?? err)}`));
