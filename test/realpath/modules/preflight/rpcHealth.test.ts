// test/realpath/modules/preflight/rpcHealth.test.ts
// The preflight RPC checks (src/ops/preflight/checks/rpc.ts, OPS-LIVE-03): checkRpcChainId asks the RPC itself for
// its chain ID (eth_chainId; the bot's providers have a static network, so getNetwork() would only repeat the
// configured chain, Phase 24 plan 24-06, AUD-TX-028) and fails a mismatch or an unreachable RPC by name;
// checkRpcBlockAge fails a latest block older than the chain's blockAgeToleranceSec.
//
// Phase 28 plan 28-28 Task 3 (TEST-06, D-07, D-10): moved here from test/unit/preflight/rpcHealth.test.ts, which
// faked the database module, the transaction manager, the notifier and the logger, and cast a hand-built chain with
// a provider fake (getNetwork, send, getBlock) to the chain type. Here the real checks run on the scenario's ETH
// chain context: the chain ID is the fake node's eth_chainId answer, an unreachable RPC is the gateway's HTTP 502
// (the harness's outage; it cannot refuse a TCP connection), and the latest block is the one the case mines, aged
// by the virtual clock. The two wrong-chain cases are covered by test/realpath/triage/AUD-TX-028.test.ts
// (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { createScenario, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import type { PreflightChain } from '../../../../src/ops/preflight/index.ts';
import { must } from '../../../helpers/must.ts';

const TEST_TIMEOUT_MS = 60_000;

/** The scenario's ETH chain as the preflight checks take it. */
function preflightChain(sc: Scenario): PreflightChain {
    return { ...sc.ctx.chain, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet };
}

/** The node's eth_chainId requests since `from`. */
function chainIdRequests(sc: Scenario, from: number): number {
    return sc.node.callLog.slice(from).filter((c) => c.method === 'eth_chainId').length;
}

/**
 * Mine an empty block at a whole second of the virtual clock (after the scenario's own setup blocks), so the age the
 * check computes is exact, then let `ageSec` pass. Returns the block's timestamp.
 */
async function latestBlockAged(sc: Scenario, ageSec: number): Promise<number> {
    await stepFor(5_000);
    await stepFor(1_000 - (Date.now() % 1_000));
    const number = sc.node.mine({ include: [] });
    const block = must(await stepUntil(sc.ctx.httpProvider.getBlock(number)), 'the mined block');
    expect(block.timestamp, 'the block is stamped at the clock').toBe(Math.floor(Date.now() / 1_000));
    await stepFor(ageSec * 1_000, 1_000);
    return block.timestamp;
}

describe('checkRpcChainId on the real path', () => {
    it('passes when httpProvider.getNetwork().chainId === chain.chainId (both === 1)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { checkRpcChainId } = await import('../../../../src/ops/preflight/index.ts');
        const from = sc.node.callLog.length;
        const result = await stepUntil(checkRpcChainId(preflightChain(sc)));
        expect(result).toEqual({ chain: 'eth', check: 'rpc-chainid', passed: true, reason: undefined, details: { expected: 1, got: 1 } });
        expect(chainIdRequests(sc, from), 'the check asked the node').toBe(1);
    });

    it('fails as unreachable when the eth_chainId request rejects', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { checkRpcChainId } = await import('../../../../src/ops/preflight/index.ts');
        sc.node.failNext('eth_chainId', { http: { status: 502, statusMessage: 'Bad Gateway', body: 'Bad Gateway' } });
        const result = await stepUntil(checkRpcChainId(preflightChain(sc)));
        expect(result).toMatchObject({ chain: 'eth', check: 'rpc-chainid', passed: false, details: { expected: 1 } });
        expect(result.reason).toMatch(/^RPC unreachable: server response 502 Bad Gateway/);
    });
});

describe('checkRpcBlockAge on the real path', () => {
    it('passes when block.timestamp is fresh (60s old, well under 300s tolerance)', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(sc.ctx.chain.blockAgeToleranceSec).toBe(300);
        const { checkRpcBlockAge } = await import('../../../../src/ops/preflight/index.ts');
        await latestBlockAged(sc, 60);
        const result = await stepUntil(checkRpcBlockAge(preflightChain(sc)));
        expect(result).toEqual({ chain: 'eth', check: 'rpc-block-age', passed: true, reason: undefined, details: { blockAgeSec: 60, toleranceSec: 300 } });
    });

    it('fails when block tip stale (750s > 300s tolerance) with blockAgeSec + toleranceSec details', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { checkRpcBlockAge } = await import('../../../../src/ops/preflight/index.ts');
        await latestBlockAged(sc, 750);
        const result = await stepUntil(checkRpcBlockAge(preflightChain(sc)));
        expect(result).toEqual({
            chain: 'eth',
            check: 'rpc-block-age',
            passed: false,
            reason: 'RPC block tip stale: 750s > 300s tolerance',
            details: { blockAgeSec: 750, toleranceSec: 300 },
        });
    });
});
