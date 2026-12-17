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

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// --- DB isolation + config: set BEFORE importing any src/ module. db.ts binds the
// SQLite singleton to process.env.DB_PATH at import; exitEngine/config read their
// values from env at module load. The real prod DB is never touched.
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'captureRehearsal-'));
process.env.DB_PATH = path.join(TMP_DIR, 'rehearsal-test.db');
// TIGHT stop config (D-EXIT-TRIGGER). NO partial tiers, so the clean trigger is
// the fixed stop-loss branch (NOT a partial-sell tier): the position
// immediately satisfies a tight stop below 2x and the poll loop fires
// executeFullSell. STOP_LOSS_PCT is the var src/config.ts:221 actually reads
// (process.env.STOP_LOSS_PCT || '25'); we set it tight at 5%.
process.env.PARTIAL_SELL_TARGETS = '';
process.env.STOP_LOSS_PCT = '5';
process.env.TRAILING_STOP_PCT = '15';
// Risk gate (canSnipe runs BEFORE the safety bank). Permissive so the rehearsal
// reaches the buy path (test-process env overrides, NOT a src/ change). Mirrors
// the proven Plan 21-03 / 21-04 fork-test env.
process.env.MAX_POSITION_SIZE = '1';
process.env.MAX_OPEN_POSITIONS = '50';
process.env.SNIPE_COOLDOWN_MS = '0';
process.env.DAILY_LOSS_PCT = '99';
process.env.MAX_TOTAL_EXPOSURE = '1000';

import { requireRealMainnetGate, FORK_ONLY_TEST_KEY } from './helpers/realMainnetGate.ts';
import { fenceThirdPartyHttp, type ThirdPartyHttpFence } from './helpers/thirdPartyHttpFence.ts';
import { resolveForkRpcUrl } from './helpers/forkRpcUrl.ts';
import { loadBotModules } from '../helpers/botModules.ts';
import { initForTest } from '../rails/initSetup.ts';

const PROVIDER_URL = 'http://127.0.0.1:8545';
const FORK_RPC = resolveForkRpcUrl();
// Plan 25-26: after every hardhat_reset the next block's base fee is set to FORK_BASE_FEE_WEI, as
// test/fork/phase24/production-sell-replay.fork.test.ts pins it, and that block is mined so the
// latest block carries it. The bot prices every send from the latest block's base fee and refuses
// one above the chain's total gas-price ceiling (ETH_MAX_GAS_PRICE_GWEI, 100 gwei in test/.env.test,
// plan 24-12); the 2023 pinned blocks' own base fees can be above it. Pool and token state stay
// the pinned block's.
const FORK_BASE_FEE_WEI = ethers.parseUnits('10', 'gwei');

/** After a pin: the next block's base fee, mined, so the bot's fee read sees it (see FORK_BASE_FEE_WEI). */
async function pinForkBaseFee(p: ethers.JsonRpcProvider): Promise<void> {
    await p.send('hardhat_setNextBlockBaseFeePerGas', [ethers.toQuantity(FORK_BASE_FEE_WEI)]);
    await p.send('evm_mine', []);
}

const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';

const HONEYPOT_CHECKER_ARTIFACT = path.resolve(import.meta.dirname, '../../contracts/artifacts/contracts/honeypot/HoneypotChecker.sol/HoneypotChecker.json');

// Reuse the proven LADYS V2 fixture from Plan 21-03's realLaunches replay: an
// established, liquid ETH V2 token (~18 ETH liquidity, LP 100% burned at the
// settled block) that the REAL handler can buy. Hand-picked safe + tradeable +
// V2 (D-CAPTURE-METHOD / not blocked by the 21.1 V3-buy bug).
const LADYS_FIXTURE = path.resolve(import.meta.dirname, 'fixtures/realLaunches/eth-v2-tp.json');

interface LaunchFixture {
    slug: string;
    dexType: 'v2' | 'v3';
    tokenAddress: string;
    tokenSymbol: string | null;
    pairAddress: string | null;
    settledForkBlock: number | null;
    forkBlockNumber: number | null;
}

// A captured `op`-tagged log entry (the engine emits these as the first arg of
// log.<level>({ ..., op }, msg)). Used only as a FILTERING check that the
// engine's OWN poll loop fired the stop-loss / full-sell path — the PROOF of the
// exit is the DB amount_out row (D-OP-DB-TRUTH), never these.
interface OpEntry {
    op: string;
    fields: Record<string, unknown>;
}

describe('Phase 21 plan 21-06 — fork rehearsal of the live-capture sequence (D-FORK-REHEARSAL)', () => {
    let provider: ethers.JsonRpcProvider;
    let wallet: ethers.Wallet;
    let thirdPartyFence: ThirdPartyHttpFence | null = null;
    // Assigned in beforeAll, which throws first when the artifact is missing, so no test body runs
    // without it (25-REVIEW IN-74: no body re-check).
    let checkerArtifact: { abi: unknown[]; bytecode: string };

    // Imported lazily AFTER DB_PATH is set (so they bind to the temp DB).
    /* eslint-disable @typescript-eslint/no-explicit-any */
    let bot: any;
    let exitManager: any;
    let chainRegistry: any;
    let detector: any;
    let registry: any;
    let readDb: any;
    /* eslint-enable @typescript-eslint/no-explicit-any */

    // Recording sink for the engine's `op` events (FILTERING check only).
    const opLog: OpEntry[] = [];
    // The exit_state row and buy status read inside the logger at each exit.full.close-pending (WR-70).
    const closePendingSnapshots = new Map<number, { row: { trade_id: number; exit_status: string | null } | undefined; buyStatus: string | undefined }>();

    beforeAll(async () => {
        provider = new ethers.JsonRpcProvider(PROVIDER_URL, undefined, { cacheTimeout: -1 });

        // D-GATE-BOTH-LAYERS layer b: guard BEFORE any transaction. NEVER run
        // against real mainnet without ALLOW_REAL_MAINNET=1.
        // Plan 25-06 (AC-29): a tripped gate throws out of this hook, failing the file.
        await requireRealMainnetGate(provider);

        // Fork-only signer (D-TEST-WALLET-FORKONLY): the throwaway Hardhat
        // account #0 key, NEVER the funded prod wallet key.
        wallet = new ethers.Wallet(FORK_ONLY_TEST_KEY, provider);

        // A missing compiled artifact fails the run (plan 25-06, AC-28).
        if (!fs.existsSync(HONEYPOT_CHECKER_ARTIFACT)) {
            throw new Error(`compiled artifact missing: ${HONEYPOT_CHECKER_ARTIFACT} (test/fork/setup.ts compiles before the run)`);
        }
        checkerArtifact = JSON.parse(fs.readFileSync(HONEYPOT_CHECKER_ARTIFACT, 'utf-8'));

        // Plan 24-04 repair (AUD-TESTI-017's live third-party API leg): the real V2 handler's safety
        // bank calls the public Unicrypt lock API through axios; in the operator's first fork run that
        // was 16 live connections from this suite (ledger gate nonLoopbackAllowed 16). The fence refuses
        // every non-loopback axios request before any connection; the bot reads the refusal as the API
        // failing, as every live attempt did in that run, and takes its on-chain burn-check fallback.
        thirdPartyFence = fenceThirdPartyHttp((await import('axios')).default);
        bot = await loadBotModules();
        exitManager = await import('../../src/infra/concurrency/exitManager.ts');
        chainRegistry = await import('../../src/chain/index.ts');
        detector = await import('../../src/anti-rug/detector.ts');
        registry = await import('../../src/anti-rug/registry.ts');
        await initForTest();

        // Independent read-only handle to assert the DB row (the ground-truth
        // observable). A SEPARATE connection from the engine's singleton proves
        // the row is durable on disk, not just in the writer's cache.
        const Database = (await import('better-sqlite3')).default;
        readDb = new Database(process.env.DB_PATH as string, { readonly: true });
    }, 120000);

    afterAll(async () => {
        // Plan 25-26: the test stops interval mining after its depth wait; if an assertion failed
        // before that, stop it here so it does not run on into the next fork file (shared node).
        try {
            await provider?.send('evm_setIntervalMining', [0]);
        } catch {
            /* best-effort */
        }
        thirdPartyFence?.remove();
        try {
            readDb?.close();
        } catch {
            /* best-effort */
        }
        try {
            fs.rmSync(TMP_DIR, { recursive: true, force: true });
        } catch {
            /* best-effort */
        }
    });

    /**
     * Build a real ChainContext for ETH on the fork (mirrors Plan 21-03/21-04).
     * mevStrategy:'passthrough' so any buy/sell lands via a direct send (a local
     * fork has NO Flashbots relay) — a TEST-SIDE ChainContext choice, NOT a src/
     * change. The logger RECORDS `op`-tagged entries so the test can assert the
     * engine's own poll loop fired the stop-loss / full-sell path (filtering
     * check); the DB amount_out row is the proof (D-OP-DB-TRUTH).
     */
    function buildForkChainContext(): {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ctx: any;
    } {
        // Plan 25-26: the chain is the bot's own registry chain (test/.env.test), so every field the
        // registry derives is the production one: gas carries plan 24-12's ceilings and tip floor/step
        // (5eb04cf4, 9ba6384e), which the template alone lacks. Only the test's own choices below
        // override it, as test/fork/phase24/production-sell-replay.fork.test.ts builds its chain.
        const eth = chainRegistry.buildChainRegistry().get('eth');
        if (!eth) throw new Error('captureRehearsal setup: buildChainRegistry has no eth chain');
        const template = chainRegistry.CHAIN_TEMPLATES.eth;
        const chain = {
            ...eth,
            enabled: true,
            mevStrategy: 'passthrough' as const,
            mevConfig: { kind: 'passthrough' as const },
            snipeAmount: '0.05',
            maxCapital: '100',
            minLiquidityThreshold: template.defaultMinLiquidityThreshold,
            gasBuffer: template.defaultGasBuffer,
            blockAgeToleranceSec: template.defaultBlockAgeToleranceSec,
            honeypotChecker: {
                method: 'on-chain-contract' as const,
                deployedAddress: undefined as string | undefined,
                maxBuyTaxBps: 10000,
                maxSellTaxBps: 10000,
            },
            antiRug: {
                ...eth.antiRug,
                liveExecute: false,
                lpRemovalPct: 50,
                confirmBlocks: 0,
                circuitBreakerTriggers: 3,
                circuitBreakerWindowHours: 1,
                gasMultiplier: 2.0,
                backfillCapBlocks: 10,
                maxBackfillBlocks: 7200,
                allowlistV2: [],
                allowlistV3: [],
            },
        };
        // pino-shaped logger that records `op`-tagged entries (first-arg object
        // with an `op` field). Everything else is a no-op.
        const record = (obj: unknown) => {
            if (obj && typeof obj === 'object' && 'op' in (obj as Record<string, unknown>)) {
                const fields = obj as Record<string, unknown>;
                opLog.push({ op: String(fields.op), fields });
                // 25-REVIEW WR-70: snapshot the stage-1 state synchronously at the close-pending log.
                // beginPendingClose marks the buy row 'sold' before this log, and with watched true the
                // finality re-check's first await keeps the exit_state delete after it, so this read is
                // exact, not a race with the re-check's 12 s sleep.
                if (fields.op === 'exit.full.close-pending' && typeof fields.tradeId === 'number') {
                    closePendingSnapshots.set(fields.tradeId, {
                        row: readDb.prepare('SELECT trade_id, exit_status FROM exit_state WHERE trade_id = ?').get(fields.tradeId) as
                            { trade_id: number; exit_status: string | null } | undefined,
                        buyStatus: (readDb.prepare('SELECT status FROM trades WHERE id = ?').get(fields.tradeId) as { status: string } | undefined)?.status,
                    });
                }
            }
        };
        const ctxLog: Record<string, unknown> = {};
        ctxLog.info = record;
        ctxLog.warn = record;
        ctxLog.error = record;
        ctxLog.debug = record;
        ctxLog.fatal = record;
        ctxLog.child = () => ctxLog;
        const ctx = { chain, httpProvider: provider, wsProvider: null, wallet, log: ctxLog };
        return { ctx };
    }

    function getV2Dex(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ctx: any,
    ): { dexType: string; name: string } {
        return (ctx.chain.dexes as Array<{ dexType: string; name: string }>).find((d) => d.dexType === 'v2' && d.name === 'uniswap-v2') as {
            dexType: string;
            name: string;
        };
    }

    /** The V2 pair's WETH/token reserves and token0 (for sizing the price move). */
    async function getPairState(pair: string, token: string): Promise<{ tokenReserve: bigint; token0: string }> {
        const pairC = new ethers.Contract(
            pair,
            ['function getReserves() view returns (uint112,uint112,uint32)', 'function token0() view returns (address)'],
            provider,
        );
        const reserves = await pairC.getReserves();
        const token0 = (await pairC.token0()) as string;
        const tokenReserve = token0.toLowerCase() === token.toLowerCase() ? (reserves[0] as bigint) : (reserves[1] as bigint);
        return { tokenReserve, token0 };
    }

    /** Poll the DB up to maxMs for a full-`sell` row with amount_out set. */
    async function waitForSellRow(
        token: string,
        maxMs: number,
    ): Promise<Array<{ action: string; amount_out: string | null; tx_hash: string | null; block: number | null }>> {
        const deadline = Date.now() + maxMs;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 2500));
            const rows = readDb
                .prepare(
                    `SELECT action, amount_out, tx_hash, block FROM trades
                     WHERE token = ? AND action = 'sell' AND amount_out IS NOT NULL`,
                )
                .all(token.toLowerCase()) as Array<{
                action: string;
                amount_out: string | null;
                tx_hash: string | null;
                block: number | null;
            }>;
            if (rows.length > 0) return rows;
        }
        return [];
    }

    /**
     * Plan 25-26 (AUD-EXIT-020, OD-42, D-36): poll up to maxMs for the close's final teardown at the
     * confirmation depth: the engine's `exit.full.final-teardown` op for this trade AND the trade's
     * exit_state row gone. True when both are seen, false at the bound.
     */
    async function waitForFinalTeardown(tradeId: number, maxMs: number): Promise<boolean> {
        const deadline = Date.now() + maxMs;
        for (;;) {
            const tornDown = opLog.some((e) => e.op === 'exit.full.final-teardown' && e.fields.tradeId === tradeId);
            const row = readDb.prepare('SELECT trade_id FROM exit_state WHERE trade_id = ?').get(tradeId);
            if (tornDown && !row) return true;
            if (Date.now() >= deadline) return false;
            await new Promise((r) => setTimeout(r, 500));
        }
    }

    // =====================================================================
    // THE REHEARSAL — buy -> tight stop -> poll loop fires executeFullSell ->
    // non-null trades.amount_out (via decodeReceipt), end-to-end, on a V2 token.
    // =====================================================================
    it('bot-buys a V2 token, a tight stop fires the engine poll loop sell, and trades.amount_out is non-null', async () => {
        const fixture: LaunchFixture = JSON.parse(fs.readFileSync(LADYS_FIXTURE, 'utf-8'));
        const forkBlock = fixture.settledForkBlock ?? fixture.forkBlockNumber;
        expect(forkBlock, 'LADYS fixture must carry a resolved fork pin').not.toBeNull();
        const token = fixture.tokenAddress;
        const pair = fixture.pairAddress as string;

        // Clean fork at the settled tradeable block; fund the fork-only wallet;
        // interval-mine so the passthrough strategy's tx.wait(3) confirmations
        // advance (default automine = 1 block/tx hangs the buy waiting for confs).
        await provider.send('hardhat_reset', [{ forking: { jsonRpcUrl: FORK_RPC, blockNumber: forkBlock } }]);
        await pinForkBaseFee(provider);
        await provider.send('hardhat_setBalance', [wallet.address, '0x' + ethers.parseEther('1000000').toString(16)]);
        await provider.send('evm_setIntervalMining', [500]);

        // Deploy the HoneypotChecker the gate calls (fork has none).
        const factory = new ethers.ContractFactory(checkerArtifact.abi as ethers.InterfaceAbi, checkerArtifact.bytecode, wallet);
        const checker = await factory.deploy();
        await checker.waitForDeployment();
        const checkerAddress = await checker.getAddress();

        const { ctx } = buildForkChainContext();
        ctx.chain.honeypotChecker.deployedAddress = checkerAddress;
        const dex = getV2Dex(ctx);

        // --- STEP A: elevate the entry price so the post-buy drop is unambiguous.
        // A funded WHALE (a DIFFERENT actor than the bot) buys a large chunk of the
        // token BEFORE the bot, pushing the token's WETH price UP. The bot's REAL
        // buy then records its exit-monitor entryPrice at this ELEVATED price.
        // Sizing/direction scaffolding only — it does NOT replace the bot's buy,
        // which goes through the REAL handleNewPairForChain (D-CAPTURE-METHOD).
        const whale = ethers.Wallet.createRandom().connect(provider);
        await provider.send('hardhat_setBalance', [whale.address, '0x' + ethers.parseEther('5000000').toString(16)]);
        const routerAsWhale = new ethers.Contract(
            UNISWAP_V2_ROUTER,
            [
                'function swapETHForExactTokens(uint,address[],address,uint) payable returns (uint[])',
                'function swapExactTokensForETH(uint,uint,address[],address,uint) returns (uint[])',
            ],
            whale,
        );
        const erc20AsWhale = new ethers.Contract(
            token,
            ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)'],
            whale,
        );
        const { tokenReserve: reserveBeforeWhale } = await getPairState(pair, token);
        // Whale acquires ~50% of the token reserve (elevates price; whale now holds
        // a large token bag it will later dump to crater the price below entry).
        const whaleTargetTokens = (reserveBeforeWhale * 50n) / 100n;
        const whaleBuyTx = await routerAsWhale.swapETHForExactTokens(whaleTargetTokens, [WETH, token], whale.address, Math.floor(Date.now() / 1000) + 600, {
            value: ethers.parseEther('1000000'),
        });
        await whaleBuyTx.wait();

        // --- STEP B: bot buys via the REAL handler (EXACT bot.ts:909 arg order).
        // NOT a manual swap. The handler runs the FULL validation pipeline, buys,
        // and ARMS the exit monitor (src/bot.ts:458 startExitMonitor) — so the
        // engine's OWN 5s poll loop begins running on the bought position.
        await bot.handleNewPairForChain(ctx, dex, token, WETH, pair);

        // The buy must have landed — observable D-04 ground truth: a buy row.
        const buyRow = readDb.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1").get(token.toLowerCase()) as
            { id: number } | undefined;
        expect(buyRow, 'REAL handler must have produced a buy row (the position to exit)').toBeTruthy();

        // Sanity: the fork-only wallet actually holds the bought token.
        const erc20 = new ethers.Contract(token, ['function balanceOf(address) view returns (uint256)'], provider);
        const botBalance: bigint = await erc20.balanceOf(wallet.address);
        expect(botBalance > 0n, 'fork-only wallet must hold the bought token').toBe(true);

        // --- STEP C: induce the downward price tick the TIGHT stop satisfies.
        // The whale dumps its ENTIRE token bag back into the pool — removing WETH
        // and adding tokens craters the token's WETH price far below the bot's
        // (elevated) entry, well past the 5% STOP_LOSS_PCT threshold. The engine's
        // OWN poll loop (already running from STEP B) then sees
        // currentPrice <= entryPrice*(1-0.05) on its next cycle and fires
        // executeFullSell('stop-loss') — the REAL exit-trigger path, NOT the
        // emergency-sell override (D-EXIT-TRIGGER).
        const whaleBag: bigint = await erc20AsWhale.balanceOf(whale.address);
        expect(whaleBag > 0n, 'whale must hold tokens to dump').toBe(true);
        const approveTx = await erc20AsWhale.approve(UNISWAP_V2_ROUTER, whaleBag);
        await approveTx.wait();
        const whaleDumpTx = await routerAsWhale.swapExactTokensForETH(whaleBag, 0, [token, WETH], whale.address, Math.floor(Date.now() / 1000) + 600);
        await whaleDumpTx.wait();

        // --- STEP D: let the engine's OWN poll loop fire the sell, then assert the
        // GROUND TRUTH (D-OP-DB-TRUTH / D-04): a full `sell` row with amount_out
        // NOT NULL for the token, read from the DB via a separate connection —
        // never from an op log. amount_out is produced by decodeReceipt parsing
        // the WETH Withdrawal (V2) event off the on-chain sell receipt.
        const sellRows = await waitForSellRow(token, 90000);

        // Stop the live monitor so no timer leaks into the next fork file (shared node).
        // Plan 25-26 (AUD-EXIT-020, OD-42, D-36): interval mining keeps running until the close's
        // depth wait below is over, because the sell's finality re-check needs the chain to reach
        // the confirmation depth before exit_state is deleted. It is stopped after that wait (and
        // by afterAll if an assertion fails first).
        exitManager.clearAllTimersForToken('eth', token);

        expect(sellRows.length, 'the engine poll loop must have recorded a full sell with non-null amount_out').toBeGreaterThanOrEqual(1);
        // The proof: trades.amount_out NOT NULL (a real ETH-out bigint string).
        expect(sellRows[0].amount_out).toBeTruthy();
        expect(BigInt(sellRows[0].amount_out as string) > 0n).toBe(true);
        // The sell recorded a real on-chain tx + block (decodeReceipt ran on a real
        // receipt — the EXIT-LIVE-03 mechanism the real run reproduces).
        expect(sellRows[0].tx_hash).toBeTruthy();
        expect(sellRows[0].block).toBeTruthy();

        // FILTERING CHECK (NOT proof): the engine's OWN poll loop drove the exit
        // via the stop-loss trigger and the full-sell path — NOT the emergency-sell
        // manual override (D-EXIT-TRIGGER). Asserted from the captured `op` stream;
        // the DB amount_out above is the actual proof (D-OP-DB-TRUTH).
        const ops = opLog.map((e) => e.op);
        expect(ops, 'poll-cycle telemetry must have fired (the engine poll loop ran)').toContain('exit.poll.cycle');
        expect(ops, 'the tight stop must have fired the engine-own stop-loss trigger').toContain('exit.trigger.stop-loss');
        expect(ops, 'executeFullSell (success-criterion-4 op) must have fired').toContain('exit.full.executed');
        expect(ops, 'decodeReceipt must have run on the sell receipt').toContain('exit.receipt.decoded');
        // The full-sell op carried the stop-loss reason (the real trigger path),
        // proving it was the poll loop's stop-loss exit, not anti-rug/urgency.
        const fullExecuted = opLog.find((e) => e.op === 'exit.full.executed');
        expect(fullExecuted?.fields.reason).toBe('stop-loss');

        // The exit.receipt.decoded op's amountOut must agree with the DB row's
        // amount_out (same value via the same decodeReceipt call) — but the DB row
        // remains the source of truth, the op is the filter.
        const decoded = opLog.find((e) => e.op === 'exit.receipt.decoded');
        expect(String(decoded?.fields.amountOut)).toBe(sellRows[0].amount_out);

        // FINDING C (decoupled serial ExitWorker, 21.2-05 / D-DECOUPLE-SERIAL-WORKER).
        // The stop-loss trigger ENQUEUES on the serial worker and returns 'continue'
        // immediately; the SINGLE worker then drains the queue and submits the sell.
        // exit.worker.enqueued proves the exit travelled through the decoupled
        // worker path (the poll tick did NOT submit inline) — i.e. the buy→monitor→
        // trigger→ExitWorker-drain→executeFullSell wiring ran end-to-end on a fork.
        expect(ops, 'the stop-loss trigger must have ENQUEUED on the serial ExitWorker (decoupled worker drain, Finding C)').toContain('exit.worker.enqueued');

        // FINDING D balance-truth teardown decision (21.2-07 / D-BALANCE-IS-TRUTH).
        // After the sell, executeFullSell re-fetches balanceOf and lets IT — not the
        // submit report — decide teardown: <= dust → genuine close; > dust →
        // keepMonitoringFailedHeld. Here the whale dumped the ENTIRE token bag and the
        // bot sold its full balance, so the fork-only wallet's residual balance is dust
        // → the GENUINE-CLOSE branch must have run.
        //
        // Since AUD-EXIT-020 (OD-42, D-36; cf83cbb6, refined in b2ae8ab2 / AUD-EXIT-043)
        // the genuine close of a sell of ours is TWO-STAGE, for reorg safety:
        //   1. at once (beginPendingClose): the buy row is 'sold', the poll timers stop
        //      and anti-rug unregisters, but exit_state is KEPT (exit_status untouched)
        //      and the op `exit.full.close-pending` reports whether the sell's finality
        //      re-check is armed (`watched`);
        //   2. once the sell is final at <PREFIX>_CONFIRM_DEPTH and a re-read balance is
        //      still at or below dust (onSellFinality -> finishClose): exit_state is
        //      DELETED (op `exit.full.final-teardown`). Above dust at depth it would be
        //      restored as held instead (op `exit.full.held-at-depth`).
        // We assert the OBSERVABLE EFFECTS of both stages from the DB + the engine's
        // registries (D-OP-DB-TRUTH), with the ops as the filter:
        //   (a) the on-chain balanceOf is zero (the input to the decision), before and
        //       after the depth;
        //   (b) stage 1: buy row 'sold', exit_state present with exit_status null (not
        //       keepMonitoringFailedHeld, which would stamp exit_failed_held), one
        //       close-pending op with watched === true;
        //   (c) anti-rug is no longer registered for this trade (genuine-close
        //       unsubscribe — the correct D-TERMINATION application);
        //   (d) stage 2: the exit_state row is DELETED at the depth, with no
        //       held-at-depth op. Interval mining (500 ms blocks) keeps running for it;
        //   the re-check polls the head once per the chain's production blockTimeMs
        //   (12 s on eth, not shortened here), so the delete is expected about 12-13 s
        //   after the sell. The wait is bounded at 60 s: five re-check periods, well
        //   under the re-check's own give-up (depth x blockTime x 3 = 108 s).
        const buyId = (
            readDb.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy' ORDER BY id DESC LIMIT 1").get(token.toLowerCase()) as { id: number }
        ).id;
        const residualBalance: bigint = await erc20.balanceOf(wallet.address);
        const exitStateAfter = readDb.prepare('SELECT trade_id, exit_status FROM exit_state WHERE trade_id = ?').get(buyId) as
            { trade_id: number; exit_status: string | null } | undefined;
        if (residualBalance === 0n) {
            // Genuine close, stage 1 (AUD-EXIT-020 / D-36): the position is closed at once, but its
            // exit_state is kept until the sell is final at the confirmation depth.
            const closePending = opLog.filter((e) => e.op === 'exit.full.close-pending' && e.fields.tradeId === buyId);
            expect(closePending.length, 'balance-truth GENUINE-CLOSE (pending close, D-36): exactly one exit.full.close-pending op').toBe(1);
            // The state at the close-pending log itself (WR-70), not a read taken whenever
            // waitForSellRow happened to return.
            const atClosePending = closePendingSnapshots.get(buyId);
            expect(atClosePending, 'balance-truth GENUINE-CLOSE: the close-pending snapshot was taken').toBeDefined();
            expect(atClosePending!.buyStatus, "balance-truth GENUINE-CLOSE (pending close, D-36): the buy row must be 'sold' at once").toBe('sold');
            expect(
                registry.getRegisteredPositions('eth').some((p: { tradeId: number }) => p.tradeId === buyId),
                'balance-truth GENUINE-CLOSE: anti-rug must be unsubscribed after a genuine full close',
            ).toBe(false);
            expect(
                atClosePending!.row,
                'balance-truth GENUINE-CLOSE (pending close, D-36): exit_state must be KEPT until the sell is final at the confirmation depth',
            ).toBeTruthy();
            expect(
                atClosePending!.row!.exit_status,
                'balance-truth GENUINE-CLOSE (pending close, D-36): exit_status must be untouched (null), not exit_failed_held',
            ).toBeNull();
            expect(
                closePending[0].fields.watched,
                "balance-truth GENUINE-CLOSE (pending close, D-36): the sell's finality re-check must be armed (watched), not skipped",
            ).toBe(true);

            // Genuine close, stage 2: wait (bounded) for the final teardown at the confirmation depth.
            const tornDown = await waitForFinalTeardown(buyId, 60000);
            const opsAfterClose = opLog.slice(opLog.indexOf(closePending[0]) + 1).map((e) => e.op);
            const rowAtEnd = readDb.prepare('SELECT trade_id, exit_status FROM exit_state WHERE trade_id = ?').get(buyId) as
                { trade_id: number; exit_status: string | null } | undefined;
            expect(
                tornDown,
                `balance-truth GENUINE-CLOSE (D-36): no final teardown at the confirmation depth within 60 s (exit_state row: ${JSON.stringify(rowAtEnd ?? null)}; ops after close-pending: ${JSON.stringify(opsAfterClose)})`,
            ).toBe(true);
            expect(
                rowAtEnd,
                'balance-truth GENUINE-CLOSE: a fully-sold position (balanceOf 0) must have its exit_state DELETED at the confirmation depth (finishClose)',
            ).toBeFalsy();
            const balanceAtDepth: bigint = await erc20.balanceOf(wallet.address);
            expect(balanceAtDepth, 'balance-truth GENUINE-CLOSE (D-36): the balance must still be 0 at the confirmation depth').toBe(0n);
            expect(
                opLog.some((e) => e.op === 'exit.full.held-at-depth' && e.fields.tradeId === buyId),
                'balance-truth GENUINE-CLOSE (D-36): the position must not be restored as held at the depth',
            ).toBe(false);
        } else {
            // STILL-HELD (a fee-on-transfer remainder etc.): the balance-truth
            // decision must have taken the keep-monitoring branch and persisted
            // exit_failed_held — NEVER a silent teardown of a still-held position.
            // Either disposition is a VALID balance-truth outcome; what is asserted
            // is that the decision was driven by balanceOf, not the submit report.
            expect(
                exitStateAfter,
                'balance-truth STILL-HELD: a residual balance must KEEP the exit_state row (keepMonitoringFailedHeld), never silently torn down',
            ).toBeTruthy();
            expect(
                exitStateAfter!.exit_status,
                'balance-truth STILL-HELD: a residual balance must be stamped exit_failed_held (keep anti-rug + re-arm timer)',
            ).toBe('exit_failed_held');
            // A still-held position keeps the routine poll timer armed; stop it so
            // the timer does not leak into the next fork file (shared node).
            exitManager.clearAllTimersForToken('eth', token);
        }
        // Stop interval mining (kept running through the depth wait above) so the node settles
        // before the next fork file (shared node).
        await provider.send('evm_setIntervalMining', [0]);
        // Reset the anti-rug registry so no leftover registration / HTTP-poll closure
        // leaks into the next fork file (shared node).
        detector._resetRegistryForTesting();

        // EXPLICIT NON-CLOSURE (D-EVIDENCE-BAR): this fork rehearsal closes NO
        // requirement. The fork has no Flashbots relay (mevStrategy:'passthrough'
        // here), so it cannot produce the EXIT-LIVE-04 bundle-hash -> mined-tx
        // artifact, and a fork-test pass NEVER closes a deferred item. EXIT-LIVE-03
        // and EXIT-LIVE-04 close ONLY on Plan 07's real-mainnet run + Plan 08's
        // evidence doc. This test asserts nothing about closing 03/04 — it is the
        // hard de-risk GATE that Plan 07 depends_on being green.
        const usedPassthrough = ctx.chain.mevStrategy === 'passthrough';
        expect(usedPassthrough, 'fork rehearsal uses passthrough (no relay) — closure is Plan 07 real run').toBe(true);
    }, 240000);

    it('drives the REAL handler (not a manual swap) — handler-export sanity', () => {
        // The rehearsal obtains the position via the REAL buy path. This guards
        // the acceptance criterion that the handler (not a manual swapExact* call)
        // is the buy mechanism under rehearsal.
        expect(typeof bot.handleNewPairForChain).toBe('function');
    });
});
