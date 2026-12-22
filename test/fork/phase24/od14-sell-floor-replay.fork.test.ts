// test/fork/phase24/od14-sell-floor-replay.fork.test.ts
// Phase 24 plan 24-04 Task 4 — the OD-14 sell-floor replay (ruling D-28, D-55; premise check D-49).
//
// D-28: every routine private sell carries a floor from a fresh sell quote for the held amount,
// in integer basis points, rounded down, never above the quote; anti-rug private sells keep
// amountOutMin = 0. Its premise, checked here on real pool state at pinned blocks:
//   case 'ladys-routine' — LADYS (eth-v2-tp.json) at settledForkBlock 17216118: a position is bought,
//       a fresh getAmountsOut quote for the held amount gives floor = quote × (10000 − 500) / 10000
//       (today's routine slippage, CONFIG.slippagePercent 5 %), and the floored sell MUST execute
//       (status 1, proceeds >= floor).
//   case 'horse-antirug' — the HORSE V2 rug (eth-v2-horse.json): a position is bought at
//       forkBlockNumber (the block before the removal), the real removal transaction is replayed from
//       its impersonated sender at its own timestamp (exact; else with its minimum amounts set to 0;
//       else after replaying the transactions mined ahead of it in its own block, replayTx
//       blockPrefixFallback, 24-04 repair route; removalReplay records which), and the anti-rug sell with amountOutMin = 0 MUST
//       execute (status 1); a floored sell at the same state is recorded (the reason D-28 keeps 0 for
//       anti-rug).
//   case 'v3-rug' — a captured Uniswap V3 liquidity-removal rug (test/fork/fixtures/rugs/eth-v3-*.json
//       other than the CANDIDATE template, D-55): bought before the removal, removal replayed (if its
//       exact calldata reverts because the test traded the pool first, once more with its minimum
//       amounts set to 0, as the HORSE case does; removalReplay records which), the anti-rug
//       exactInputSingle(amountOutMinimum 0) sell MUST execute. With no captured fixture the
//       case FAILS ("D-55 V3 rug fixture not captured") unless eth-v3-gap-acknowledged.json holds the
//       operator's acknowledgement, which is then recorded; never a silent skip.
//
// Plan 24-27 Task 7 (the GAPFIX replay): the two anti-rug cases no longer assert that the 0-floor sell
// executes. 24-04 recorded that it reverts in the drained pool at any floor (HORSE: TransferHelper:
// TRANSFER_FROM_FAILED; every captured V3 rug: no reason string), and operator ruling D-59 kept D-28 as
// written with that revert recorded, not handled; since D-250 the bot's public fallback refuses a 0 floor. So
// both cases assert only that every item ran and was recorded, as the production replay does
// (production-sell-replay.fork.test.ts); the revert is data (antirugZeroFloorReverted). The LADYS routine
// case keeps its assertions (the floored sell executes, proceeds at least the floor).
//
// The sells use the fee-on-transfer-safe V2 variant 24-16 builds (D-34); today's plain
// swapExactTokensForETH is recorded beside it at the same state (evm_snapshot / evm_revert).
// "Executes" means "does not revert at that state" (D-EVIDENCE-BAR): this proves calldata and
// accounting on a fork, never relay inclusion. Everything runs on the local Hardhat fork
// (127.0.0.1:8545) with the fork-only key or an impersonated account; every pin goes through pinFork.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import { ethers } from 'ethers';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import {
    WETH,
    WETH_RW_ABI,
    ERC20_RW_ABI,
    V2_PAIR_RW_ABI,
    V3_POOL_RW_ABI,
    V3_SWAP_ROUTER02,
    V3_ROUTER02_ABI,
    ROUTINE_SLIPPAGE_BPS,
    ETH_SNIPE_AMOUNT_WEI,
    localForkProvider,
    forkWallet,
    prepareFork,
    fixtureFile,
    floorFromQuote,
    readRemoteTx,
    replayTx,
    blockTimestamp,
    setNextTimestamp,
    v2Buy,
    v2Sell,
    v2QuoteSell,
    approveMax,
    evmSnapshot,
    evmRevert,
    sendAndWait,
    FIXTURES,
} from './forkKit.ts';
import { must } from '../../helpers/must.ts';

/** First real run is the operator's (archive reads through Hardhat): no measured time yet. */
const CASE_TIMEOUT_MS = 600_000;
/**
 * The v3-rug case replays EVERY captured V3 rug (three after plan 24-04 Task 8), each with two pins
 * and its own buy, removal replay and sell, so it gets the D-34 case's limit; no measured time yet.
 */
const V3_RUG_CASE_TIMEOUT_MS = 1_200_000;

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;

beforeAll(() => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
});

afterAll(() => {
    provider.destroy();
});

async function reserves(pair: string): Promise<{ r0: bigint; r1: bigint }> {
    const p = new ethers.Contract(pair, V2_PAIR_RW_ABI, provider);
    const r = (await p.getFunction('getReserves')()) as [bigint, bigint, bigint];
    return { r0: r[0], r1: r[1] };
}

describe('OD-14 sell-floor replay (D-28, D-55)', () => {
    it('ladys-routine: the routine sell floored from a fresh quote (500 bps, rounded down) executes', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const f = validateForkFixture<{ tokenAddress: string; pairAddress: string; routerAddress: string; settledForkBlock: number }>(
            fixtureFile('realLaunches/eth-v2-tp.json'),
            ['tokenAddress', 'pairAddress', 'routerAddress', 'settledForkBlock'],
        );
        const forkBlock = await pinFork(provider, f.settledForkBlock, 'OD-14 ladys-routine');
        await prepareFork(provider, wallet);
        const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'OD-14 ladys-routine');
        await approveMax(wallet, f.tokenAddress, f.routerAddress, 'OD-14 ladys-routine');
        const quote = await v2QuoteSell(provider, f.tokenAddress, held);
        const sellQuote = must(quote, 'OD-14 ladys-routine setup: a fresh sell quote for the held amount');
        const floor = floorFromQuote(sellQuote, ROUTINE_SLIPPAGE_BPS);
        expect(floor <= sellQuote).toBe(true);

        const snap = await evmSnapshot(provider);
        const supporting = await v2Sell(wallet, f.tokenAddress, held, floor, 'supporting');
        await evmRevert(provider, snap);
        const plain = await v2Sell(wallet, f.tokenAddress, held, floor, 'plain');

        recordForkResult(ctx, {
            id: 'OD-14',
            forkBlock,
            result: {
                case: 'ladys-routine',
                held,
                quote,
                floor,
                slippageBps: ROUTINE_SLIPPAGE_BPS,
                supportingReverted: supporting.reverted,
                supportingProceedsWei: supporting.proceedsWei,
                supportingRevertReason: supporting.reason,
                plainReverted: plain.reverted,
                plainProceedsWei: plain.proceedsWei,
                plainRevertReason: plain.reason,
            },
            detail: 'LADYS position bought at settledForkBlock; routine floor = fresh quote x 9500 / 10000, rounded down',
        });
        // D-28 premise: the floored routine sell executes, and pays at least its floor.
        expect(supporting.reverted, 'OD-14 ladys-routine: the floored routine sell executes').toBe(false);
        expect((supporting.proceedsWei ?? -1n) >= floor, 'OD-14 ladys-routine: proceeds >= floor').toBe(true);
    });

    it('horse-antirug: after the real removal, the anti-rug sell with amountOutMin 0 (recorded; D-59)', { timeout: CASE_TIMEOUT_MS }, async (ctx) => {
        const f = validateForkFixture<{
            tokenAddress: string;
            pairAddress: string;
            routerAddress: string;
            destinationOnBurn: string;
            lpRemovalTxHash: string;
            lpRemovalBlock: number;
            forkBlockNumber: number;
        }>(fixtureFile('rugs/eth-v2-horse.json'), [
            'tokenAddress',
            'pairAddress',
            'routerAddress',
            'destinationOnBurn',
            'lpRemovalTxHash',
            'lpRemovalBlock',
            'forkBlockNumber',
        ]);
        // Read the real removal through the local node while it is pinned at the removal block.
        await pinFork(provider, f.lpRemovalBlock, 'OD-14 horse-antirug (read the removal)');
        const removal = await readRemoteTx(provider, f.lpRemovalTxHash, 'OD-14 horse-antirug');

        const forkBlock = await pinFork(provider, f.forkBlockNumber, 'OD-14 horse-antirug');
        await prepareFork(provider, wallet);
        const t0 = await blockTimestamp(provider, f.forkBlockNumber);
        await setNextTimestamp(provider, t0 + 1);
        const held = await v2Buy(wallet, f.tokenAddress, ETH_SNIPE_AMOUNT_WEI, 'OD-14 horse-antirug');
        await setNextTimestamp(provider, t0 + 2);
        await approveMax(wallet, f.tokenAddress, f.routerAddress, 'OD-14 horse-antirug');
        const before = await reserves(f.pairAddress);
        const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
        const after = await reserves(f.pairAddress);

        const snap = await evmSnapshot(provider);
        const antirug = await v2Sell(wallet, f.tokenAddress, held, 0n, 'supporting');
        await evmRevert(provider, snap);
        const quote = await v2QuoteSell(provider, f.tokenAddress, held);
        const floor = quote === null ? null : floorFromQuote(quote, ROUTINE_SLIPPAGE_BPS);
        const snap2 = await evmSnapshot(provider);
        const floored = floor === null ? null : await v2Sell(wallet, f.tokenAddress, held, floor, 'supporting');
        await evmRevert(provider, snap2);
        const plainZero = await v2Sell(wallet, f.tokenAddress, held, 0n, 'plain');

        recordForkResult(ctx, {
            id: 'OD-14',
            forkBlock,
            result: {
                case: 'horse-antirug',
                held,
                removalReplay: replay.mode,
                removalReplayFailedAttempts: replay.failedAttempts,
                removalReplayBlockPrefix: replay.blockPrefix,
                removalReplayFeeSource: replay.feeSource,
                reservesBefore: [before.r0, before.r1],
                reservesAfter: [after.r0, after.r1],
                antirugZeroFloorReverted: antirug.reverted,
                antirugProceedsWei: antirug.proceedsWei,
                antirugRevertReason: antirug.reason,
                rugQuote: quote,
                rugFloor: floor,
                flooredReverted: floored ? floored.reverted : null,
                flooredRevertReason: floored ? floored.reason : 'no quote at the rug state',
                plainZeroFloorReverted: plainZero.reverted,
                plainZeroFloorRevertReason: plainZero.reason,
            },
            detail: 'HORSE bought at forkBlockNumber, real removal replayed from its sender, then the sells at the rug state',
        });
        // D-59 (24-27 Task 7): recorded, not asserted; 24-04 recorded this sell reverting in the drained pool.
        expect(ctx.task.meta.forkResults?.length, 'OD-14 horse-antirug: the case ran and was recorded').toBe(1);
    });

    it('v3-rug: a captured V3 rug, or the operator-acknowledged D-55 gap (never a silent skip)', { timeout: V3_RUG_CASE_TIMEOUT_MS }, async (ctx) => {
        const dir = `${FIXTURES}/rugs`;
        const captured = fs
            .readdirSync(dir)
            .filter((n) => /^eth-v3-.*\.json$/.test(n) && n !== 'eth-v3-CANDIDATE.json' && n !== 'eth-v3-gap-acknowledged.json');
        if (captured.length === 0) {
            const gapFile = `${dir}/eth-v3-gap-acknowledged.json`;
            const gap = fs.existsSync(gapFile)
                ? (JSON.parse(fs.readFileSync(gapFile, 'utf8')) as { gapAcknowledged?: { date?: string; words?: string } }).gapAcknowledged
                : undefined;
            if (!gap || typeof gap.words !== 'string' || gap.words.trim() === '' || typeof gap.date !== 'string') {
                throw new Error(
                    'D-55 V3 rug fixture not captured: no test/fork/fixtures/rugs/eth-v3-<name>.json and no eth-v3-gap-acknowledged.json with the operator words',
                );
            }
            // The gap has no V3 rug state to pin; the record carries the HORSE V2 rug pin, the only rug
            // replay the acknowledged gap leaves.
            const horse = validateForkFixture<{ forkBlockNumber: number }>(fixtureFile('rugs/eth-v2-horse.json'), ['forkBlockNumber']);
            recordForkResult(ctx, {
                id: 'OD-14',
                forkBlock: horse.forkBlockNumber,
                result: { case: 'v3-rug', outcome: 'gap-acknowledged', acknowledgedOn: gap.date },
                detail: 'no V3 rug captured; the operator acknowledged the D-55 gap',
            });
            expect(ctx.task.meta.forkResults?.length).toBe(1);
            return;
        }
        const results: { file: string; reverted: boolean }[] = [];
        for (const name of captured) {
            const f = validateForkFixture<{
                tokenAddress: string;
                poolAddress: string;
                feeTier: number;
                lpRemovalBlock: number;
                removalTxHash: string;
                forkBlockNumber: number;
            }>(`${dir}/${name}`, ['tokenAddress', 'poolAddress', 'feeTier', 'lpRemovalBlock', 'removalTxHash', 'forkBlockNumber']);
            await pinFork(provider, f.lpRemovalBlock, `OD-14 v3-rug ${name} (read the removal)`);
            const removal = await readRemoteTx(provider, f.removalTxHash, `OD-14 v3-rug ${name}`);
            const forkBlock = await pinFork(provider, f.forkBlockNumber, `OD-14 v3-rug ${name}`);
            await prepareFork(provider, wallet);
            const t0 = await blockTimestamp(provider, f.forkBlockNumber);
            const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
            const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
            const tok = new ethers.Contract(f.tokenAddress, ERC20_RW_ABI, wallet);
            await setNextTimestamp(provider, t0 + 1);
            await ((await weth.getFunction('deposit')({ value: ETH_SNIPE_AMOUNT_WEI })) as ethers.ContractTransactionResponse).wait();
            await setNextTimestamp(provider, t0 + 2);
            await ((await weth.getFunction('approve')(V3_SWAP_ROUTER02, ETH_SNIPE_AMOUNT_WEI)) as ethers.ContractTransactionResponse).wait();
            await setNextTimestamp(provider, t0 + 3);
            const buy = await sendAndWait(
                () =>
                    router.getFunction('exactInputSingle')(
                        {
                            tokenIn: WETH,
                            tokenOut: f.tokenAddress,
                            fee: f.feeTier,
                            recipient: wallet.address,
                            amountIn: ETH_SNIPE_AMOUNT_WEI,
                            amountOutMinimum: 0n,
                            sqrtPriceLimitX96: 0n,
                        },
                        { gasLimit: 1_500_000n },
                    ) as Promise<ethers.TransactionResponse>,
            );
            if (buy.reverted) throw new Error(`OD-14 v3-rug ${name}: the V3 buy before the removal reverted: ${buy.reason ?? 'status 0'}`);
            const held = (await tok.getFunction('balanceOf')(wallet.address)) as bigint;
            if (held <= 0n) throw new Error(`OD-14 v3-rug ${name}: the V3 buy delivered no tokens`);
            await setNextTimestamp(provider, t0 + 4);
            await approveMax(wallet, f.tokenAddress, V3_SWAP_ROUTER02, `OD-14 v3-rug ${name}`);
            const replay = await replayTx(provider, removal, { zeroMinsFallback: true, blockPrefixFallback: true });
            // Recorded, not asserted: the pool's in-range liquidity left by the removal. A V3 swap that
            // meets no liquidity reverts in the router whatever the floor (SwapRouter02 refuses a swap
            // entirely inside a zero-liquidity region), so a revert here is told apart from a floor revert.
            const poolLiquidityAfterRemoval = (await new ethers.Contract(f.poolAddress, V3_POOL_RW_ABI, provider).getFunction('liquidity')()) as bigint;
            const wethBefore = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;
            const sell = await sendAndWait(
                () =>
                    router.getFunction('exactInputSingle')(
                        {
                            tokenIn: f.tokenAddress,
                            tokenOut: WETH,
                            fee: f.feeTier,
                            recipient: wallet.address,
                            amountIn: held,
                            amountOutMinimum: 0n,
                            sqrtPriceLimitX96: 0n,
                        },
                        { gasLimit: 1_500_000n },
                    ) as Promise<ethers.TransactionResponse>,
            );
            const wethAfter = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;
            recordForkResult(ctx, {
                id: 'OD-14',
                forkBlock,
                result: {
                    case: 'v3-rug',
                    fixture: name,
                    held,
                    removalReplay: replay.mode,
                    removalReplayFailedAttempts: replay.failedAttempts,
                    removalReplayBlockPrefix: replay.blockPrefix,
                    removalReplayFeeSource: replay.feeSource,
                    poolLiquidityAfterRemoval,
                    antirugZeroFloorReverted: sell.reverted,
                    antirugProceedsWethWei: sell.reverted ? null : wethAfter - wethBefore,
                    antirugRevertReason: sell.reason,
                },
                detail: 'V3 position bought at forkBlockNumber, real removal replayed from its sender, anti-rug exactInputSingle with amountOutMinimum 0',
            });
            results.push({ file: name, reverted: sell.reverted });
        }
        // D-59 (24-27 Task 7): recorded, not asserted; 24-04 recorded every captured V3 rug's sell reverting.
        expect(
            results.map((r) => r.file),
            'OD-14 v3-rug: every captured V3 rug ran and was recorded',
        ).toEqual(captured);
    });
});
