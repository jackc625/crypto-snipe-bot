// test/integration/honeypotUnknownFailsClosed.test.ts
// Phase 18 plan 18-09 Task 1 — Edge-case fail-closed verification.
//
// Per PITFALLS #1 + D-UNKNOWN-POLICY: every RPC-level edge case (timeout, no
// revert, malformed revert) MUST produce verdict !== 'safe'. A vacuous-pass
// regression in this layer would defeat the entire phase.
//
// Tests:
//   4. V2 provider.call throws { message: 'network timeout' } with no data    → 'unsafe' (aggregator: all-gating-probes ok:false → unsafe).
//   5. V2 provider.call resolves (contract bug — no revert)                   → 'unsafe' with reason 'no-terminal-revert' (Plan 18-WR-01 tightened: was not.toBe('safe')).
//   6. V2 provider.call rejects with malformed revert data '0x1234'           → 'unsafe'.
//   7. V3 path with QuoteFailed revert (iter-2 Blocker #1)                    → 'unsafe' with reason starting 'quote-failed'.
//
// Plan 28-41 (D-10): the real eth ChainContext, its HTTP provider a real JsonRpcProvider on a loopback node
// (test/helpers/loopbackRpc.ts) that gives each eth_call the case's answer, instead of a hand-built context cast
// to any.

import { afterEach, beforeAll, describe, it, expect, vi, beforeEach } from 'vitest';
import { Interface } from 'ethers';
import type { ChainContext } from '../../src/chain/index.ts';
import { HONEYPOT_CHECKER_ABI } from '../../src/safety/honeypot/abi.ts';
import { must } from '../helpers/must.ts';
import { startLoopbackRpc, type LoopbackRpc, type RpcReply } from '../helpers/loopbackRpc.ts';
import { initForTest } from '../rails/initSetup.ts';

const iface = new Interface(HONEYPOT_CHECKER_ABI);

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

/** The real eth context with the checker settings; its provider's every eth_call gets `reply`. */
async function answeringCtx(reply: RpcReply): Promise<ChainContext> {
    const node = await startLoopbackRpc((call) =>
        call.method === 'eth_call' ? reply : { error: { code: -32601, message: `unexpected method ${call.method}` } },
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

const v3Dex = {
    dexType: 'v3' as const,
    name: 'uniswap-v3',
    factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    swapRouterAddress: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
    quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
};

const TOKEN_ADDR = '0x000000000000000000000000000000000000abcd';

describe('Phase 18 plan 18-09 Task 1 — unknown semantics fail closed (V2 + V3)', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    it('Test 4: V2 provider.call throws message-only network error with no revert data → unsafe', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await answeringCtx({ error: { code: -32000, message: 'network timeout' } });

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        // Plan 18-WR-01 tightened: assert the precise verdict, not just "not safe".
        // RPC noise → no revert data → decodeTerminalRevert returns ok:false with
        // a network-timeout fallback reason. All 3 gating probes ok:false →
        // aggregator returns 'unsafe'.
        expect(result.verdict).toBe('unsafe');
    });

    it('Test 5: V2 provider.call RESOLVES (no revert — contract bug) → unsafe with reason no-terminal-revert', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await answeringCtx({ result: '0x' });

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        // Plan 18-WR-01 tightened: assert the precise verdict + reason.
        // When the contract DOESN'T revert (which violates its design invariant),
        // each probe returns ok:false reason:'no-terminal-revert'. aggregateProbes
        // treats all-gating-probes-ok:false as 'unsafe' (NOT 'unknown') — the
        // previous `not.toBe('safe')` masked refactors that accidentally flipped
        // the verdict between 'unsafe' and 'unknown'.
        expect(result.verdict).toBe('unsafe');
        if (result.verdict === 'unsafe') {
            expect(result.reason).toMatch(/no-terminal-revert/);
        }
    });

    it('Test 6: V2 provider.call rejects with malformed revert data 0x1234 → unsafe', async () => {
        const { simulateViaContractV2 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const ctx = await answeringCtx({ error: { code: 3, message: 'execution reverted', data: '0x1234' } });

        const result = await simulateViaContractV2(ctx, v2Dex, TOKEN_ADDR, CHECKER);

        // Plan 18-WR-01 tightened: assert the precise verdict, not just "not safe".
        // Malformed revert → parseError fails → fallback to err.message → all
        // gating probes ok:false → aggregator returns 'unsafe'.
        expect(result.verdict).toBe('unsafe');
    });

    it('Test 7: V3 path QuoteFailed revert → unsafe with reason starting quote-failed (iter-2 Blocker #1)', async () => {
        const { simulateViaContractV3 } = await import('../../src/safety/honeypot/checkerContract.ts');
        const data = iface.encodeErrorResult('QuoteFailed', ['buy-quote-failed']);
        const ctx = await answeringCtx({ error: { code: 3, message: 'execution reverted', data } });

        const result = await simulateViaContractV3(ctx, v3Dex, TOKEN_ADDR, CHECKER, 3000);

        expect(result.verdict).toBe('unsafe');
        if (result.verdict === 'unsafe') {
            expect(result.reason.startsWith('quote-failed')).toBe(true);
        }
    });
});
