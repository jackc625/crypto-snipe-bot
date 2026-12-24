// test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts
// Phase 24 plan 24-03 Task 11 (R3, AC-16): the bot process that runs an exit and is KILLED in the
// middle of it. Not a test file. Started only by test/realpath/triage/AUD-EXIT-017.test.ts through
// spawnRailedChildAsync (the rails preload, the inert sentinel env, loopback-only network):
//   node <this file>
//
// It is the bot after a restart: it opens the real src/utils/db on DB_PATH (the parent's temp-file
// database, checked to be inside the OS temp folder), builds the base chain context exactly as boot
// does (the real buildChainRegistry and createChainContext; BASE_RPC_URL is the parent's loopback
// node, BASE_WS_URL is empty), and calls the real resumeMultiChainMonitoring, which re-arms the exit
// monitor of the open position from its exit_state row. Its sentinel PRIVATE_KEY is the parent's
// bot wallet, so it is the same bot. Then it only lives: its real 5 s exit poll runs on real time
// against the parent's node, and the parent moves the pool so an exit fires, holds one RPC call at
// the named point and kills this process there (killProcessTree): the crash is a real process
// death, never simulated in process.
//
// Lines on stdout: the real logger's JSON lines (the parent reads their `op` fields as the marker of
// where the exit got to), then CHILD_RESUMED once the resume was called. A setup problem prints
// CHILD_ERROR <reason> and exits non-zero; if it is never killed it exits on its own after
// LIFETIME_MS with CHILD_NOT_KILLED (a failed proof, never a pass). Output goes straight to fd 1:
// process.stdout on a Windows pipe is asynchronous and would not flush before process.exit.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadBotModules } from '../../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../../rails/initChild.ts';
import { must } from '../../../helpers/must.ts';

const LIFETIME_MS = 100_000;

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function fail(code: number, reason: string): never {
    say(`CHILD_ERROR ${reason}`);
    process.exit(code);
}

async function main(): Promise<void> {
    const rpc = process.env.BASE_RPC_URL ?? '';
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(rpc)) fail(2, `BASE_RPC_URL is not a harness loopback URL: ${JSON.stringify(rpc)}`);
    if (process.env.ENABLED_CHAINS !== 'base') fail(2, `ENABLED_CHAINS is not base: ${JSON.stringify(process.env.ENABLED_CHAINS)}`);
    const dbPath = process.env.DB_PATH ?? '';
    const rel = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(dbPath));
    if (!path.isAbsolute(dbPath) || rel === '' || rel.startsWith('..') || path.isAbsolute(rel))
        fail(2, `DB_PATH is not a file inside the temp folder: ${JSON.stringify(dbPath)}`);
    if (!fs.existsSync(dbPath)) fail(2, `DB_PATH does not exist: ${JSON.stringify(dbPath)}`);

    // Imported only after the checks above: db.ts opens the file at import.
    const db = await import('../../../../src/infra/db/index.ts');
    await initChildLogger();
    await initChildDb();
    if (path.resolve(db.getDbFilePath()) !== path.resolve(dbPath)) fail(3, `src/utils/db opened ${db.getDbFilePath()}, not ${dbPath}`);
    const bot = await loadBotModules();
    await initChildBotConfigs();
    const reg = await import('../../../../src/chain/index.ts');
    const cfg = reg.buildChainRegistry().get('base');
    if (!cfg || !cfg.enabled) fail(3, 'the real registry has no enabled base chain');
    const ctx = reg.createChainContext(cfg);
    bot.resumeMultiChainMonitoring([ctx]).catch((e: unknown) => fail(1, `resumeMultiChainMonitoring rejected: ${e instanceof Error ? e.message : String(e)}`));
    say('CHILD_RESUMED');
    setTimeout(() => {
        say('CHILD_NOT_KILLED');
        process.exit(4);
    }, LIFETIME_MS);
}

main().catch((e: unknown) => fail(1, must(e instanceof Error ? `${e.name}: ${e.message}`.split('\n')[0] : String(e), 'the error line')));
