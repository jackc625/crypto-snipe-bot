// test/realpath/modules/safety/simulateSwapForChain.test.ts
// Phase 28 plan 28-27 Task 2 (TEST-06, D-07, D-08): the safety bank's swap simulation
// (src/safety/tokenSafety.ts simulateSwapForChain) on the real path. Rewritten from
// test/unit/safetyBank/simulateSwapForChain.test.ts, which faked ethers' Contract (the router's staticCall)
// and cast a hand-built chain context to ChainContext.
//
// Here the real simulation runs on the scenario's chain context and V2 router: swapExactETHForTokens goes to
// the fake node as one eth_call (a staticCall, nothing signed) through the real readContract, and the
// router answers with the scenario's constant-product quote, or the case's revert. A transport failure is
// the gateway's HTTP 502 (the harness's outage).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, getAddress, parseEther } from 'ethers';
import { revertReason } from '../../harness/chain.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

const SWAP = 'swapExactETHForTokens(uint256,address[],address,uint256)';
const ROUTER = new Interface([`function ${SWAP} payable returns (uint256[])`]);
const SWAP_SELECTOR = must(ROUTER.getFunction('swapExactETHForTokens'), 'the swap function').selector;

async function simulate(sc: Scenario<'v2'>): Promise<boolean> {
    const { simulateSwapForChain } = await import('../../../../src/safety/tokenSafety.ts');
    return stepUntil(simulateSwapForChain(sc.ctx, sc.dex.routerAddress, sc.token));
}

/** The swap simulations the code sent to the scenario's router. */
function swapCalls(sc: Scenario<'v2'>, from: number): Array<{ method: string; params: unknown }> {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.to === sc.dex.routerAddress.toLowerCase() && c.selector === SWAP_SELECTOR)
        .map((c) => ({ method: c.method, params: c.params }));
}

describe('simulateSwapForChain on the real path (src/safety/tokenSafety.ts)', () => {
    it('a router whose swap reverts (TRANSFER_FROM_FAILED, a honeypot) is refused (false)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.dex.routerAddress, SWAP, revertReason('TransferHelper: TRANSFER_FROM_FAILED'));

        expect(await simulate(sc)).toBe(false);
    });

    it('a swap simulation the RPC gateway fails (HTTP 502, not a contract revert) is refused (false)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        const outage = sc.node.failNext('eth_call', {
            to: sc.dex.routerAddress,
            selector: SWAP_SELECTOR,
            http: { status: 502, statusMessage: 'Bad Gateway', body: '<html><body><h1>502 Bad Gateway</h1></body></html>' },
        });

        expect(await simulate(sc)).toBe(false);
        expect(outage.fired).toBe(1);
    });

    it(
        'the simulation is one eth_call of swapExactETHForTokens on the router (the snipe amount, WETH to the token, to the wallet), nothing sent, and passes (true)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
            const fromCall = sc.node.callLog.length;

            expect(await simulate(sc)).toBe(true);

            const calls = swapCalls(sc, fromCall);
            expect(calls.map((c) => c.method)).toEqual(['eth_call']);
            const tx = must((calls[0]?.params as Array<{ data: string; value?: string }> | undefined)?.[0], 'the eth_call transaction');
            expect(BigInt(must(tx.value, 'the call value'))).toBe(parseEther(sc.ctx.chain.snipeAmount));
            const [amountOutMin, path, to] = ROUTER.decodeFunctionData('swapExactETHForTokens', tx.data);
            expect(amountOutMin).toBe(0n);
            expect((path as string[]).map((a) => getAddress(a))).toEqual([getAddress(sc.weth), getAddress(sc.token)]);
            expect(getAddress(String(to))).toBe(getAddress(sc.wallet.address));
            expect(sc.node.submitted).toEqual([]);
        },
    );
});
