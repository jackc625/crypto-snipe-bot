// test/integration/honeypotDispatch.test.ts
// Phase 18 plan 18-09 Task 1 — Multi-amount probe aggregation tests (D-AGGREGATION).
//
// Tests:
//   11. V2 probe1 (1%) safe + probe2 (50%) revert + probe3 (100%) revert →
//       overall unsafe with evidence.probeResults.length === 3.
//   12. V2 probe1 (1%) revert + probe2 (50%) safe + probe3 (100%) safe →
//       overall safe with evidence.probeResults[0].ok === false (advisory recorded).
//
// D-AGGREGATION rule:
//   - Any gating probe (50% or 100%) unsafe → overall unsafe.
//   - 1% probe revert → evidence-only (advisory), does NOT block.
//   - All gating probes safe AND tax thresholds NOT exceeded → overall safe.
//
// Plan 28-41 (D-10): the real eth ChainContext, its HTTP provider a real JsonRpcProvider on a loopback node
// (test/helpers/loopbackRpc.ts) that answers each probe's eth_call by the probe's value, instead of a hand-built
// context cast to any.

import { afterEach, beforeAll, describe, it, expect, vi, beforeEach } from 'vitest';
import { ethers, Interface } from 'ethers';
import type { ChainContext } from '../../src/chain/index.ts';
import { HONEYPOT_CHECKER_ABI } from '../../src/safety/honeypot/abi.ts';
import { must } from '../helpers/must.ts';
import { startLoopbackRpc, type LoopbackRpc, type RpcCall, type RpcReply } from '../helpers/loopbackRpc.ts';
import { initForTest } from '../rails/initSetup.ts';

const iface = new Interface(HONEYPOT_CHECKER_ABI);

function makeRoundtripRevert(buyTaxBps: number, sellTaxBps: number, status: number = 0x07): string {
    return iface.encodeErrorResult('RoundtripResult', [buyTaxBps, sellTaxBps, status]);
}

function makeBuyFailedRevert(reason: string): string {
    return iface.encodeErrorResult('BuyFailed', [reason]);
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

/** An eth_call that reverts with `data`. */
function revert(data: string): RpcReply {
    return { error: { code: 3, message: 'execution reverted', data } };
}

/** The value (wei) of the probe an eth_call carries. */
function probeValue(call: RpcCall): bigint | undefined {
    const tx = call.params[0] as { value?: string } | undefined;
    return tx?.value === undefined ? undefined : BigInt(tx.value);
}

/** The real eth context with the checker settings; its provider's every eth_call is answered by `onProbe(value)`. */
async function probingCtx(onProbe: (value: bigint | undefined) => RpcReply): Promise<ChainContext> {
    const node = await startLoopbackRpc((call) =>
        call.method === 'eth_call' ? onProbe(probeValue(call)) : { error: { code: -32601, message: `unexpected method ${call.method}` } },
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
                maxBuyTaxBps: 1000,
                maxSellTaxBps: 1000,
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

const TOKEN_ADDR = '0x000000000000000000000000000000000000abcd';

const snipeWei = ethers.parseEther('0.003');
const oneCent = snipeWei / 100n;
const fifty = snipeWei / 2n;
const hundred = snipeWei;

describe('Phase 18 plan 18-09 Task 1 — multi-amount aggregation (D-AGGREGATION)', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('Test 11: 1% safe + 50% revert + 100% revert → overall unsafe with probeResults.length === 3', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');

        const ctx = await probingCtx((value) => {
            if (value === oneCent) return revert(makeRoundtripRevert(100, 100));
            if (value === fifty) return revert(makeBuyFailedRevert('BUY_BAL_ZERO'));
            if (value === hundred) return revert(makeBuyFailedRevert('BUY_BAL_ZERO'));
            return { error: { code: -32000, message: 'unexpected probe size' } };
        });

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        expect(result.verdict).toBe('unsafe');
        expect(result.evidence.probeResults).toBeDefined();
        expect(result.evidence.probeResults).toHaveLength(3);
    });

    it('Test 12: 1% revert (advisory) + 50% safe + 100% safe → overall safe with probeResults[0].ok === false', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');

        const ctx = await probingCtx((value) => {
            if (value === oneCent) return revert(makeBuyFailedRevert('DUST_REVERT'));
            if (value === fifty) return revert(makeRoundtripRevert(100, 100));
            if (value === hundred) return revert(makeRoundtripRevert(100, 100));
            return { error: { code: -32000, message: 'unexpected probe size' } };
        });

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        expect(result.verdict).toBe('safe');
        expect(result.evidence.probeResults).toBeDefined();
        expect(result.evidence.probeResults).toHaveLength(3);
        const probes = must(result.evidence.probeResults, 'the probe results');

        // Per D-AGGREGATION, probeResults are listed in probe-size order:
        // [0]=1%, [1]=50%, [2]=100%. The 1% probe MUST be ok:false (advisory).
        expect(must(probes[0], 'the 1% probe').ok).toBe(false);
        expect(must(probes[1], 'the 50% probe').ok).toBe(true);
        expect(must(probes[2], 'the 100% probe').ok).toBe(true);
    });
});
