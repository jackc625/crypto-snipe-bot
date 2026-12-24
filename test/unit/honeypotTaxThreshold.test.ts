// test/unit/honeypotTaxThreshold.test.ts
// Phase 18 plan 18-09 Task 1 — Tax-threshold enforcement unit tests.
//
// Tests:
//   8.  V2 buyTaxBps=999, maxBuyTaxBps=1000 → safe.
//   8b. V2 buyTaxBps=1001, maxBuyTaxBps=1000 → unsafe with reason 'buy-tax-exceeded'.
//   9.  V2 sellTaxBps=1001 with maxSellTaxBps=1000 → unsafe with reason 'sell-tax-exceeded'.
//   10. V3 sellTaxBps=1500 with maxSellTaxBps=1000 → unsafe (V3 enforces same thresholds).
//
// Strategy (plan 28-40, D-10): the real eth ChainContext, its HTTP provider a real JsonRpcProvider on a loopback node
// whose every eth_call reverts with revert data encoding RoundtripResult /
// RoundtripResultV3 with chosen buy/sell tax bps. Aggregation rule is exercised end-to-end
// (3 probes return identical tax payloads; 50%/100% gating logic determines the verdict).

import { afterEach, beforeAll, describe, it, expect, vi, beforeEach } from 'vitest';
import { Interface } from 'ethers';
import type { ChainContext } from '../../src/chain/index.ts';
import { HONEYPOT_CHECKER_ABI } from '../../src/safety/honeypot/abi.ts';
import { must } from '../helpers/must.ts';
import { startLoopbackRpc, type LoopbackRpc } from '../helpers/loopbackRpc.ts';
import { initForTest } from '../rails/initSetup.ts';

const iface = new Interface(HONEYPOT_CHECKER_ABI);

/**
 * Build a revert-data hex string that ethers `parseError` decodes as
 * RoundtripResult or RoundtripResultV3 (status=0x07 → all asserts passed).
 */
function makeRoundtripRevert(errorName: 'RoundtripResult' | 'RoundtripResultV3', buyTaxBps: number, sellTaxBps: number, status: number = 0x07): string {
    return iface.encodeErrorResult(errorName, [buyTaxBps, sellTaxBps, status]);
}

const CHECKER = '0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD';
let base: ChainContext;
const nodes: LoopbackRpc[] = [];

beforeAll(async () => {
    const reg = await import('../../src/chain/index.ts');
    await initForTest();
    base = reg.createChainContext({ ...must(reg.buildChainRegistry().get('eth'), 'the eth chain config'), wsRpcUrl: null });
});

afterEach(async () => {
    for (const n of nodes.splice(0)) await n.close();
});

/** The real eth context with the case's checker settings; every eth_call its provider sends reverts with `revertData`. */
async function revertingCtx(revertData: string, overrides?: Partial<{ maxBuyTaxBps: number; maxSellTaxBps: number }>): Promise<ChainContext> {
    const node = await startLoopbackRpc((call) =>
        call.method === 'eth_call'
            ? { error: { code: 3, message: 'execution reverted', data: revertData } }
            : { error: { code: -32601, message: `unexpected method ${call.method}` } },
    );
    nodes.push(node);
    return {
        ...base,
        httpProvider: node.provider(1),
        chain: {
            ...base.chain,
            snipeAmount: '0.003',
            honeypotChecker: {
                ...base.chain.honeypotChecker,
                method: 'on-chain-contract',
                deployedAddress: CHECKER,
                maxBuyTaxBps: overrides?.maxBuyTaxBps ?? 1000,
                maxSellTaxBps: overrides?.maxSellTaxBps ?? 1000,
            },
        },
    };
}

const v2Dex = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

const v3Dex = {
    dexType: 'v3' as const,
    name: 'uniswap-v3',
    factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    swapRouterAddress: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
    quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
};

// Realistic 20-byte token address (checksummed via ethers v6) used by all tests
// — ethers `Interface.encodeFunctionData` rejects placeholder strings like
// "0xtoken" with INVALID_ARGUMENT, which would otherwise trip the wrapper's
// outer try/catch and produce a verdict='unsafe' with reason=<ethers message>.
const TOKEN_ADDR = '0x000000000000000000000000000000000000abcd';

describe('Phase 18 plan 18-09 Task 1 — tax-threshold enforcement (V2 + V3)', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('Test 8 (V2): buyTaxBps=999 + maxBuyTaxBps=1000 → safe', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await revertingCtx(makeRoundtripRevert('RoundtripResult', 999, 100));

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        expect(result.verdict).toBe('safe');
        if (result.verdict === 'safe') {
            expect(result.evidence.buyTaxBps).toBe(999);
            expect(result.evidence.sellTaxBps).toBe(100);
        }
    });

    it('Test 8b (V2): buyTaxBps=1001 + maxBuyTaxBps=1000 → unsafe with reason buy-tax-exceeded', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await revertingCtx(makeRoundtripRevert('RoundtripResult', 1001, 100));

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        expect(result.verdict).toBe('unsafe');
        if (result.verdict === 'unsafe') {
            expect(result.reason).toBe('buy-tax-exceeded');
        }
    });

    it('Test 9 (V2): sellTaxBps=1001 + maxSellTaxBps=1000 → unsafe with reason sell-tax-exceeded', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await revertingCtx(makeRoundtripRevert('RoundtripResult', 50, 1001));

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        expect(result.verdict).toBe('unsafe');
        if (result.verdict === 'unsafe') {
            expect(result.reason).toBe('sell-tax-exceeded');
        }
    });

    it('Test 10 (V3): sellTaxBps=1500 with maxSellTaxBps=1000 → unsafe (V3 enforces same thresholds)', async () => {
        const { simulateViaContractV3 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await revertingCtx(makeRoundtripRevert('RoundtripResultV3', 100, 1500));

        const result = await simulateViaContractV3(ctx, v3Dex, TOKEN_ADDR, CHECKER, 3000);

        expect(result.verdict).toBe('unsafe');
        if (result.verdict === 'unsafe') {
            expect(result.reason).toBe('sell-tax-exceeded');
        }
    });
});
