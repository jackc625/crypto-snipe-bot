// test/fork/captureRehearsal.fork.test.ts
// Phase 21 / Plan 21-06 / D-FORK-REHEARSAL — rehearse the EXACT live-capture
// sequence (Plan 07) on a mainnet fork, end-to-end, BEFORE the real-capital run.
//
// THE REHEARSED SEQUENCE (mirrors the operator's real run so Plan 07 follows a
// proven path):
//   1. bot-buy a hand-picked liquid/established SAFE token through the REAL buy
//      path (handleNewPairForChain) — the buy is just the means to obtain a
//      position (D-CAPTURE-METHOD); the REAL handler also arms the exit monitor
//      (src/bot.ts:458 calls startExitMonitor), so the engine's OWN 5s poll loop
//      starts running on the bought position.
//   2. configure a TIGHT stop the position immediately satisfies (D-EXIT-TRIGGER /
//      RESEARCH Assumption A5: a fixed stop-loss fires below 2x when
//      currentPrice <= entryPrice*(1 - STOP_LOSS_PCT/100); a small downward tick
//      is the trigger). We set STOP_LOSS_PCT tight AND induce a downward price
//      move so the threshold is unambiguously crossed.
//   3. let the exit engine's OWN poll loop fire executeFullSell on the next cycle
//      — the REAL exit-trigger path (pollExitStrategy -> stop-loss branch ->
//      executeFullSell, src/exitEngine.ts:802-816), NOT the emergency-sell manual
//      override (D-EXIT-TRIGGER).
//   4. verify the sell recorded a NON-NULL trades.amount_out via decodeReceipt
//      (executeFullSell -> sendTxWithRetry -> decodeReceipt -> insertTrade,
//      src/exitEngine.ts:501-547) AND the exit-engine trigger path end-to-end.
//
// TOKEN CHOICE — Uniswap **V2** (LADYS, the proven Plan 21-03 realLaunches
// fixture), per the locked capture decisions (D-CHAIN-SINGLE-ROUNDTRIP /
// D-CAPTURE-METHOD): an established, liquid, SAFE ETH token, which is V2.
// HISTORICAL NOTE: the V3 buy path was previously blocked by a V3 tax-gate bug
// (src/bot.ts:610 passed the V3 SwapRouter to the V2-only
// hasHighTransferTaxForChain -> reverted -> fail-closed -> aborted every V3 buy).
// That bug is FIXED in phase 21.1 (plan 21.1-03 removed the broken tax call from
// both banks and deleted the function; see
// .planning/phases/21-exit-engine-live-runtime-hardening/21-STOP-THE-LINE-01-v3-buy-tax-gate.md
// and test/fork/realLaunchReplay.fork.test.ts, whose V3 fixture now drives the
// full lifecycle). The V2 token choice here is driven by the capture decisions
// above, not by that (now-resolved) bug.
//
// =====================================================================
// CRITICAL FRAMING — THIS IS A DE-RISK GATE, NOT A REQUIREMENT CLOSURE.
// =====================================================================
// This rehearsal VALIDATES THE EXIT-LIVE-03 sell->amount_out->receipt-decode
// MECHANISM and EXERCISES the EXIT-LIVE-04 Flashbots-routing CALL PATH on a fork.
// BUT a local Hardhat fork has NO Flashbots relay, so:
//   - it CANNOT produce the EXIT-LIVE-04 bundle-hash -> mined-tx artifact, and
//   - per D-EVIDENCE-BAR a fork-test pass NEVER closes a deferred item.
// EXIT-LIVE-03 and EXIT-LIVE-04 are owned and CLOSED solely by Plan 07 (the
// real-mainnet, autonomous:false run) + Plan 08 (the evidence doc). This plan's
// `requirements` frontmatter is intentionally EMPTY — it claims NO closure; it is
// the hard precondition Plan 07 depends_on. To keep the fork honest the
// ChainContext uses mevStrategy:'passthrough' (a local fork has no relay) — a
// TEST-SIDE ChainContext choice, NOT a src/ change. The real run routes the sell
// through Flashbots (FIX-09 tested retry path).
//
// D-OP-DB-TRUTH / D-04: the GROUND TRUTH that "the exit happened" is the DB
// receipt-decoded trades.amount_out (NOT NULL) + the on-chain receipt — NEVER a
// log line or an op metric. We DO capture the engine's `op` events (via a
// recording logger) to assert the engine's own poll loop fired the stop-loss /
// full-sell path (a FILTERING check that it was the real trigger, not the
// emergency override), but the PROOF is the asserted DB amount_out row.
//
// SAFETY: requireRealMainnetGate() guards before any transaction
// (D-GATE-BOTH-LAYERS layer b); the fork-only signer is FORK_ONLY_TEST_KEY
// (Hardhat account #0, zero real ETH); the production wallet key env var (the
// prod PRIVATE_KEY read at src/utils/provider.ts:59) is NEVER loaded by this test.
//
// SHARED-NODE HARNESS NOTE: all fork files share ONE Hardhat node (globalSetup,
// port 8545) and run SEQUENTIALLY (fileParallelism:false) as the same Hardhat
// account #0. This test sets up its OWN isolated DB (DB_PATH temp file), reads
// nonces fresh (via ethers), and hardhat_resets the fork to a clean pinned block
// — it does not assume a pristine balance or file order.
//
// Phase 28 plan 28-30: typed (the modules, the context, the contract calls), the settings stubbed through
// vi.stubEnv, the engine's ops read through a real pino logger that records its lines (helpers/forkChain.ts), and
// the typeof case deleted (AUD-TESTI-025).

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type BetterSqlite3 from 'better-sqlite3';
import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { forkEthChain, forkEthContext, recordingLogger, uniswapV2Dex, type LoggedLine } from './helpers/forkChain.ts';
import { loadArtifact, deployArtifact, sendCall, readCall, readAddress, readBigint, waitFor, type Artifact } from './helpers/forkCall.ts';
import { pinFork, validateForkFixture } from './phase24/forkResults.ts';
import { fixtureFile, deadlineFrom, ERC20_RW_ABI, WETH, V2_ROUTER } from './phase24/forkKit.ts';
import { loadBotModules, type BotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

// --- DB isolation + config, stubbed BEFORE any src/ module loads (the database and the exit config read them at
// init). The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'captureRehearsal-'));
const DB_FILE = path.join(TMP_DIR, 'rehearsal-test.db');
vi.stubEnv('DB_PATH', DB_FILE);
// TIGHT stop config (D-EXIT-TRIGGER). NO partial tiers, so the clean trigger is the fixed stop-loss branch: the
// position immediately satisfies a tight stop below 2x and the poll loop fires executeFullSell. STOP_LOSS_PCT is the
// name the bot reads; 5 % here.
vi.stubEnv('PARTIAL_SELL_TARGETS', '');
vi.stubEnv('STOP_LOSS_PCT', '5');
vi.stubEnv('TRAILING_STOP_PCT', '15');
// Permissive risk settings so canSnipe (before the safety bank) passes (the proven 21-03 / 21-04 fork posture).
vi.stubEnv('MAX_POSITION_SIZE', '1');
vi.stubEnv('MAX_OPEN_POSITIONS', '50');
vi.stubEnv('SNIPE_COOLDOWN_MS', '0');
vi.stubEnv('DAILY_LOSS_PCT', '99');
vi.stubEnv('MAX_TOTAL_EXPOSURE', '1000');

const PROVIDER_URL = 'http://127.0.0.1:8545';
// Plan 25-26: after every pin the next block's base fee is set to 10 gwei and mined, so the bot's fee read stays
// under the chain's 100 gwei ceiling (test/.env.test); the 2023 pinned blocks' own base fees can be above it.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');
const HONEYPOT_CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');

const V2_PAIR_ABI = ['function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)', 'function token0() view returns (address)'];
const V2_WHALE_ABI = [
    'function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
];

/**
 * The proven LADYS V2 fixture (Plan 21-03 realLaunches): an established, liquid ETH token (about 18 ETH, LP 100 %
 * burned at the settled block) the REAL handler can buy (D-CAPTURE-METHOD).
 */
interface LaunchFixture {
    tokenAddress: string;
    pairAddress: string;
    settledForkBlock: number;
}

interface ExitStateSnapshot {
    row: { trade_id: number; exit_status: string | null } | undefined;
    buyStatus: string | undefined;
}

describe('Phase 21 plan 21-06 — fork rehearsal of the live-capture sequence (D-FORK-REHEARSAL)', () => {
    let provider: ethers.JsonRpcProvider;
    let wallet: ethers.Wallet;
    let thirdPartyFence: ThirdPartyHttpFence | null = null;
    let checkerArtifact: Artifact;
    // Loaded in beforeAll, after the env stubs above.
    let bot: BotModules;
    let exitManager: typeof import('../../src/infra/concurrency/exitManager.ts');
    let chainRegistry: typeof import('../../src/chain/index.ts');
    let detector: typeof import('../../src/anti-rug/detector.ts');
    let registry: typeof import('../../src/anti-rug/registry.ts');
    let readDb: BetterSqlite3.Database | null = null;

    // The engine's `op` events (a FILTERING check only; the DB amount_out row is the proof, D-OP-DB-TRUTH).
    const opLog: LoggedLine[] = [];
    // The exit_state row and buy status read inside the logger at each exit.full.close-pending (WR-70).
    const closePendingSnapshots = new Map<number, ExitStateSnapshot>();

    function db(): BetterSqlite3.Database {
        return must(readDb, 'the read-only database connection');
    }

    function exitStateRow(tradeId: number): { trade_id: number; exit_status: string | null } | undefined {
        return db()
            .prepare<[number], { trade_id: number; exit_status: string | null }>('SELECT trade_id, exit_status FROM exit_state WHERE trade_id = ?')
            .get(tradeId);
    }

    function lastBuyId(token: string): number | undefined {
        return db()
            .prepare<[string], { id: number }>("SELECT id FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1")
            .get(token.toLowerCase())?.id;
    }

    /** Record each `op` line; at exit.full.close-pending, snapshot the stage-1 state synchronously (25-REVIEW WR-70). */
    function onLine(line: LoggedLine): void {
        if (line.op === null) return;
        opLog.push(line);
        // beginPendingClose marks the buy row 'sold' before this log, and with watched true the finality re-check's
        // first await keeps the exit_state delete after it, so this read is exact, not a race with the re-check.
        const tradeId = line.fields.tradeId;
        if (line.op === 'exit.full.close-pending' && typeof tradeId === 'number') {
            closePendingSnapshots.set(tradeId, {
                row: exitStateRow(tradeId),
                buyStatus: db().prepare<[number], { status: string }>('SELECT status FROM trades WHERE id = ?').get(tradeId)?.status,
            });
        }
    }

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });
        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction (a tripped gate throws out of this hook, AC-29).
        await requireRealMainnetGate(provider);
        // Fork-only signer (D-TEST-WALLET-FORKONLY): the throwaway Hardhat account #0 key, never the prod key.
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);
        checkerArtifact = loadArtifact(HONEYPOT_CHECKER_ARTIFACT);
        // Plan 24-04 repair (AUD-TESTI-017's live third-party API leg): refuse every non-loopback axios request; the
        // bot reads the refusal as the lock API failing and takes its on-chain burn-check fallback.
        thirdPartyFence = fenceThirdPartyHttp((await import('axios')).default);
        bot = await loadBotModules();
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        chainRegistry = await import('../../src/chain/index.ts');
        detector = await import('../../src/anti-rug/detector.ts');
        registry = await import('../../src/anti-rug/registry.ts');
        await initForTest();
        // A separate read-only connection: the row is durable on disk, not only in the writer's cache.
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(DB_FILE, { readonly: true });
    }, 120_000);

    afterAll(async () => {
        // Plan 25-26: the test stops interval mining after its depth wait; if an assertion failed before that, stop
        // it here so it does not run on into the next fork file (shared node).
        try {
            await provider.send('evm_setIntervalMining', [0]);
        } catch {
            /* best-effort */
        }
        thirdPartyFence?.remove();
        // A failed wait leaves the monitor armed: stop every exit timer so none runs on into the next fork file.
        exitManager.clearAllTimers();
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

    /** The V2 pair's token reserve (for sizing the price move). */
    async function tokenReserveOf(pair: string, token: string): Promise<bigint> {
        const [reserve0, reserve1] = await readCall(provider, pair, V2_PAIR_ABI, 'getReserves');
        const token0 = await readAddress(provider, pair, V2_PAIR_ABI, 'token0');
        const reserve = token0.toLowerCase() === token.toLowerCase() ? reserve0 : reserve1;
        if (typeof reserve !== 'bigint') throw new Error(`the token reserve of ${pair} is not a bigint`);
        return reserve;
    }

    /** Poll the DB up to maxMs for a full `sell` row with amount_out set (D-OP-DB-TRUTH). */
    async function waitForSellRow(token: string, maxMs: number): Promise<{ amount_out: string; tx_hash: string | null; block: number | null }> {
        return waitFor(
            `a full sell row with amount_out for ${token}`,
            () =>
                db()
                    .prepare<[string], { amount_out: string; tx_hash: string | null; block: number | null }>(
                        `SELECT amount_out, tx_hash, block FROM trades WHERE token = ? AND action = 'sell' AND amount_out IS NOT NULL`,
                    )
                    .get(token.toLowerCase()),
            maxMs,
            2500,
        );
    }

    /**
     * Plan 25-26 (AUD-EXIT-020, OD-42, D-36): poll up to maxMs for the close's final teardown at the confirmation
     * depth: the engine's `exit.full.final-teardown` op for this trade AND the trade's exit_state row gone. True when
     * both are seen, false at the bound.
     */
    async function waitForFinalTeardown(tradeId: number, maxMs: number): Promise<boolean> {
        try {
            await waitFor(
                `the final teardown of trade ${String(tradeId)}`,
                () => (opLog.some((e) => e.op === 'exit.full.final-teardown' && e.fields.tradeId === tradeId) && !exitStateRow(tradeId) ? true : undefined),
                maxMs,
                500,
            );
            return true;
        } catch {
            return false;
        }
    }

    // =====================================================================
    // THE REHEARSAL — buy -> tight stop -> poll loop fires executeFullSell ->
    // non-null trades.amount_out (via decodeReceipt), end-to-end, on a V2 token.
    // =====================================================================
    it('bot-buys a V2 token, a tight stop fires the engine poll loop sell, and trades.amount_out is non-null', async () => {
        const fixture = validateForkFixture<LaunchFixture>(fixtureFile('realLaunches/eth-v2-tp.json'), ['tokenAddress', 'pairAddress', 'settledForkBlock']);
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress;

        // Clean fork at the settled tradeable block; fund the fork-only wallet; interval-mine so the passthrough
        // confirmations advance (automine alone leaves the buy waiting for its later confirmations).
        await pinFork(provider, fixture.settledForkBlock, 'captureRehearsal LADYS');
        await provider.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
        await provider.send('evm_mine', []);
        await provider.send('hardhat_setBalance', [wallet.address, ethers.toQuantity(ethers.parseEther('1000000'))]);
        await provider.send('evm_setIntervalMining', [500]);

        // Deploy the HoneypotChecker the gate calls (the fork has none).
        const checkerAddress = await deployArtifact(wallet, checkerArtifact, []);
        const chain = forkEthChain(chainRegistry);
        const ctx = forkEthContext(
            { ...chain, honeypotChecker: { ...chain.honeypotChecker, deployedAddress: checkerAddress } },
            provider,
            wallet,
            recordingLogger(onLine),
        );
        const dex = uniswapV2Dex(ctx.chain);

        // --- STEP A: elevate the entry price so the post-buy drop is unambiguous. A funded WHALE (a different actor
        // from the bot) buys about 50 % of the token reserve BEFORE the bot, pushing the token's WETH price up; the
        // bot's REAL buy then records its entry price at this elevated price. Sizing scaffolding only: the bot's buy
        // goes through the REAL handleNewPairForChain (D-CAPTURE-METHOD).
        const whale = new ethers.Wallet(ethers.Wallet.createRandom().privateKey, provider);
        await provider.send('hardhat_setBalance', [whale.address, ethers.toQuantity(ethers.parseEther('5000000'))]);
        const reserveBeforeWhale = await tokenReserveOf(pair, token);
        await sendCall(
            whale,
            V2_ROUTER,
            V2_WHALE_ABI,
            'swapETHForExactTokens',
            [(reserveBeforeWhale * 50n) / 100n, [WETH, token], whale.address, await deadlineFrom(provider)],
            ethers.parseEther('1000000'),
        );

        // --- STEP B: the bot buys via the REAL handler (EXACT bot.ts arg order). The handler runs the full validation
        // pipeline, buys, and arms the exit monitor, so the engine's own poll loop runs on the bought position.
        await bot.handleNewPairForChain(ctx, dex, token, WETH, pair);
        expect(lastBuyId(token), 'REAL handler must have produced a buy row (the position to exit)').toBeDefined();
        expect(await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]), 'fork-only wallet must hold the bought token').toBeGreaterThan(
            0n,
        );

        // --- STEP C: the downward price tick the TIGHT stop satisfies. The whale dumps its whole bag back into the
        // pool, cratering the price far below the bot's elevated entry, past the 5 % STOP_LOSS_PCT; the engine's own
        // poll loop then fires executeFullSell('stop-loss') (the real trigger path, not the emergency override).
        const whaleBag = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [whale.address]);
        expect(whaleBag, 'whale must hold tokens to dump').toBeGreaterThan(0n);
        await sendCall(whale, token, ERC20_RW_ABI, 'approve', [V2_ROUTER, whaleBag]);
        await sendCall(whale, V2_ROUTER, V2_WHALE_ABI, 'swapExactTokensForETH', [whaleBag, 0n, [token, WETH], whale.address, await deadlineFrom(provider)]);

        // --- STEP D: the GROUND TRUTH (D-OP-DB-TRUTH / D-04): a full `sell` row with amount_out NOT NULL, read through
        // the separate connection; amount_out comes from decodeReceipt on the WETH Withdrawal of the sell receipt.
        const sellRow = await waitForSellRow(token, 90_000);

        // Stop the live monitor so no timer leaks into the next fork file. Plan 25-26 (AUD-EXIT-020, OD-42, D-36):
        // interval mining keeps running until the close's depth wait below is over.
        exitManager.clearAllTimersForToken('eth', token);

        expect(BigInt(sellRow.amount_out)).toBeGreaterThan(0n);
        // A real on-chain tx and block (decodeReceipt ran on a real receipt).
        expect(sellRow.tx_hash).toBeTruthy();
        expect(sellRow.block).toBeTruthy();

        // FILTERING CHECK (not proof): the engine's own poll loop drove the exit through the stop-loss trigger and the
        // full-sell path, not the emergency override (D-EXIT-TRIGGER).
        const ops = opLog.map((e) => e.op);
        expect(ops, 'poll-cycle telemetry must have fired (the engine poll loop ran)').toContain('exit.poll.cycle');
        expect(ops, 'the tight stop must have fired the engine-own stop-loss trigger').toContain('exit.trigger.stop-loss');
        expect(ops, 'executeFullSell (success-criterion-4 op) must have fired').toContain('exit.full.executed');
        expect(ops, 'decodeReceipt must have run on the sell receipt').toContain('exit.receipt.decoded');
        // The full-sell op carried the stop-loss reason (not anti-rug or urgency).
        expect(opLog.find((e) => e.op === 'exit.full.executed')?.fields.reason).toBe('stop-loss');
        // The exit.receipt.decoded op's amountOut agrees with the DB row's amount_out (the row stays the proof).
        expect(String(opLog.find((e) => e.op === 'exit.receipt.decoded')?.fields.amountOut)).toBe(sellRow.amount_out);
        // FINDING C (21.2-05 / D-DECOUPLE-SERIAL-WORKER): the stop-loss trigger ENQUEUES on the serial worker, which
        // drains the queue and submits the sell (the poll tick did not submit inline).
        expect(ops, 'the stop-loss trigger must have ENQUEUED on the serial ExitWorker (decoupled worker drain, Finding C)').toContain('exit.worker.enqueued');

        // FINDING D balance-truth teardown decision (21.2-07 / D-BALANCE-IS-TRUTH), two-stage since AUD-EXIT-020
        // (OD-42, D-36): (1) at once, the buy row 'sold', the timers stopped and anti-rug unregistered, exit_state KEPT
        // (exit_status untouched) with exit.full.close-pending reporting the finality re-check armed (`watched`);
        // (2) at <PREFIX>_CONFIRM_DEPTH, with a re-read balance still at or below dust, exit_state DELETED
        // (exit.full.final-teardown). The re-check polls once per the chain's 12 s block time, so the delete is
        // expected about 12-13 s after the sell; the wait is bounded at 60 s.
        const buyId = must(lastBuyId(token), 'the buy row of the rehearsal');
        const residualBalance = await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]);
        const exitStateAfter = exitStateRow(buyId);
        if (residualBalance === 0n) {
            const closePending = opLog.filter((e) => e.op === 'exit.full.close-pending' && e.fields.tradeId === buyId);
            expect(closePending.length, 'balance-truth GENUINE-CLOSE (pending close, D-36): exactly one exit.full.close-pending op').toBe(1);
            // The state at the close-pending log itself (WR-70).
            const atClosePending = must(closePendingSnapshots.get(buyId), 'the close-pending snapshot of the buy (balance-truth GENUINE-CLOSE)');
            expect(atClosePending.buyStatus, "balance-truth GENUINE-CLOSE (pending close, D-36): the buy row must be 'sold' at once").toBe('sold');
            expect(
                registry.getRegisteredPositions('eth').some((p) => p.tradeId === buyId),
                'balance-truth GENUINE-CLOSE: anti-rug must be unsubscribed after a genuine full close',
            ).toBe(false);
            const keptRow = must(
                atClosePending.row,
                'balance-truth GENUINE-CLOSE (pending close, D-36): exit_state must be KEPT until the sell is final at the confirmation depth',
            );
            expect(
                keptRow.exit_status,
                'balance-truth GENUINE-CLOSE (pending close, D-36): exit_status must be untouched (null), not exit_failed_held',
            ).toBeNull();
            const firstClosePending = must(closePending[0], 'the exit.full.close-pending op');
            expect(
                firstClosePending.fields.watched,
                "balance-truth GENUINE-CLOSE (pending close, D-36): the sell's finality re-check must be armed (watched), not skipped",
            ).toBe(true);

            // Stage 2: wait (bounded) for the final teardown at the confirmation depth.
            const tornDown = await waitForFinalTeardown(buyId, 60_000);
            const opsAfterClose = opLog.slice(opLog.indexOf(firstClosePending) + 1).map((e) => e.op);
            const rowAtEnd = exitStateRow(buyId);
            expect(
                tornDown,
                `balance-truth GENUINE-CLOSE (D-36): no final teardown at the confirmation depth within 60 s (exit_state row: ${JSON.stringify(rowAtEnd ?? null)}; ops after close-pending: ${JSON.stringify(opsAfterClose)})`,
            ).toBe(true);
            expect(
                rowAtEnd,
                'balance-truth GENUINE-CLOSE: a fully-sold position (balanceOf 0) must have its exit_state DELETED at the confirmation depth (finishClose)',
            ).toBeFalsy();
            expect(
                await readBigint(provider, token, ERC20_RW_ABI, 'balanceOf', [wallet.address]),
                'balance-truth GENUINE-CLOSE (D-36): the balance must still be 0 at the confirmation depth',
            ).toBe(0n);
            expect(
                opLog.some((e) => e.op === 'exit.full.held-at-depth' && e.fields.tradeId === buyId),
                'balance-truth GENUINE-CLOSE (D-36): the position must not be restored as held at the depth',
            ).toBe(false);
        } else {
            // STILL-HELD (a fee-on-transfer remainder etc.): the decision must have kept monitoring and persisted
            // exit_failed_held, never a silent teardown of a still-held position.
            const heldRow = must(exitStateAfter, 'balance-truth STILL-HELD: a residual balance must KEEP the exit_state row (keepMonitoringFailedHeld)');
            expect(heldRow.exit_status, 'balance-truth STILL-HELD: a residual balance must be stamped exit_failed_held (keep anti-rug + re-arm timer)').toBe(
                'exit_failed_held',
            );
            // A still-held position keeps the routine poll timer armed; stop it (shared node).
            exitManager.clearAllTimersForToken('eth', token);
        }
        // Stop interval mining (kept running through the depth wait above) and reset the anti-rug registry, so the
        // node settles and nothing leaks into the next fork file.
        await provider.send('evm_setIntervalMining', [0]);
        detector._resetRegistryForTesting();

        // EXPLICIT NON-CLOSURE (D-EVIDENCE-BAR): the fork has no Flashbots relay (passthrough), so this rehearsal closes
        // no requirement; EXIT-LIVE-03 and EXIT-LIVE-04 close only on Plan 07's real-mainnet run and Plan 08's evidence.
        expect(ctx.chain.mevStrategy, 'fork rehearsal uses passthrough (no relay) — closure is Plan 07 real run').toBe('passthrough');
    }, 240_000);
});
