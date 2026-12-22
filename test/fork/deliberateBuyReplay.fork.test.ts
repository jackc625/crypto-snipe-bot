// test/fork/deliberateBuyReplay.fork.test.ts
// IN-PROCESS WIRING CHECK of the deliberate buy on a mainnet fork (Phase 21.3 plan 21.3-04, STOP-THE-LINE-05-B;
// retitled by Phase 28 plan 28-30, AUD-TESTI-027).
//
// What it proves: the real executeDeliberateBuy, run inside this test worker on the fork, lands its buy, records a
// trades row with the real on-chain hash (not a 'mev_bundle' placeholder), registers the position with anti-rug and
// arms the exit monitor, all in this same process (recordAndArmDeliberateBuy -> armPositionMonitoring).
//
// What it does not prove: which process monitors the position once the caller exits. AUD-BUY-001 (S0: the operator
// script exited right after the buy and took the monitor and the anti-rug subscription with it) was fixed in
// Phase 24, where the deliberate buy runs inside the bot's own startup; that path is driven by
// test/realpath/modules/buy/deliberateBuyArmMonitoring.test.ts (runDeliberateBuy, plan 28-18). A local fork has no
// Flashbots relay either, so the private leg is a passthrough send that lands: the private-to-public transition,
// multi-builder fan-out and live inclusion are not shown here.
//
// Safety: requireRealMainnetGate guards before any transaction; the signer is FORK_ONLY_TEST_KEY (Hardhat account
// #0, zero real ETH), never the prod key. The database is an isolated temp file (DB_PATH stubbed before any src/
// module loads); the observables are the trades row (read through a separate read-only connection), the on-chain
// receipt and the bot's own registries. All fork files share one Hardhat node and run one after another; this file
// pins its own block, interval-mines (so the passthrough confirmations advance) and clears its timers and anti-rug
// registry on the way out.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type BetterSqlite3 from 'better-sqlite3';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { forkEthChain, forkEthContext, silentLogger, uniswapV2Dex } from './helpers/forkChain.ts';
import { readBigint } from './helpers/forkCall.ts';
import { pinFork, validateForkFixture } from './phase24/forkResults.ts';
import { fixtureFile, ERC20_RW_ABI } from './phase24/forkKit.ts';
import { loadBotModules, type BotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

// --- DB isolation + config, stubbed BEFORE any src/ module loads (the database and the exit config read them at
// init). The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'deliberateBuyReplay-'));
const DB_FILE = path.join(TMP_DIR, 'deliberate-test.db');
vi.stubEnv('DB_PATH', DB_FILE);
// A normal exit-engine config so the landed position's routine poll loop is armed.
vi.stubEnv('PARTIAL_SELL_TARGETS', '');
vi.stubEnv('STOP_LOSS_PCT', '25');
vi.stubEnv('TRAILING_STOP_PCT', '15');
// The risk gate is not on the deliberate path (executeDeliberateBuy does not call canSnipe), but the settings are
// the permissive ones every fork test uses.
vi.stubEnv('MAX_POSITION_SIZE', '1');
vi.stubEnv('MAX_OPEN_POSITIONS', '50');
vi.stubEnv('SNIPE_COOLDOWN_MS', '0');
vi.stubEnv('DAILY_LOSS_PCT', '99');
vi.stubEnv('MAX_TOTAL_EXPOSURE', '1000');

const PROVIDER_URL = 'http://127.0.0.1:8545';
// Plan 25-26: after every pin the next block's base fee is set to 10 gwei and mined, so the bot's fee read stays
// under the chain's 100 gwei ceiling (test/.env.test); the 2023 pinned blocks' own base fees can be above it.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');

/** The proven LADYS V2 fixture (Plan 21-03): an established, liquid ETH V2 token the real buy path can land against. */
interface LaunchFixture {
    slug: string;
    tokenAddress: string;
    settledForkBlock: number;
}

describe('deliberate buy on the fork: in-process wiring check (STOP-THE-LINE-05-B; AUD-TESTI-027)', () => {
    let provider: ethers.JsonRpcProvider;
    let wallet: ethers.Wallet;
    // Loaded in beforeAll, after the env stubs above.
    let bot: BotModules;
    let chainRegistry: typeof import('../../src/chain/index.ts');
    let exitManager: typeof import('../../src/infra/concurrency/exitManager.ts');
    let detector: typeof import('../../src/anti-rug/detector.ts');
    let registry: typeof import('../../src/anti-rug/registry.ts');
    let readDb: BetterSqlite3.Database | null = null;

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });
        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction (a tripped gate throws out of this hook, AC-29).
        await requireRealMainnetGate(provider);
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);

        bot = await loadBotModules();
        chainRegistry = await import('../../src/chain/index.ts');
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        detector = await import('../../src/anti-rug/detector.ts');
        registry = await import('../../src/anti-rug/registry.ts');
        await initForTest();

        // A separate read-only connection: the row is durable on disk, not only in the writer's cache.
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(DB_FILE, { readonly: true });
    }, 120_000);

    afterAll(async () => {
        // 25-REVIEW IN-70: the test stops interval mining; if an assertion failed before that, stop it here so it
        // does not run on into the next fork file.
        try {
            await provider.send('evm_setIntervalMining', [0]);
        } catch {
            /* best-effort */
        }
        try {
            readDb?.close();
        } catch {
            /* best-effort */
        }
        vi.unstubAllEnvs();
        try {
            fs.rmSync(TMP_DIR, { recursive: true, force: true });
        } catch {
            /* best-effort */
        }
    });

    it('in process: the deliberate buy lands and wires register -> monitor (real hash, trades row, anti-rug registered, exit monitor armed)', async () => {
        const fixture = validateForkFixture<LaunchFixture>(fixtureFile('realLaunches/eth-v2-tp.json'), ['tokenAddress', 'settledForkBlock']);
        const token = fixture.tokenAddress;

        // A clean fork at the settled tradeable block, the fork-only wallet funded, interval mining so the passthrough
        // confirmations advance (automine alone would leave the buy waiting for its later confirmations).
        await pinFork(provider, fixture.settledForkBlock, 'deliberateBuyReplay LADYS');
        await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
        await provider.send('evm_mine', []);
        await provider.send('hardhat_setBalance', [wallet.address, ethers.toQuantity(ethers.parseEther('1000000'))]);
        await provider.send('evm_setIntervalMining', [500]);

        const ctx = forkEthContext(forkEthChain(chainRegistry), provider, wallet, silentLogger());
        const dex = uniswapV2Dex(ctx.chain);

        // Pre-buy: a fresh fork wallet holds none of the token (the no-double-buy chain-truth check expects that).
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]), 'fresh fork wallet must start with zero of the token').toBe(0n);

        // The real executeDeliberateBuy (0.05 ETH). With no relay the passthrough "private" leg lands directly, so the
        // private-landed branch records and arms the position (recordAndArmDeliberateBuy).
        const amountInWei = ethers.parseEther('0.05');
        const returnedHash = must(await bot.executeDeliberateBuy(ctx, token, amountInWei, dex), 'the hash executeDeliberateBuy returns for a landed buy');

        // (a) The hash resolves to a mined, successful receipt on the fork.
        expect(returnedHash.startsWith('0x')).toBe(true);
        const receipt = must(await provider.getTransactionReceipt(returnedHash), 'the mined receipt of the returned hash');
        expect(receipt.status, 'the landed buy tx must have succeeded (status 1)').toBe(1);
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]), 'the wallet holds the bought token').toBeGreaterThan(0n);

        // (b) A trades row with the real hash, read through the separate read-only connection.
        const buyRow = must(
            must(readDb, 'the read-only database connection')
                .prepare<[string], { id: number; tx_hash: string | null }>(
                    `SELECT id, tx_hash FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1`,
                )
                .get(token.toLowerCase()),
            'the trades buy row of the deliberate buy',
        );
        expect(buyRow.tx_hash, 'the trades row carries the real on-chain hash, not a mev_bundle placeholder').toBe(returnedHash);
        expect(buyRow.tx_hash).not.toBe('mev_bundle');
        const tradeId = buyRow.id;

        // (c) Registered for anti-rug (the engine's own registry).
        expect(
            registry.getRegisteredPositions('eth').some((p) => p.tradeId === tradeId),
            'the landed deliberate buy registers the position for anti-rug',
        ).toBe(true);

        // (d) The exit monitor is armed (the live timer registry).
        expect(exitManager.hasExitMonitorTimer('eth', token), 'the landed deliberate buy arms the exit monitor').toBe(true);

        // Teardown: stop the monitor and interval mining and reset the anti-rug registry, so no timer or HTTP-poll
        // closure leaks into the next fork file (shared node).
        exitManager.clearAllTimersForToken('eth', token);
        detector._resetRegistryForTesting();
        await provider.send('evm_setIntervalMining', [0]);

        // The fork uses passthrough (no relay); live inclusion is not shown here (see the header).
        expect(ctx.chain.mevStrategy).toBe('passthrough');
    }, 240_000);
});
