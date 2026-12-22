// test/integration/fixtures/loadedModulesProbe.ts
//
// Phase 23 plan 23-31 (CHAR-06, SPEC Requirement 8): a railed child that loads one repo module
// and records which repo modules the load pulled in, as Node loaded them (test/helpers/recordLoads.ts).
// A test reads that record instead of the module's source text, so a check written on it
// keeps working when a file moves and fails when the behavior is gone.
//
// Usage (always through test/rails/spawnRailedChild.ts):
//   node test/integration/fixtures/loadedModulesProbe.ts <outFile> <module> [--run]
//     <outFile>  an absolute path under os.tmpdir(); the record is written there as JSON:
//                { loaded: [{ file, exports }] }, in load order, file repo-relative with forward
//                slashes, exports the module's own export names as its source declares them.
//     <module>   the module to load, repo-relative or absolute; only a .ts file under src/ or
//                scripts/ is accepted (exit 3 otherwise).
//     --run      call the loaded module's exported runCli() and let it run to its own end (a CLI that
//                calls process.exit itself); exit 3 when the module exports no runCli.
//                Without it the probe exits 0 as soon as the load returns, so a module that leaves
//                a handle open cannot keep the child alive.
//
// The record holds only the repo modules that Node loaded after the probe started: <module> and what
// its load (and, with --run, its run) pulled in. The record is written from the 'exit' event, so it is
// also written when the loaded module ends the process. A module whose load threw is in the record too,
// so a test that relies on it also checks the child's exit status (a failed load exits 1).

import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { recordLoads, repoLoads, repoRelative } from '../../helpers/recordLoads.ts';
import { exportedNames, parseSource, REPO_ROOT } from '../../helpers/sourceGraph.ts';

const [outFile, target, ...flags] = process.argv.slice(2);

if (outFile === undefined || target === undefined || flags.some((f) => f !== '--run')) {
    process.stderr.write('loadedModulesProbe: usage <outFile> <module> [--run]\n');
    process.exit(3);
}

// Whatever was loaded before this call (the probe, its helpers and the NODE_OPTIONS preloads: the
// rails, the env-overrides module, an in-memory mutant's hook) is not "loaded with" <module>.
const loads = recordLoads();

process.on('exit', () => {
    const loaded = repoLoads(loads).map((file) => {
        const source = loads.get(path.join(REPO_ROOT, file)) ?? '';
        return { file, exports: [...exportedNames(parseSource(file, source))].sort() };
    });
    fs.writeFileSync(outFile, JSON.stringify({ loaded }), 'utf8');
});

// One of the computed imports test/unit/rails/spawnSites.test.ts allows by name (COMPUTED_IMPORT_FILES):
// only a TypeScript module under src/ or scripts/ may be loaded.
const targetFile = path.resolve(REPO_ROOT, target);
const targetRel = repoRelative(targetFile);
if (targetRel === null || targetRel.split('/').includes('node_modules') || !/^(src|scripts)\/.+\.ts$/.test(targetRel)) {
    process.stderr.write(`loadedModulesProbe: refusing ${JSON.stringify(target)}: only a .ts module under src/ or scripts/ may be loaded\n`);
    process.exit(3);
}

async function run(): Promise<void> {
    const loadedModule = (await import(pathToFileURL(targetFile).href)) as { runCli?: unknown };
    if (!flags.includes('--run')) process.exit(0);
    if (typeof loadedModule.runCli !== 'function') {
        process.stderr.write(`loadedModulesProbe: ${String(targetRel)} exports no runCli(), so --run has nothing to run\n`);
        process.exit(3);
    }
    Reflect.apply(loadedModule.runCli, loadedModule, []);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
