// test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts
// Phase 24 plan 24-03 Task 1 (R3, AC-16): a second bot process, on another wallet, that resumes
// on the database file the first bot uses. Not a test file. Started only by
// test/realpath/triage/AUD-DB-015.test.ts through runRailedChildToEnd (spawnRailedChildAsync: the
// rails preload, the inert sentinel env, loopback-only network):
//   node <this file> <wallet B private key>
//
// Why a new child (plan check round 1): test/realpath/fixtures/sharedDbChild.ts (23-27) only writes
// one row; it never runs the resume. This one runs the real boot-time resume,
// src/bot.ts resumeMultiChainMonitoring, the step a second bot performs at its start.
//
// Wallet B comes in as a FUNCTION PARAMETER of resumeAsWallet (from argv), never through the
// environment: the rails pin PRIVATE_KEY to the one sentinel key in every railed child
// (test/rails/core.cjs, the PRIVATE_KEY entry of the replaced keys), and that sentinel is the key
// of the parent's bot (wallet A). The context is built exactly as boot builds it (the real
// buildChainRegistry and createChainContext on ETH_RPC_URL, the parent's loopback node), then its
// wallet is wallet B on the same provider, which is what a second bot started with another
// PRIVATE_KEY would hold.
//
// Steps: open the real src/utils/db on DB_PATH (the parent's temp file, checked to be inside the
// OS temp folder), print `WALLET <address>` from the context the resume runs with, call the real
// resumeMultiChainMonitoring([ctx]), then let its balance reads settle (`KEY_WALLET <address>`,
// the key's own address, is printed first, before any src/ import): the resume fires one
// un-awaited balanceOf(<wallet B>) per resumed row and acts in that call's continuation, so this
// child asks the same provider the same question afterwards (a later call on one provider is
// answered after the earlier one) and then lets a few event-loop turns pass. It prints
// `RESUME_SETTLED <rows as JSON>` (every trades row, read through its own connection) and exits 0.
// A refusal anywhere (a fix that refuses a database owned by another wallet) prints
// `RESUME_REFUSED <first line>` and exits 0 too: the parent judges the outcome from the database.
// A setup problem prints CHILD_ERROR <reason> and exits non-zero.
//
// Phase 24 plan 24-06 (D-08, OD-59, AUD-DB-015's fix): before the resume, this child runs the boot
// step startMultiChainBot runs before preflight and the resume, src/utils/db.ts
// claimOrCheckDbOwner(<wallet B>) (it exists from 24-06's refactor commit, where every wallet
// passes), and prints `OWNER_CHECK passed claimed=<bool>` when it passes; a refusal is a
// RESUME_REFUSED line like any other. The resume is awaited: since 24-06 Task 1 it returns a
// promise that settles once every position's resume step finished.
// Output goes straight to fd 1: process.stdout on a Windows pipe is asynchronous and would not
// flush before process.exit.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Contract, Wallet } from 'ethers';
import { loadBotModules } from '../../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../../rails/initChild.ts';
import { must } from '../../../helpers/must.ts';

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function fail(code: number, reason: string): never {
    say(`CHILD_ERROR ${reason}`);
    process.exit(code);
}

const ERC20 = ['function balanceOf(address) view returns (uint256)'];

function firstLine(e: unknown): string {
    return must(
        (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).split('\n')[0],
        "(e instanceof Error ? `${e.name}: ${e.message}` : String(e)).split('\\n')[0]",
    ).slice(0, 300);
}

/** Resume, as the bot of `privateKey`, every position stored in the database at DB_PATH. */
export async function resumeAsWallet(privateKey: string): Promise<void> {
    if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) fail(2, 'the wallet key argument is not a 32-byte hex key');
    const rpc = process.env.ETH_RPC_URL ?? '';
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(rpc)) fail(2, `ETH_RPC_URL is not a harness loopback URL: ${JSON.stringify(rpc)}`);
    // Defense in depth beside the rails: the database must be a file inside the temp folder.
    const dbPath = process.env.DB_PATH ?? '';
    const rel = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(dbPath));
    if (!path.isAbsolute(dbPath) || rel === '' || rel.startsWith('..') || path.isAbsolute(rel))
        fail(2, `DB_PATH is not a file inside the temp folder: ${JSON.stringify(dbPath)}`);
    if (!fs.existsSync(dbPath)) fail(2, `DB_PATH does not exist: ${JSON.stringify(dbPath)}`);
    // The wallet of the key itself, before any src/ import (a refusal could come at import).
    say(`KEY_WALLET ${new Wallet(privateKey).address}`);

    // Imported only after the checks above: db.ts opens the file at import.
    const db = await import('../../../../src/infra/db/index.ts');
    await initChildLogger();
    await initChildDb();
    if (path.resolve(db.getDbFilePath()) !== path.resolve(dbPath)) fail(3, `src/utils/db opened ${db.getDbFilePath()}, not ${dbPath}`);
    const bot = await loadBotModules();
    await initChildBotConfigs();
    const reg = await import('../../../../src/chain/index.ts');
    const cfg = reg.buildChainRegistry().get('eth');
    if (!cfg || !cfg.enabled) fail(3, 'the real registry has no enabled eth chain');
    const bootCtx = reg.createChainContext(cfg);
    const ctx = { ...bootCtx, wallet: new Wallet(privateKey, bootCtx.httpProvider) };
    say(`WALLET ${ctx.wallet.address}`);

    try {
        const owner = db.claimOrCheckDbOwner(ctx.wallet.address);
        say(`OWNER_CHECK passed claimed=${String(owner.claimed)}`);
        await bot.resumeMultiChainMonitoring([ctx]);
        const tokens = (db.requireDb().prepare("SELECT DISTINCT token FROM trades WHERE action = 'buy'").all() as Array<{ token: string }>).map((r) => r.token);
        // The same question on the same provider, after the resume's own reads.
        for (const t of tokens)
            await must(new Contract(t, ERC20, ctx.httpProvider).balanceOf, 'new Contract(t, ERC20, ctx.httpProvider).balanceOf')(ctx.wallet.address);
        for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    } catch (e) {
        say(`RESUME_REFUSED ${firstLine(e)}`);
    }
    const rows = db.requireDb().prepare('SELECT id, token, action, status FROM trades ORDER BY id').all();
    say(`RESUME_SETTLED ${JSON.stringify(rows)}`);
    db.closeDb();
    process.exit(0);
}

if (import.meta.main) {
    resumeAsWallet(process.argv[2] ?? '').catch((e: unknown) => {
        // A refusal at import or context build is still a refusal of the other wallet's database.
        say(`RESUME_REFUSED ${firstLine(e)}`);
        process.exit(0);
    });
}
