// test/realpath/triage/fixtures/deliberateLauncherEntry.ts
// Phase 24 plan 24-27 (AUD-EXIT-044, D-258): the railed child's entry for the launcher worlds
// (fixtures/deliberateLauncher.ts). Not a test file. Started only by withLauncher through
// spawnRailedChildAsync:
//   node <this file> <preload> <chain> <tokenAddress> <amountEth>
//
// It runs the REAL scripts/deliberate-buy.ts launcher in this process (its own module, loaded by its
// literal path, with process.argv set to exactly what `node scripts/deliberate-buy.ts <chain> <token>
// <amount>` gives it), after one change to this process's environment: `--require <preload>` is appended
// to NODE_OPTIONS, which the launcher's bot process (src/main.ts, started with the inherited environment)
// reads. <preload> is the temp module the parent wrote (`require(launcherForwardSeam.cjs).install(<url>)`,
// fixtures/launcherForwardSeam.cjs), so the bot process forwards its hardcoded relay calls to the parent's
// stand-in. The rails entry stays first on NODE_OPTIONS (checked below, fail closed), so the bot process
// loads the rails, then the env overrides, then the seam, before its first import. Nothing in src/ or
// scripts/ is changed.
//
// Lines on stdout: LAUNCHER_ENTRY_ERROR <reason> on a setup problem (exit 2); everything else is the
// launcher's and the bot's own output.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { must } from '../../../helpers/must.ts';

function fail(reason: string): never {
    fs.writeSync(1, `LAUNCHER_ENTRY_ERROR ${reason}\n`);
    process.exit(2);
}

async function run(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length !== 4) fail(`expected <preload> <chain> <tokenAddress> <amountEth>, got ${args.length} arguments`);
    // Four arguments (checked above).
    const preload = must(args[0], 'the preload argument');
    const chain = must(args[1], 'the chain argument');
    const token = must(args[2], 'the token argument');
    const amount = must(args[3], 'the amount argument');
    const tmp = fs.realpathSync.native(os.tmpdir());
    const rel = path.relative(tmp, path.resolve(preload));
    if (!path.isAbsolute(preload) || rel === '' || rel.startsWith('..') || path.isAbsolute(rel) || !preload.endsWith('.cjs'))
        fail(`the preload is not a .cjs file inside the temp folder: ${JSON.stringify(preload)}`);
    if (!fs.existsSync(preload)) fail(`the preload does not exist: ${JSON.stringify(preload)}`);
    // The rails entry must already be first on NODE_OPTIONS (spawnRailedChild puts it there): the seam is
    // only ever added after it.
    const railsEntry = path.resolve(import.meta.dirname, '../../../rails/preload.cjs');
    const current = process.env.NODE_OPTIONS ?? '';
    if (!current.startsWith(`--require ${JSON.stringify(railsEntry)}`)) fail(`NODE_OPTIONS does not start with the rails entry: ${JSON.stringify(current)}`);
    process.env.NODE_OPTIONS = `${current} --require ${JSON.stringify(preload)}`;

    const launcher = path.resolve(import.meta.dirname, '../../../../scripts/deliberate-buy.ts');
    if (!fs.existsSync(launcher)) fail(`no launcher at ${launcher}`);
    const resolved = fileURLToPath(import.meta.resolve('../../../../scripts/deliberate-buy.ts'));
    if (path.resolve(resolved) !== launcher) fail(`scripts/deliberate-buy resolved to ${resolved}, not ${launcher}`);
    process.argv = [must(process.argv[0], 'process.argv[0]'), launcher, chain, token, amount];
    // The real launcher, started the way its main guard starts it.
    const { runCli } = await import('../../../../scripts/deliberate-buy.ts');
    runCli();
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
