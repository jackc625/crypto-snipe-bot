// test/unit/provider.test.ts
// Unit tests for INFRA-02: getProvider() returns the same cached instance
// on repeated calls for the same network key, and distinct instances for
// different network keys. No real network calls — ethers and CONFIG are mocked.

import { describe, it, expect, vi, beforeEach } from 'vitest';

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
// Mock CONFIG so provider.ts can import it without env vars
// ---------------------------------------------------------------------------

vi.mock('../../src/config/legacy.ts', () => ({
    CONFIG: {
        // A legacy network key, as src/config.ts validates CONFIG.network against its rpc table.
        network: 'mainnet',
        rpc: {
            eth: 'https://eth-rpc.example.com',
            bsc: 'https://bsc-rpc.example.com',
            sepolia: 'https://sepolia-rpc.example.com',
            mainnet: 'https://eth-rpc.example.com',
        },
        walletPrivateKey: '0x' + '1'.repeat(64),
    },
}));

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

    it('two calls with the same network return the exact same instance (===)', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');

        const first = getProvider('eth', undefined, 1);
        const second = getProvider('eth', undefined, 1);

        expect(first).toBe(second);
        // Constructor called only once — second call hits the cache
        expect(constructorCallCount).toBe(1);
    });

    it('two calls with no argument (uses CONFIG.network default) return the same instance', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');

        const first = getProvider();
        const second = getProvider();

        expect(first).toBe(second);
        expect(constructorCallCount).toBe(1);
    });

    it('calls with different networks return different instances', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');

        const ethProvider = getProvider('eth', undefined, 1);
        const bscProvider = getProvider('bsc');

        expect(ethProvider).not.toBe(bscProvider);
        // Constructor called once per unique network
        expect(constructorCallCount).toBe(2);
    });

    it('throws an error when no RPC URL is configured for the requested network', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');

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
        const p = getProvider('eth', 'https://eth-rpc.example.com', 1) as unknown as MockJsonRpcProvider;
        expect(p._url).toBe('https://eth-rpc.example.com');
        expect(p._network).toEqual({ chainId: 1n });
        expect(p._options).toEqual({ staticNetwork: true });
    });

    it('a legacy no-argument call takes the chain ID of its legacy network key (mainnet 1, sepolia 11155111, bsc 56)', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        expect((getProvider() as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 1n });
        expect((getProvider('sepolia') as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 11155111n });
        expect((getProvider('bsc') as unknown as MockJsonRpcProvider)._network).toEqual({ chainId: 56n });
        expect((getProvider('bsc') as unknown as MockJsonRpcProvider)._options).toEqual({ staticNetwork: true });
    });

    it('a key with no chain ID and no legacy entry throws naming it, and builds nothing', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        expect(() => getProvider('eth', 'https://eth-rpc.example.com')).toThrow(/No chain ID for network "eth"/);
        expect(constructorCallCount).toBe(0);
    });

    it('a cached provider is returned only for the chain ID it was built with', async () => {
        const { getProvider } = await import('../../src/infra/providers/index.ts');
        const first = getProvider('eth', 'https://eth-rpc.example.com', 1);
        expect(getProvider('eth')).toBe(first);
        expect(() => getProvider('eth', 'https://eth-rpc.example.com', 56)).toThrow(/chain ID 56 differs from the chain ID 1/);
    });
});
