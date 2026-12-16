import { describe, it, expect, vi, beforeEach } from 'vitest';

// Phase 24 plan 24-07 (D-38, AUD-BUY-008): the dashboard Start's onRestart no longer builds a
// WebSocket provider (was: removeWsProvider + getWsProvider + a ctx.wsProvider write when the
// provider was missing or destroyed). The chain's WebSocket owner alone builds and reconnects it;
// Start re-registers each DEX listener with the owner, which replaces the earlier registration of
// that DEX. The two restart simulations below drive that owner path with the real
// src/utils/provider.ts (ethers' WebSocketProvider is a socket-less double, so nothing connects).
const builtWs = vi.hoisted((): Array<{ destroyed: boolean }> => []);
vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    class SocketlessWebSocketProvider {
        destroyed = false;
        constructor() {
            builtWs.push(this);
        }
        async destroy(): Promise<void> {
            this.destroyed = true;
        }
    }
    return { ...actual, ethers: { ...actual.ethers, WebSocketProvider: SocketlessWebSocketProvider } };
});

// Mock txManager.ts
vi.mock('../../src/submission/txManager.ts', () => ({
    createMevStrategy: vi.fn(),
}));

import { getWsOwner, getWsProvider, type WsSubscriber } from '../../src/infra/providers/index.ts';
import { createMevStrategy } from '../../src/submission/txManager.ts';

/** A DEX subscriber double that counts its attaches and detaches (the onRestart re-registration). */
function dexSubscriber(name: string, counts: { attach: number; detach: number }): WsSubscriber {
    return {
        name,
        kind: 'dex',
        attach: () => {
            counts.attach += 1;
            return () => {
                counts.detach += 1;
            };
        },
    };
}

describe('chain restart callback operations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('a restart builds no provider: the chain owner keeps its current one, and re-registering a DEX listener replaces it', async () => {
        // was: 'reconnects WS provider when wsProvider is null' (removeWsProvider + getWsProvider).
        const chain = `restart-a-${builtWs.length}`;
        const provider = getWsProvider(chain, 'ws://rpc', 1);
        const owner = getWsOwner(chain, 'ws://rpc', 1);
        expect(owner.current).toBe(provider);
        const counts = { attach: 0, detach: 0 };
        await owner.register(dexSubscriber('dex:uniswap-v2', counts));
        const built = builtWs.length;

        // The restart: the same DEX registers again; the provider is the same object, no new one is built.
        await owner.register(dexSubscriber('dex:uniswap-v2', counts));
        expect(getWsProvider(chain, 'ws://rpc', 1)).toBe(provider);
        expect(builtWs.length).toBe(built);
        expect(counts).toEqual({ attach: 2, detach: 1 });
        expect(owner.subscribers()).toEqual([{ name: 'dex:uniswap-v2', kind: 'dex', state: 'active', attached: true }]);
        await owner.destroy();
    });

    it('runs MEV health check and returns unhealthy warning', async () => {
        const mockStrategy = { healthCheck: vi.fn().mockResolvedValue(false) };
        (createMevStrategy as any).mockReturnValue(mockStrategy);

        const chain = { name: 'eth', mevStrategy: 'flashbots' };
        const strategy = createMevStrategy(chain as any);
        const healthy = await strategy.healthCheck();

        expect(healthy).toBe(false);
        // In the actual callback, this would add 'MEV service unreachable' to warnings
    });

    it('MEV health check returns healthy with no warnings', async () => {
        const mockStrategy = { healthCheck: vi.fn().mockResolvedValue(true) };
        (createMevStrategy as any).mockReturnValue(mockStrategy);

        const strategy = createMevStrategy({} as any);
        const healthy = await strategy.healthCheck();
        expect(healthy).toBe(true);
    });

    it('simulates full onRestart flow: owner keeps the provider + MEV check + DEX listener re-registered once', async () => {
        // This test simulates the orchestrated onRestart callback flow from bot.ts
        // (was: Step 1 rebuilt the WS provider with removeWsProvider + getWsProvider).
        const chain = `restart-b-${builtWs.length}`;
        const provider = getWsProvider(chain, 'ws://rpc', 1);
        const owner = getWsOwner(chain, 'ws://rpc', 1);
        const counts = { attach: 0, detach: 0 };
        await owner.register(dexSubscriber('dex:sushiswap-v2', counts));

        const mockStrategy = { healthCheck: vi.fn().mockResolvedValue(true) };
        (createMevStrategy as any).mockReturnValue(mockStrategy);

        const warnings: string[] = [];

        // Step 1: the owner's provider stays; nothing is rebuilt
        expect(owner.current).toBe(provider);
        expect(provider?.destroyed).toBe(false);

        // Step 2: MEV health check
        const strategy = createMevStrategy({ name: 'eth', mevStrategy: 'flashbots' } as any);
        const mevHealthy = await strategy.healthCheck();
        if (!mevHealthy) {
            warnings.push('MEV service unreachable');
        }

        // Step 3: the DEX listener re-registers once (replaced, not stacked)
        await owner.register(dexSubscriber('dex:sushiswap-v2', counts));
        expect(counts).toEqual({ attach: 2, detach: 1 });
        expect(owner.subscribers()).toHaveLength(1);

        // Step 4: No warnings on success
        expect(warnings).toEqual([]);
        await owner.destroy();
    });

    it('collects warning when MEV health check throws', async () => {
        (createMevStrategy as any).mockReturnValue({
            healthCheck: vi.fn().mockRejectedValue(new Error('Network timeout')),
        });

        const warnings: string[] = [];
        const strategy = createMevStrategy({ name: 'eth' } as any);

        try {
            await strategy.healthCheck();
        } catch (err) {
            warnings.push(`MEV health check failed: ${err instanceof Error ? err.message : String(err)}`);
        }

        expect(warnings).toEqual(['MEV health check failed: Network timeout']);
    });
});
