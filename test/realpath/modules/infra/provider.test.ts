// test/realpath/modules/infra/provider.test.ts
// Phase 28 plan 28-22 (TEST-06, D-07, D-08): the HTTP provider factory (src/infra/providers/index.ts getProvider) on the
// real path. Rewritten from test/unit/provider.test.ts, which replaced ethers with constructor stubs and read their
// fields: here the providers are the real ethers JsonRpcProvider the factory builds, and their requests reach the fake
// node through the harness transport (harness/chain.ts installSeams).
//
// The scenario's graph loaded the factory once, and its chain context built the eth provider through it
// (src/chain/context.ts), so the cache the cases read is the one the bot reads. Observed: the instances returned, the
// requests that reach the node (the URL each was sent to; no eth_chainId, the effect of the static network), the
// network each provider reports, and the errors the factory throws.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';

type ProvidersModule = typeof import('../../../../src/infra/providers/index.ts');

/** The factory module the scenario's graph loaded (the same instance its chain context used). */
async function providers(): Promise<ProvidersModule> {
    return import('../../../../src/infra/providers/index.ts');
}

/** The HTTP RPC requests that reached the node since call index `from` (the chain's WebSocket traffic left out). */
function httpRequests(sc: Scenario, from: number): Array<[string, string]> {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.endpoint === 'rpc')
        .map((c) => [c.method, c.url]);
}

/** The eth_chainId requests that reached the node since call index `from`, on any transport. */
function chainIdRequests(sc: Scenario, from: number): number {
    return sc.node.callLog.slice(from).filter((c) => c.method === 'eth_chainId').length;
}

describe('getProvider: one cached provider per network key (INFRA-02)', () => {
    it('two calls with the same network return the provider the chain context built, and its requests reach the chain RPC URL', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();
        const url = sc.ctx.chain.httpRpcUrl;

        const first = getProvider('eth', url, 1);
        const second = getProvider('eth', url, 1);

        expect(first).toBe(second);
        expect(first).toBe(sc.ctx.httpProvider);
        const from = sc.node.callLog.length;
        expect(await stepUntil(first.getBlockNumber())).toBe(sc.node.head);
        expect(httpRequests(sc, from)).toEqual([['eth_blockNumber', url]]);
    });

    it('two calls with no argument use the legacy NETWORK key and return the same provider, whose requests reach the RPC URL of that key', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { NETWORK: 'mainnet' } });
        const { getProvider } = await providers();

        const first = getProvider();
        const second = getProvider();

        expect(first).toBe(second);
        // The legacy key is its own cache entry, not the eth chain's.
        expect(first).not.toBe(sc.ctx.httpProvider);
        const from = sc.node.callLog.length;
        expect(await stepUntil(first.getBlockNumber())).toBe(sc.node.head);
        expect(httpRequests(sc, from)).toEqual([['eth_blockNumber', sc.ctx.chain.httpRpcUrl]]);
    });

    it('calls with different networks return different providers', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();

        const eth = getProvider('eth', sc.ctx.chain.httpRpcUrl, 1);
        const bsc = getProvider('bsc');

        expect(eth).not.toBe(bsc);
        expect((await bsc.getNetwork()).chainId).toBe(56n);
        expect((await eth.getNetwork()).chainId).toBe(1n);
    });

    it('a network with no RPC URL throws naming it', async () => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();

        expect(() => getProvider('unknown-chain')).toThrow('No RPC URL configured for network: unknown-chain');
    });
});

describe('getProvider: every HTTP provider has a static network (AUD-TX-028)', () => {
    it('a named chain is built with its registry chain ID and sends no eth_chainId: the first request of a fresh key is the only request', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();
        const url = sc.ctx.chain.httpRpcUrl;
        const from = sc.node.callLog.length;

        // A key the bot never built, so this call builds a provider and its first request is the one below.
        const p = getProvider('eth-static-network', url, 1);
        expect((await p.getNetwork()).chainId).toBe(1n);
        expect(await stepUntil(p.getBlockNumber())).toBe(sc.node.head);

        expect(chainIdRequests(sc, from)).toBe(0);
        expect(httpRequests(sc, from)).toEqual([['eth_blockNumber', url]]);
    });

    it('a legacy no-argument call takes the chain ID of its legacy network key (mainnet 1, sepolia 11155111, bsc 56), with no eth_chainId sent', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { NETWORK: 'mainnet' } });
        const { getProvider } = await providers();
        const from = sc.node.callLog.length;

        expect((await getProvider().getNetwork()).chainId).toBe(1n);
        expect((await getProvider('sepolia').getNetwork()).chainId).toBe(11155111n);
        const bsc = getProvider('bsc');
        expect((await bsc.getNetwork()).chainId).toBe(56n);
        // The bsc provider's first request goes out alone: its network is static, so ethers asks no eth_chainId.
        expect(await stepUntil(bsc.getBlockNumber())).toBe(sc.node.head);

        expect(chainIdRequests(sc, from)).toBe(0);
        expect(httpRequests(sc, from)).toEqual([['eth_blockNumber', sc.ctx.chain.httpRpcUrl]]);
    });

    it('a key with no chain ID and no legacy entry throws naming it, and caches nothing', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();
        const url = sc.ctx.chain.httpRpcUrl;

        expect(() => getProvider('eth-unlisted', url)).toThrow('No chain ID for network "eth-unlisted"');
        // Nothing was cached for the key: a later call without a URL finds no provider and no URL.
        expect(() => getProvider('eth-unlisted')).toThrow('No RPC URL configured for network: eth-unlisted');
    });

    it('a cached provider is returned only for the chain ID it was built with', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { getProvider } = await providers();

        expect(getProvider('eth')).toBe(sc.ctx.httpProvider);
        expect(() => getProvider('eth', sc.ctx.chain.httpRpcUrl, 56)).toThrow(
            'getProvider(eth): chain ID 56 differs from the chain ID 1 its cached provider was built with',
        );
    });
});
