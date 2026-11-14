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

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults';
import {
    WETH,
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
} from './forkKit';

const BUY_ETH = ethers.parseEther('0.05');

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
        const candidates = validateForkFixture<{ token: string; pair: string; block: number }[]>(fixtureFile('taxed/eth-v2-taxed-candidates.json'), ['token', 'pair', 'block']);
        const router = new ethers.Contract(V2_ROUTER, V2_ROUTER_RW_ABI, provider);
        let completed = 0;
        for (const c of candidates) {
            const label = `D-34 ${c.token}`;
            const forkBlock = await pinFork(provider, c.block, label);
            await prepareFork(provider, wallet);
            let quotedBuy: bigint;
            let held: bigint;
            try {
                quotedBuy = ((await router.getFunction('getAmountsOut')(BUY_ETH, [WETH, c.token])) as bigint[])[1];
                held = await v2Buy(wallet, c.token, BUY_ETH, label);
            } catch (err) {
                // A candidate that cannot be bought at its block is recorded as such (data), not hidden.
                recordForkResult(ctx, { id: 'D-34', forkBlock, result: { token: c.token, pair: c.pair, outcome: 'buy-failed', reason: safeReason(err) }, detail: 'the candidate could not be bought at its block' });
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

            const sellTaxBps = supporting.proceedsWei !== null && grossQuote !== null && grossQuote > 0n && grossQuote > supporting.proceedsWei ? ((grossQuote - supporting.proceedsWei) * 10000n) / grossQuote : 0n;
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
});
