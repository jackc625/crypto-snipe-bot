// test/fork/phase24/d34-taxed-token.fork.test.ts
// Phase 24 plan 24-04 Task 5 — the D-34 taxed-token check (ruling D-34, the D-28+D-34 floor row; premise check D-49).
//
// D-34: every V2 sell uses swapExactTokensForETHSupportingFeeOnTransferTokens. Its premise: a taxed
// (fee-on-transfer) token's sell reverts under the plain swapExactTokensForETH and succeeds under the
// supporting variant. D-28 with D-34 (review L379@0b6e6a0): the routine floor 24-16 builds for a taxed
// token must still let the sell execute. A reserve-based getAmountsOut quote of the GROSS held amount
// can exceed what a taxed sell actually pays, so the floor is recorded two ways:
//   (i)  gross:      floor = quote(held) × (10000 − 500) / 10000, rounded down;
//   (ii) net of tax: floor = quote(held × (10000 − taxBps) / 10000) × (10000 − 500) / 10000, rounded down,
// with today's routine slippage (500 bps). If only (i) reverts, that is why 24-16 uses the net quote;
// if (ii) reverts too, the D-28+D-34 premise is contradicted and goes to the operator (D-49).
//
// For each candidate in test/fork/fixtures/taxed/eth-v2-taxed-candidates.json ([{ token, pair, block }],
// written by plan 24-04 Task 8 from the operator's read-only capture; a missing file FAILS by name):
// pin the block, buy 0.05 ETH through the V2 router (supporting variant), measure the transfer tax as
// received vs quoted (taxBps), then from that same state (evm_snapshot / evm_revert, so every variant
// sees exactly the state after the buy) try the plain and the supporting sell with amountOutMin 0 and
// the supporting sell with the gross and the net-of-tax floor. Records one D-34 row per candidate.
//
// The V3 half (carried from 24-03: AUD-EXIT-006 claim v3-taxed-token-has-no-path asks whether the
// deployed HoneypotChecker reports a tax for a real taxed token on V3, rather than reverting). For each
// pool in test/fork/fixtures/taxed/eth-v3-taxed-candidates.json ([{ token, pool, fee, block }], plan
// 24-04 Task 8; one pool from the operator's capture): pin the block, call the ETH checker the bot
// itself resolves (buildChainRegistry, as UFV-05 does) with checkV3(SwapRouter02, QuoterV2, token, amount, fee) through the local fork at the bot's own three
// probe amounts (snipe / 100, snipe / 2, snipe; src/utils/honeypot/checkerContract.ts) and decode its
// terminal revert; then buy 0.05 ETH of the token through SwapRouter02 exactInputSingle, measure the
// transfer tax against the QuoterV2 quote, and from the same post-buy state try the V3 sell with
// amountOutMinimum 0, with the gross floor and with the net-of-tax floor (V3 has no fee-on-transfer-
// safe variant). Records one D-34 row per pool with result.case 'v3'. Both halves record data; neither
// asserts the answer (D-49 compares it with the premise).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { HONEYPOT_CHECKER_ABI } from '../../../src/safety/honeypot/abi.ts';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import {
    WETH,
    WETH_RW_ABI,
    ERC20_RW_ABI,
    V3_SWAP_ROUTER02,
    V3_QUOTER_V2,
    V3_ROUTER02_ABI,
    ETH_SNIPE_AMOUNT_WEI,
    v3QuoteExactIn,
    sendAndWait,
    V2_ROUTER,
    V2_ROUTER_RW_ABI,
    ROUTINE_SLIPPAGE_BPS,
    localForkProvider,
    forkWallet,
    prepareFork,
    fixtureFile,
    floorFromQuote,
    v2Buy,
    v2Sell,
    v2QuoteSell,
    approveMax,
    evmSnapshot,
    evmRevert,
    safeReason,
} from './forkKit.ts';
import { initForTest } from '../../rails/initSetup.ts';
import { must } from '../../helpers/must.ts';

const BUY_ETH = ethers.parseEther('0.05');

const CHECKER_IFACE = new ethers.Interface(HONEYPOT_CHECKER_ABI);

/** The revert data of a failed eth_call, wherever ethers v6 put it, or null. */
function revertData(err: unknown): string | null {
    const e = err as { data?: unknown; info?: { error?: { data?: unknown } }; error?: { data?: unknown } } | null;
    for (const d of [e?.data, e?.info?.error?.data, e?.error?.data]) {
        if (typeof d === 'string' && /^0x[0-9a-fA-F]*$/.test(d)) return d;
        if (d && typeof d === 'object' && typeof (d as { data?: unknown }).data === 'string') return (d as { data: string }).data;
    }
    return null;
}

/** One checkV3 probe through the local fork, decoded as the bot decodes it: no terminal revert, a named checker error, or undecodable. */
async function checkerProbeV3(checker: string, from: string, token: string, fee: number, amountWei: bigint): Promise<Record<string, unknown>> {
    const data = CHECKER_IFACE.encodeFunctionData('checkV3', [V3_SWAP_ROUTER02, V3_QUOTER_V2, token, amountWei, fee]);
    try {
        await provider.call({ to: checker, data, value: amountWei, from });
        return { amountWei, outcome: 'no-terminal-revert' };
    } catch (err) {
        const raw = revertData(err);
        if (raw === null || raw.length < 10) return { amountWei, outcome: 'revert-without-data', reason: safeReason(err) };
        try {
            const parsed = CHECKER_IFACE.parseError(raw);
            if (!parsed) return { amountWei, outcome: 'undecodable', selector: raw.slice(0, 10) };
            const args: Record<string, unknown> = {};
            parsed.fragment.inputs.forEach((inp, i) => {
                args[inp.name] = parsed.args[i];
            });
            return { amountWei, outcome: parsed.name, ...args };
        } catch {
            return { amountWei, outcome: 'undecodable', selector: raw.slice(0, 10) };
        }
    }
}

/** A V3 sell of `amount` for WETH through SwapRouter02 exactInputSingle; never throws on a revert. */
async function v3Sell(
    token: string,
    fee: number,
    amount: bigint,
    minOut: bigint,
): Promise<{ reverted: boolean; reason: string | null; proceedsWethWei: bigint | null }> {
    const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
    const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
    const before = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;
    const r = await sendAndWait(
        () =>
            router.getFunction('exactInputSingle')(
                { tokenIn: token, tokenOut: WETH, fee, recipient: wallet.address, amountIn: amount, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n },
                { gasLimit: 1_500_000n },
            ) as Promise<ethers.TransactionResponse>,
    );
    const after = (await weth.getFunction('balanceOf')(wallet.address)) as bigint;
    return { reverted: r.reverted, reason: r.reason, proceedsWethWei: r.reverted ? null : after - before };
}

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;

beforeAll(() => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
});

afterAll(() => {
    provider.destroy();
});

describe('D-34: taxed V2 tokens under the plain and the fee-on-transfer-safe sell, with the routine floor', () => {
    it('every captured taxed candidate: taxBps, plain vs supporting, gross vs net-of-tax floor', { timeout: 1_200_000 }, async (ctx) => {
        // A missing candidates file fails here by name (FORK_FIXTURE_INVALID <file> (file): missing).
        const candidates = validateForkFixture<{ token: string; pair: string; block: number }[]>(fixtureFile('taxed/eth-v2-taxed-candidates.json'), [
            'token',
            'pair',
            'block',
        ]);
        const router = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, provider);
        let completed = 0;
        for (const c of candidates) {
            const label = `D-34 ${c.token}`;
            const forkBlock = await pinFork(provider, c.block, label);
            await prepareFork(provider, wallet);
            let quotedBuy: bigint;
            let held: bigint;
            try {
                quotedBuy = must(((await router.getFunction('getAmountsOut')(BUY_ETH, [WETH, c.token])) as bigint[])[1], 'the token output of getAmountsOut');
                held = await v2Buy(wallet, c.token, BUY_ETH, label);
            } catch (err) {
                // A candidate that cannot be bought at its block is recorded as such (data), not hidden.
                recordForkResult(ctx, {
                    id: 'D-34',
                    forkBlock,
                    result: { token: c.token, pair: c.pair, outcome: 'buy-failed', reason: safeReason(err) },
                    detail: 'the candidate could not be bought at its block',
                });
                continue;
            }
            const taxBps = quotedBuy > held ? ((quotedBuy - held) * 10000n) / quotedBuy : 0n;
            await approveMax(wallet, c.token, V2_ROUTER, label);
            const grossQuote = await v2QuoteSell(provider, c.token, held);
            const netQuote = await v2QuoteSell(provider, c.token, (held * (10000n - taxBps)) / 10000n);
            const grossFloor = grossQuote === null ? null : floorFromQuote(grossQuote, ROUTINE_SLIPPAGE_BPS);
            const netFloor = netQuote === null ? null : floorFromQuote(netQuote, ROUTINE_SLIPPAGE_BPS);

            const base = await evmSnapshot(provider);
            const plain = await v2Sell(wallet, c.token, held, 0n, 'plain');
            await evmRevert(provider, base);
            const s1 = await evmSnapshot(provider);
            const supporting = await v2Sell(wallet, c.token, held, 0n, 'supporting');
            await evmRevert(provider, s1);
            const s2 = await evmSnapshot(provider);
            const gross = grossFloor === null ? null : await v2Sell(wallet, c.token, held, grossFloor, 'supporting');
            await evmRevert(provider, s2);
            const net = netFloor === null ? null : await v2Sell(wallet, c.token, held, netFloor, 'supporting');

            const sellTaxBps =
                supporting.proceedsWei !== null && grossQuote !== null && grossQuote > 0n && grossQuote > supporting.proceedsWei
                    ? ((grossQuote - supporting.proceedsWei) * 10000n) / grossQuote
                    : 0n;
            recordForkResult(ctx, {
                id: 'D-34',
                forkBlock,
                result: {
                    token: c.token,
                    pair: c.pair,
                    held,
                    quotedBuy,
                    taxBps,
                    sellTaxBpsMeasured: sellTaxBps,
                    plainReverted: plain.reverted,
                    plainRevertReason: plain.reason,
                    supportingReverted: supporting.reverted,
                    supportingProceedsWei: supporting.proceedsWei,
                    grossQuote,
                    grossFloor,
                    grossFloorReverted: gross ? gross.reverted : null,
                    netQuote,
                    netFloor,
                    netFloorReverted: net ? net.reverted : null,
                    netFloorProceedsWei: net ? net.proceedsWei : null,
                    netFloorProceedsAboveFloor: net && net.proceedsWei !== null && netFloor !== null ? net.proceedsWei >= netFloor : null,
                },
                detail: 'bought 0.05 ETH (supporting variant); every sell variant from the same post-buy state',
            });
            completed++;
        }
        expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'D-34').length).toBe(candidates.length);
        expect(completed, 'D-34: at least one taxed candidate was bought and sold').toBeGreaterThan(0);
    });

    it(
        "every captured taxed V3 pool: the deployed checker's V3 round trip, and the V3 sell with no floor, the gross and the net-of-tax floor",
        { timeout: 1_200_000 },
        async (ctx) => {
            // The checker address the bot itself resolves for ETH (buildChainRegistry, as UFV-05 reads it: the
            // fork rails blank ETH_HONEYPOT_CHECKER_ADDRESS, so the template default resolves).
            const { buildChainRegistry } = await import('../../../src/chain/index.ts');
            await initForTest();
            const checker = buildChainRegistry().get('eth')?.honeypotChecker.deployedAddress ?? null;
            expect(checker, 'D-34 v3: the bot resolves an ETH HoneypotChecker address').toMatch(/^0x[0-9a-fA-F]{40}$/);
            // A missing pools file fails here by name (FORK_FIXTURE_INVALID <file> (file): missing).
            const file = fixtureFile('taxed/eth-v3-taxed-candidates.json');
            const pools = validateForkFixture<{ token: string; pool: string; fee: number; block: number }[]>(file, ['token', 'pool', 'fee', 'block']);
            pools.forEach((p, i) => {
                if (![100, 500, 3000, 10000].includes(p.fee))
                    throw new Error(`FORK_FIXTURE_INVALID ${file} [${i}].fee: malformed (expected a Uniswap V3 fee tier)`);
            });
            const probeAmounts = [ETH_SNIPE_AMOUNT_WEI / 100n, ETH_SNIPE_AMOUNT_WEI / 2n, ETH_SNIPE_AMOUNT_WEI];
            let completed = 0;
            for (const c of pools) {
                const label = `D-34 v3 ${c.token}`;
                const forkBlock = await pinFork(provider, c.block, label);
                await prepareFork(provider, wallet);
                const checkerAddress = must(checker, 'the ETH HoneypotChecker address of the bot registry');
                const checkerDeployed = (await provider.getCode(checkerAddress)) !== '0x';
                const checkerProbes: Record<string, unknown>[] | null = checkerDeployed ? [] : null;
                if (checkerProbes) for (const a of probeAmounts) checkerProbes.push(await checkerProbeV3(checkerAddress, wallet.address, c.token, c.fee, a));

                const tok = new ethers.Contract(c.token, ERC20_RW_ABI, wallet);
                const weth = new ethers.Contract(WETH, WETH_RW_ABI, wallet);
                const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
                const quotedBuy = await v3QuoteExactIn(provider, WETH, c.token, c.fee, BUY_ETH);
                let held = 0n;
                let buyReason: string | null = null;
                try {
                    await ((await weth.getFunction('deposit')({ value: BUY_ETH })) as ethers.ContractTransactionResponse).wait();
                    await ((await weth.getFunction('approve')(V3_SWAP_ROUTER02, BUY_ETH)) as ethers.ContractTransactionResponse).wait();
                    const before = (await tok.getFunction('balanceOf')(wallet.address)) as bigint;
                    const buy = await sendAndWait(
                        () =>
                            router.getFunction('exactInputSingle')(
                                {
                                    tokenIn: WETH,
                                    tokenOut: c.token,
                                    fee: c.fee,
                                    recipient: wallet.address,
                                    amountIn: BUY_ETH,
                                    amountOutMinimum: 0n,
                                    sqrtPriceLimitX96: 0n,
                                },
                                { gasLimit: 1_500_000n },
                            ) as Promise<ethers.TransactionResponse>,
                    );
                    if (buy.reverted) buyReason = buy.reason ?? 'status 0';
                    else held = ((await tok.getFunction('balanceOf')(wallet.address)) as bigint) - before;
                } catch (err) {
                    buyReason = safeReason(err);
                }
                if (held <= 0n) {
                    // A pool that cannot be bought at its block is recorded as such (data), not hidden.
                    recordForkResult(ctx, {
                        id: 'D-34',
                        forkBlock,
                        result: {
                            case: 'v3',
                            token: c.token,
                            pool: c.pool,
                            fee: c.fee,
                            checkerDeployed,
                            checkerProbes,
                            quotedBuy,
                            outcome: 'buy-failed',
                            reason: buyReason ?? 'the buy delivered no tokens',
                        },
                        detail: 'the V3 pool could not be bought at its block',
                    });
                    continue;
                }
                const taxBps = quotedBuy !== null && quotedBuy > held ? ((quotedBuy - held) * 10000n) / quotedBuy : 0n;
                await approveMax(wallet, c.token, V3_SWAP_ROUTER02, label);
                const grossQuote = await v3QuoteExactIn(provider, c.token, WETH, c.fee, held);
                const netQuote = await v3QuoteExactIn(provider, c.token, WETH, c.fee, (held * (10000n - taxBps)) / 10000n);
                const grossFloor = grossQuote === null ? null : floorFromQuote(grossQuote, ROUTINE_SLIPPAGE_BPS);
                const netFloor = netQuote === null ? null : floorFromQuote(netQuote, ROUTINE_SLIPPAGE_BPS);

                const base = await evmSnapshot(provider);
                const zero = await v3Sell(c.token, c.fee, held, 0n);
                await evmRevert(provider, base);
                const s1 = await evmSnapshot(provider);
                const gross = grossFloor === null ? null : await v3Sell(c.token, c.fee, held, grossFloor);
                await evmRevert(provider, s1);
                const net = netFloor === null ? null : await v3Sell(c.token, c.fee, held, netFloor);

                recordForkResult(ctx, {
                    id: 'D-34',
                    forkBlock,
                    result: {
                        case: 'v3',
                        token: c.token,
                        pool: c.pool,
                        fee: c.fee,
                        checkerDeployed,
                        checkerProbes,
                        held,
                        quotedBuy,
                        taxBps,
                        zeroFloorReverted: zero.reverted,
                        zeroFloorRevertReason: zero.reason,
                        zeroFloorProceedsWethWei: zero.proceedsWethWei,
                        grossQuote,
                        grossFloor,
                        grossFloorReverted: gross ? gross.reverted : null,
                        netQuote,
                        netFloor,
                        netFloorReverted: net ? net.reverted : null,
                        netFloorProceedsWethWei: net ? net.proceedsWethWei : null,
                        netFloorProceedsAboveFloor: net && net.proceedsWethWei !== null && netFloor !== null ? net.proceedsWethWei >= netFloor : null,
                    },
                    detail: 'checker checkV3 at the bot probe amounts; bought 0.05 ETH through SwapRouter02; every V3 sell from the same post-buy state',
                });
                completed++;
            }
            expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'D-34').length).toBe(pools.length);
            expect(completed, 'D-34 v3: at least one taxed V3 pool was bought and sold').toBeGreaterThan(0);
        },
    );
});
