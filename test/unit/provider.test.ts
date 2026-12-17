// test/unit/provider.test.ts
// Unit tests for INFRA-02: getProvider() returns the same cached instance
// on repeated calls for the same network key, and distinct instances for
// different network keys. No real network calls — ethers and CONFIG are mocked.

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { initForTest } from '../rails/initSetup.ts';

// ---------------------------------------------------------------------------
// Mock ethers so no real JsonRpcProvider is created.
// provider.ts builds `new JsonRpcProvider(request, network)` from a FetchRequest it bounds with
// RPC_TIMEOUT_MS (Phase 24 plan 24-05, buildHttpProvider), so the mock supplies both as proper
// constructors (classes). Each provider instance is tagged with the request's url so we can assert
// identity without touching the network. Phase 24 plan 24-06 (AUD-TX-028): the provider is built
// with Network.from(chainId) and { staticNetwork: true }; the mock records both.
// ---------------------------------------------------------------------------

// Track construction call count across tests
let constructorCallCount = 0;

class MockFetchRequest {
    readonly url: string;
    timeout = 300000;
    getUrlFunc: unknown = undefined;
    constructor(url: string) {
        this.url = url;
    }
}

class MockJsonRpcProvider {
    readonly _url: string;
    readonly _network: unknown;
    readonly _options: unknown;
    constructor(request: MockFetchRequest, network?: unknown, options?: unknown) {
        this._url = request.url;
        this._network = network;
        this._options = options;
        constructorCallCount++;
    }
}

const MockNetwork = { from: (chainId: number) => ({ chainId: BigInt(chainId) }) };

vi.mock('ethers', () => {
    return {
        ethers: {
            JsonRpcProvider: MockJsonRpcProvider,
            WebSocketProvider: class MockWsProvider {},
            Wallet: class MockWallet {},
        },
        FetchRequest: MockFetchRequest,
        JsonRpcProvider: MockJsonRpcProvider,
        Network: MockNetwork,
        WebSocketProvider: class MockWsProvider {},
        Wallet: class MockWallet {},
        makeError: (message: string) => new Error(message),
    };
});

// ---------------------------------------------------------------------------
// The provider module's legacy settings (plan 27-17: read from the env when it loads)
// ---------------------------------------------------------------------------

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. The provider module reads the legacy network
// key, its RPC table and the wallet key from the env when it loads, so the values this suite's CONFIG mock
// gave are set as that env before any import (restored after the file; sepolia now shares the eth URL,
// which no case reads), and the boot's settings validation is mocked, as that mock kept it from running.
const savedProviderEnv = vi.hoisted(() => {
    const env: Record<string, string | undefined> = {
        NETWORK: 'mainnet',
        ETH_RPC_URL: 'https://eth-rpc.example.com',
        ALCHEMY_URL: undefined,
        BSC_RPC_URL: 'https://bsc-rpc.example.com',
        PRIVATE_KEY: '0x' + '1'.repeat(64),
    };
    const saved = new Map<string, string | undefined>();
    for (const [k, v] of Object.entries(env)) {
        saved.set(k, process.env[k]);
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    return saved;
});
afterAll(() => {
    for (const [k, v] of savedProviderEnv) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
});
vi.mock('../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('INFRA-02: getProvider() singleton cache', () => {
    // Re-import getProvider fresh for each test by resetting module registry.
    // vitest.config.ts has mockReset: true but module cache persists between
    // tests in the same file because the Map inside provider.ts is module-level.
    // We use vi.resetModules() + dynamic import to get a clean slate per test.

    beforeEach(() => {
        vi.resetModules();
        constructorCallCount = 0;
    });

    // Plan 27-17 (OD-63): 'eth' was a key only this suite's CONFIG mock gave the legacy RPC table; its URL
    // is now passed as the multi-chain path passes it (the cache is still keyed by the network name).
    it('two calls with the same network return the exact same instance (===)', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();

        const first = getProvider('eth', 'https://eth-rpc.example.com', 1);
        const second = getProvider('eth', 'https://eth-rpc.example.com', 1);

        expect(first).toBe(second);
        // Constructor called only once — second call hits the cache
        expect(constructorCallCount).toBe(1);
    });

    it('two calls with no argument (uses the legacy NETWORK default) return the same instance', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();

        const first = getProvider();
        const second = getProvider();

        expect(first).toBe(second);
        expect(constructorCallCount).toBe(1);
    });

    it('calls with different networks return different instances', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();

        const ethProvider = getProvider('eth', 'https://eth-rpc.example.com', 1);
        const bscProvider = getProvider('bsc');

        expect(ethProvider).not.toBe(bscProvider);
        // Constructor called once per unique network
        expect(constructorCallCount).toBe(2);
    });

    it('throws an error when no RPC URL is configured for the requested network', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();

        expect(() => getProvider('unknown-chain')).toThrow(/No RPC URL configured/);
    });
});

describe('AUD-TX-028: every HTTP provider has a static network', () => {
    beforeEach(() => {
        vi.resetModules();
        constructorCallCount = 0;
    });

    it('a named chain is built with its registry chain ID and staticNetwork: true', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();
        const p = getProvider('eth', 'https://eth-rpc.example.com', 1) as unknown as MockJsonRpcProvider;
        expect(p._url).toBe('https://eth-rpc.example.com');
        expect(p._network).toEqual({ chainId: 1n });
        expect(p._options).toEqual({ staticNetwork: true });
    });

    it('a legacy no-argument call takes the chain ID of its legacy network key (mainnet 1, sepolia 11155111, bsc 56)', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();
        expect((getProvider() as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 1n });
        expect((getProvider('sepolia') as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 11155111n });
        expect((getProvider('bsc') as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 56n });
        expect((getProvider('bsc') as unknown as MockJsonRpcProvider)._options).toEqual({ staticNetwork: true });
    });

    it('a key with no chain ID and no legacy entry throws naming it, and builds nothing', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();
        expect(() => getProvider('eth', 'https://eth-rpc.example.com')).toThrow(/No chain ID for network "eth"/);
        expect(constructorCallCount).toBe(0);
    });

    it('a cached provider is returned only for the chain ID it was built with', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        await initForTest();
        const first = getProvider('eth', 'https://eth-rpc.example.com', 1);
        expect(getProvider('eth')).toBe(first);
        expect(() => getProvider('eth', 'https://eth-rpc.example.com', 56)).toThrow(/chain ID 56 differs from the chain ID 1/);
    });
});
