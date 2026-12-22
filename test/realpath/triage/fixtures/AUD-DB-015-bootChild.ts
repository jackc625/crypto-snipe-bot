// test/realpath/triage/fixtures/AUD-DB-015-bootChild.ts
// Phase 24 plan 24-06 Task 10 (D-08, OD-59, AUD-DB-015's fix): a railed child that starts the REAL
// startMultiChainBot (src/bot.ts) on a temp-file database another wallet already owns. Not a test
// file. Started only by test/realpath/triage/AUD-DB-015.test.ts through runRailedChildToEnd,
// so the rails preload is in place before any import.
//
// Args: <other wallet address>
// Env (envOverrides from the test): DB_PATH (a temp file), ETH_RPC_URL and ETH_WS_URL (loopback).
// Steps: open the real src/utils/db on DB_PATH (checked to be a file inside the OS temp folder), write
// one open position through the real insertTrade, and make the database the other wallet's through
// the real boot step claimOrCheckDbOwner(<other wallet>) (what that wallet's own first start does).
// Then start the real startMultiChainBot, whose wallet is the rails sentinel key's, and wait for it.
//
// What it prints (straight to fd 1: a Windows pipe would not flush process.stdout before exit):
//   OWNER_SET <owner> <claimed>      the other wallet's claim, before the boot
//   BOOT_WALLET <address>            this process's wallet (the sentinel key's)
//   BOOT_REJECTED <code> <message as JSON>  the boot refused (the expected outcome)
//   BOOT_RESOLVED                    the boot returned instead
//   ROWS <json>                      every trades row afterwards (id, token, action, status)
//   OWNER_AFTER <owner>              db_meta's owner afterwards
//   CHILD_ERROR <reason>             a setup failure (exit 2) or no outcome within the bound (exit 9)
// The bot's own pino log lines are JSON on stdout too.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { computeAddress } from 'ethers';
import { loadBotModules } from '../../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../../rails/initChild.ts';

const OUTCOME_BOUND_MS = 60_000;

function say(line: string): void {
    fs.writeSync(1, `${line}\n`);
}

function fail(code: number, reason: string): never {
    say(`CHILD_ERROR ${reason}`);
    process.exit(code);
}

async function main(): Promise<void> {
    const other = (process.argv[2] ?? '').toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(other)) fail(2, `the other wallet argument is not an address: ${JSON.stringify(process.argv[2])}`);
    const dbPath = process.env.DB_PATH ?? '';
    const rel = path.relative(fs.realpathSync.native(os.tmpdir()), path.resolve(dbPath));
    if (!path.isAbsolute(dbPath) || rel === '' || rel.startsWith('..') || path.isAbsolute(rel))
        fail(2, `DB_PATH is not a file inside the temp folder: ${JSON.stringify(dbPath)}`);
    setTimeout(() => fail(9, `no boot outcome within ${OUTCOME_BOUND_MS} ms`), OUTCOME_BOUND_MS);

    const dbm = await import('../../../../src/infra/db/index.ts');
    await initChildLogger();
    await initChildDb();
    if (path.resolve(dbm.getDbFilePath()) !== path.resolve(dbPath)) fail(2, `src/utils/db opened ${dbm.getDbFilePath()}, not ${dbPath}`);
    dbm.insertTrade.run({
        token: '0x00000000000000000000000000000000000d0015',
        chain: 'eth',
        action: 'buy',
        txHash: '0x' + '15'.repeat(32),
        block: 1,
        timestamp: 1700000000,
        amountIn: '0.01',
        amountOut: '1000',
        gasCost: '0',
        priceAtAction: '0.00001',
        status: 'pending',
        poolType: 'v2',
        feeTier: null,
        dexName: 'uniswap-v2',
    });
    const set = dbm.claimOrCheckDbOwner(other);
    say(`OWNER_SET ${set.owner} ${String(set.claimed)}`);
    say(`BOOT_WALLET ${computeAddress(process.env.PRIVATE_KEY ?? '').toLowerCase()}`);

    const bot = await loadBotModules();
    await initChildBotConfigs();
    try {
        await bot.startMultiChainBot();
        say('BOOT_RESOLVED');
    } catch (e) {
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- an error code of any type: String() prints it on the child's protocol line
        say(`BOOT_REJECTED ${String((e as { code?: unknown }).code ?? 'no-code')} ${JSON.stringify(e instanceof Error ? e.message : String(e))}`);
    }
    say(`ROWS ${JSON.stringify(dbm.requireDb().prepare('SELECT id, token, action, status FROM trades ORDER BY id').all())}`);
    const owner = dbm.requireDb().prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get() as { owner_wallet: string | null } | undefined;
    say(`OWNER_AFTER ${String(owner?.owner_wallet ?? null)}`);
    process.exit(0);
}

main().catch((e: unknown) => fail(2, e instanceof Error ? `${e.name}: ${e.message}` : String(e)));
