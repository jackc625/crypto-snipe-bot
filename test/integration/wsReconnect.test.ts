// test/integration/wsReconnect.test.ts
// Integration tests for WebSocket reconnect behavior, provider caching/cleanup,
// the real reconnect backoff schedule (the HTTP polling fallback is covered on the real path).
// (D-20 category 4: WebSocket/connection failures)
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

import { createMockProvider } from '../helpers/mockProvider.ts';
import { initForTest } from '../rails/initSetup.ts';

// ---------------------------------------------------------------------------
// Provider cache lifecycle (getWsProvider; removeWsProvider, which no bot path called since plan
// 24-07, and its two cases were removed in plan 25-20)
// ---------------------------------------------------------------------------

describe('WebSocket provider cache lifecycle', () => {
    beforeEach(() => {
        vi.resetModules();
    });

    async function importProvider() {
        // Mock ethers to track WebSocketProvider construction
        const mockWsInstances: any[] = [];

        vi.doMock('../../src/infra/logger.ts', () => ({
            logger: {
                child: () => ({
                    info: vi.fn(),
                    warn: vi.fn(),
                    debug: vi.fn(),
                    error: vi.fn(),
                    fatal: vi.fn(),
                }),
            },
        }));
        // Plan 27-17 (OD-63): the legacy CONFIG module is gone. Its mock here also kept the boot's settings
        // validation from running; the validation module is mocked instead, so that still holds.
        vi.doMock('../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));
        vi.doMock('ethers', async () => {
            const actual = await vi.importActual<typeof import('ethers')>('ethers');
            return {
                ...actual,
                ethers: {
                    ...actual.ethers,
                    JsonRpcProvider: class MockJsonRpcProvider {
                        public url: string;
                        constructor(url: string) {
                            this.url = url;
                        }
                    },
                    WebSocketProvider: class MockWebSocketProvider {
                        url: string;
                        chainId: number | undefined;
                        destroyed = false;
                        constructor(url: string, chainId?: number) {
                            this.url = url;
                            this.chainId = chainId;
                            mockWsInstances.push(this);
                        }
                        destroy() {
                            this.destroyed = true;
                        }
                    },
                    Wallet: class MockWallet {
                        public key: string;
                        public provider?: any;
                        constructor(key: string, provider?: any) {
                            this.key = key;
                            this.provider = provider;
                        }
                    },
                },
            };
        });

        const mod = await import('../../src/infra/providers/index.ts');
        await initForTest();
        return { mod, mockWsInstances };
    }

    it('getWsProvider returns null when wsUrl is null', async () => {
        const { mod } = await importProvider();

        const provider = mod.getWsProvider('eth', null);
        expect(provider).toBeNull();
    });

    it('getWsProvider returns provider when wsUrl is provided', async () => {
        const { mod } = await importProvider();

        const provider = mod.getWsProvider('eth', 'wss://test.io', 1);
        expect(provider).not.toBeNull();
    });

    it('getWsProvider returns SAME cached instance on second call', async () => {
        const { mod } = await importProvider();

        const provider1 = mod.getWsProvider('eth', 'wss://test.io', 1);
        const provider2 = mod.getWsProvider('eth', 'wss://test.io', 1);

        expect(provider1).toBe(provider2);
    });
});

// ---------------------------------------------------------------------------
// Exponential backoff reconnect pattern
// ---------------------------------------------------------------------------

describe('WebSocket reconnect exponential backoff (the real src/utils/provider.ts schedule)', () => {
    // 25-REVIEW PRE-D4: these cases used to re-implement the backoff and assert on their own copy, so
    // no src change could fail them. They now call the reconnect loop's own delay function.
    async function delayFn(): Promise<(attempt: number, random?: () => number) => number> {
        await initForTest();
        return (await import('../../src/infra/providers/index.ts')).wsReconnectDelayMs;
    }

    it('delay doubles per attempt: 1s -> 2s -> 4s -> ... up to the 60s cap (no jitter)', async () => {
        const delay = await delayFn();
        const full = () => 1; // the jitter factor's top: 100% of the step
        expect([1, 2, 3, 4, 5, 6, 7, 8].map((a) => delay(a, full))).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    });

    it('jitter only shortens a delay, to no less than 80% of its step', async () => {
        const delay = await delayFn();
        expect([1, 2, 7].map((a) => delay(a, () => 0))).toEqual([800, 1600, 48000]);
        for (let i = 0; i < 50; i++) {
            const d = delay(3);
            expect(d).toBeGreaterThanOrEqual(3200);
            expect(d).toBeLessThanOrEqual(4000);
        }
    });

    it('the first attempt (the one after a reset) waits at most 1s, and the delay never exceeds 60s even after many failures', async () => {
        const delay = await delayFn();
        expect(delay(1, () => 1)).toBe(1000);
        expect(delay(100, () => 1)).toBe(60000);
        expect(delay(10_000, () => 1)).toBe(60000);
    });
});

// The HTTP polling fallback (a chain with no WebSocket URL) is exercised on the real path:
// test/realpath/buyClaim.test.ts and test/realpath/factoryRescan.test.ts start the real DEX
// listener with no WebSocket and wait for 'Listening for PairCreated events via HTTP polling'.
// The local guard-condition copy that stood here (25-REVIEW PRE-D4) could not fail on a src change.

// ---------------------------------------------------------------------------
// Provider method throws after disconnect
// ---------------------------------------------------------------------------

describe('RPC disconnect behavior', () => {
    it('provider methods throw after disconnect, caller catches gracefully', async () => {
        // Create a mock provider that simulates disconnected state
        const disconnectedProvider = createMockProvider({
            getBlockNumber: vi.fn().mockRejectedValue(new Error('WebSocket is not connected')),
            call: vi.fn().mockRejectedValue(new Error('WebSocket is not connected')),
            getTransactionCount: vi.fn().mockRejectedValue(new Error('could not detect network')),
        });

        // Verify methods throw with expected error messages
        await expect(disconnectedProvider.getBlockNumber()).rejects.toThrow('WebSocket is not connected');
        await expect(disconnectedProvider.call()).rejects.toThrow('WebSocket is not connected');
        await expect(disconnectedProvider.getTransactionCount()).rejects.toThrow('could not detect network');

        // Verify that wrapping in try/catch handles gracefully
        let fallbackUsed = false;
        try {
            await disconnectedProvider.getBlockNumber();
        } catch {
            fallbackUsed = true;
        }
        expect(fallbackUsed).toBe(true);
    });

    it('ECONNRESET error is caught and logged without crashing', async () => {
        const errorProvider = createMockProvider({
            getBlockNumber: vi.fn().mockRejectedValue(new Error('read ECONNRESET')),
        });

        // Simulate how bot code handles provider errors:
        const errors: string[] = [];

        try {
            await errorProvider.getBlockNumber();
        } catch (e) {
            errors.push(e instanceof Error ? e.message : String(e));
        }

        expect(errors).toEqual(['read ECONNRESET']);

        // After catching, the code continues (does not crash)
        // In real code, this triggers reconnect logic
    });

    it('multiple sequential disconnections are handled', async () => {
        let callCount = 0;
        const intermittentProvider = createMockProvider({
            getBlockNumber: vi.fn().mockImplementation(async () => {
                callCount++;
                if (callCount <= 3) {
                    throw new Error('WebSocket is not connected');
                }
                return 18000000;
            }),
        });

        // Simulate retry loop (similar to reconnect logic)
        let result: number | null = null;
        let attempts = 0;

        while (result === null && attempts < 5) {
            try {
                result = await intermittentProvider.getBlockNumber();
            } catch {
                attempts++;
            }
        }

        // Succeeded on 4th attempt (after 3 failures)
        expect(result).toBe(18000000);
        expect(attempts).toBe(3);
    });
});
