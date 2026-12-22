import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Shared mock references -- reassignable per test
let connectMock = vi.fn().mockResolvedValue(undefined);
let addEventHandlerMock = vi.fn();
let disconnectMock = vi.fn().mockResolvedValue(undefined);

// Top-level vi.mock (hoisted) -- TelegramClient is a class
vi.mock('telegram', () => {
    class MockTelegramClient {
        connect(...args: any[]) {
            return connectMock(...args);
        }
        addEventHandler(...args: any[]) {
            return addEventHandlerMock(...args);
        }
        disconnect(...args: any[]) {
            return disconnectMock(...args);
        }
    }
    return { TelegramClient: MockTelegramClient };
});

vi.mock('telegram/sessions/index.js', () => ({
    StringSession: vi.fn().mockImplementation((s: string) => s),
}));

vi.mock('telegram/events/index.js', () => ({
    NewMessage: vi.fn().mockImplementation(() => ({})),
}));

// Mock alphaDrop
vi.mock('../../src/detection/alphaDrop.ts', () => ({
    handleAlphaDropForChain: vi.fn().mockResolvedValue(undefined),
}));

// Mock logger
vi.mock('../../src/infra/logger.ts', () => ({
    // info/warn/error/debug at the top too (plan 24-28 Task 4): src/chainStop.ts reads the saved stops from the real test
    // database, whose migration logs through logger itself.
    logger: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
        child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
    },
}));

// Import after mocks are set up (no resetModules needed since env vars are read at call time)
import { startTelegramListener } from '../../src/detection/telegramListener.ts';
import { handleAlphaDropForChain, type AlphaDropHandlers } from '../../src/detection/alphaDrop.ts';

/** Plan 28-13: captured before any test fakes the timers. */
const realSetImmediate = globalThis.setImmediate;

// Plan 25-18 (CLEAN-03): the bot's alpha-drop handlers are a required listener option. alphaDrop is
// mocked here, so these fakes are never called; the routing test checks the listener hands this
// very object to handleAlphaDropForChain.
const HANDLERS: AlphaDropHandlers = {
    handleNewPairForChain: vi.fn(),
    handleNewV3PoolForChain: vi.fn(),
    v3LiquidityGate: vi.fn(),
};

describe('startTelegramListener', () => {
    const originalEnv = process.env;

    // Counter to ensure each test gets a unique time far apart (beyond COOLDOWN_MS of 5000ms)
    let testIndex = 0;

    beforeEach(() => {
        vi.clearAllMocks();
        process.env = { ...originalEnv };

        // Re-create mock functions (clearAllMocks removes implementations from mock fns)
        connectMock = vi.fn().mockResolvedValue(undefined);
        addEventHandlerMock = vi.fn();
        disconnectMock = vi.fn().mockResolvedValue(undefined);

        // Restore handleAlphaDropForChain mock (clearAllMocks wipes its resolved value)
        (handleAlphaDropForChain as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

        // Each test gets a time window 30s apart to avoid the 5s cooldown
        testIndex++;
        const baseTime = 1700000000000 + testIndex * 30000;
        vi.useFakeTimers({ now: baseTime });
    });

    afterEach(() => {
        vi.useRealTimers();
        process.env = originalEnv;
    });

    it('returns null client when TELEGRAM_API_ID is missing', async () => {
        delete process.env.TELEGRAM_API_ID;
        delete process.env.TELEGRAM_API_HASH;
        delete process.env.TELEGRAM_SESSION;

        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result.client).toBeNull();
        expect(result.connected).toBe(false);
    });

    it('returns null client when connect() throws', async () => {
        process.env.TELEGRAM_API_ID = '12345';
        process.env.TELEGRAM_API_HASH = 'abc';
        process.env.TELEGRAM_SESSION = 'session';

        connectMock = vi.fn().mockRejectedValue(new Error('Connection refused'));

        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result.client).toBeNull();
        expect(result.connected).toBe(false);
    });

    it('connects successfully with valid env vars', async () => {
        process.env.TELEGRAM_API_ID = '12345';
        process.env.TELEGRAM_API_HASH = 'abc';
        process.env.TELEGRAM_SESSION = 'session';

        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result.connected).toBe(true);
        expect(result.client).not.toBeNull();
    });

    // Plan 28-13: since 28-09 the client's listener returns nothing (the async handler runs behind it, its
    // rejection logged), as gramjs's update loop never awaited it; deliver the message, then let the
    // handler's promise chain run out before asserting (the real setImmediate: this file fakes the timers).
    const dispatch = async (handler: (event: unknown) => void, event: unknown): Promise<void> => {
        handler(event);
        await new Promise<void>((resolve) => realSetImmediate(resolve));
    };

    // FIX-09 whitelist tests: test through the actual event handler callback
    // captured from client.addEventHandler mock
    describe('whitelist enforcement via event handler', () => {
        it('rejects message when sender is not whitelisted and channel is not whitelisted', async () => {
            process.env.TELEGRAM_API_ID = '12345';
            process.env.TELEGRAM_API_HASH = 'abc';
            process.env.TELEGRAM_SESSION = 'session';
            process.env.TELEGRAM_ALLOWED_SENDERS = '111,222';
            process.env.TELEGRAM_ALLOWED_CHANNELS = '333';

            await startTelegramListener([], { alphaDropHandlers: HANDLERS });

            // Capture the event handler callback
            expect(addEventHandlerMock).toHaveBeenCalledOnce();
            const eventHandler = addEventHandlerMock.mock.calls[0][0];

            // Simulate a message from non-whitelisted sender/channel
            await dispatch(eventHandler, {
                message: {
                    senderId: { toString: () => '999' },
                    message: '0xaaaa567890abcdef1234567890abcdef12345678',
                },
                chatId: { toString: () => '888' },
            });

            // handleAlphaDropForChain should NOT have been called
            expect(handleAlphaDropForChain).not.toHaveBeenCalled();
        });

        it('allows message when sender is whitelisted (OR logic)', async () => {
            process.env.TELEGRAM_API_ID = '12345';
            process.env.TELEGRAM_API_HASH = 'abc';
            process.env.TELEGRAM_SESSION = 'session';
            process.env.TELEGRAM_ALLOWED_SENDERS = '111';
            process.env.TELEGRAM_ALLOWED_CHANNELS = '333';

            const mockCtx = {
                chain: { name: 'eth' },
                httpProvider: { getCode: vi.fn().mockResolvedValue('0x1234') },
                log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            };

            await startTelegramListener([mockCtx as any], { alphaDropHandlers: HANDLERS });

            expect(addEventHandlerMock).toHaveBeenCalledOnce();
            const eventHandler = addEventHandlerMock.mock.calls[0][0];

            // Sender 111 IS in whitelist, channel 888 is NOT -- OR logic allows it
            await dispatch(eventHandler, {
                message: {
                    senderId: { toString: () => '111' },
                    message: '0xbbbb567890abcdef1234567890abcdef12345678',
                },
                chatId: { toString: () => '888' },
            });

            // Should proceed to routing (getCode called)
            expect(mockCtx.httpProvider.getCode).toHaveBeenCalled();
        });

        it('allows message when channel is whitelisted (OR logic)', async () => {
            process.env.TELEGRAM_API_ID = '12345';
            process.env.TELEGRAM_API_HASH = 'abc';
            process.env.TELEGRAM_SESSION = 'session';
            process.env.TELEGRAM_ALLOWED_SENDERS = '111';
            process.env.TELEGRAM_ALLOWED_CHANNELS = '333';

            const mockCtx = {
                chain: { name: 'eth' },
                httpProvider: { getCode: vi.fn().mockResolvedValue('0x1234') },
                log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            };

            await startTelegramListener([mockCtx as any], { alphaDropHandlers: HANDLERS });

            expect(addEventHandlerMock).toHaveBeenCalledOnce();
            const eventHandler = addEventHandlerMock.mock.calls[0][0];

            // Sender 999 is NOT in whitelist, channel 333 IS -- OR logic allows it
            await dispatch(eventHandler, {
                message: {
                    senderId: { toString: () => '999' },
                    message: '0xcccc567890abcdef1234567890abcdef12345678',
                },
                chatId: { toString: () => '333' },
            });

            // Should proceed to routing (getCode called)
            expect(mockCtx.httpProvider.getCode).toHaveBeenCalled();
        });

        // Plan 24-11 Task 1 (AUD-BUY-006, OD-16, D-10): old "allows all when both lists are empty" ->
        // an empty list the mode uses allows no one; the routing tests list their sender.
        it('denies every source when both whitelist env vars are empty (mode either)', async () => {
            process.env.TELEGRAM_API_ID = '12345';
            process.env.TELEGRAM_API_HASH = 'abc';
            process.env.TELEGRAM_SESSION = 'session';
            process.env.TELEGRAM_ALLOW_MODE = 'either';
            process.env.TELEGRAM_ALLOWED_SENDERS = '';
            process.env.TELEGRAM_ALLOWED_CHANNELS = '';

            const mockCtx = {
                chain: { name: 'eth' },
                httpProvider: { getCode: vi.fn().mockResolvedValue('0x1234') },
                log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            };

            await startTelegramListener([mockCtx as any], { alphaDropHandlers: HANDLERS });

            expect(addEventHandlerMock).toHaveBeenCalledOnce();
            const eventHandler = addEventHandlerMock.mock.calls[0][0];

            // No sender or channel is allowed when both lists are empty
            await dispatch(eventHandler, {
                message: {
                    senderId: { toString: () => '999' },
                    message: '0xdddd567890abcdef1234567890abcdef12345678',
                },
                chatId: { toString: () => '888' },
            });

            // Rejected before any chain call
            expect(mockCtx.httpProvider.getCode).not.toHaveBeenCalled();
            expect(handleAlphaDropForChain).not.toHaveBeenCalled();
        });
    });

    // Multi-chain routing tests
    describe('multi-chain routing', () => {
        it('calls getCode on each context httpProvider and routes only to matching chains', async () => {
            process.env.TELEGRAM_API_ID = '12345';
            process.env.TELEGRAM_API_HASH = 'abc';
            process.env.TELEGRAM_SESSION = 'session';
            process.env.TELEGRAM_ALLOW_MODE = 'sender';
            process.env.TELEGRAM_ALLOWED_SENDERS = '111';
            process.env.TELEGRAM_ALLOWED_CHANNELS = '';

            const ethCtx = {
                chain: { name: 'eth' },
                httpProvider: { getCode: vi.fn().mockResolvedValue('0x1234') },
                log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            };
            const bscCtx = {
                chain: { name: 'bsc' },
                httpProvider: { getCode: vi.fn().mockResolvedValue('0x') },
                log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
            };

            await startTelegramListener([ethCtx as any, bscCtx as any], { alphaDropHandlers: HANDLERS });

            expect(addEventHandlerMock).toHaveBeenCalledOnce();
            const eventHandler = addEventHandlerMock.mock.calls[0][0];

            await dispatch(eventHandler, {
                message: {
                    senderId: { toString: () => '111' },
                    message: 'Check this token 0xeeee567890abcdef1234567890abcdef12345678',
                },
                chatId: { toString: () => '888' },
            });

            // Both chains should have getCode called
            expect(ethCtx.httpProvider.getCode).toHaveBeenCalled();
            expect(bscCtx.httpProvider.getCode).toHaveBeenCalled();

            // Only ETH context should trigger handleAlphaDropForChain (BSC returned '0x')
            expect(handleAlphaDropForChain).toHaveBeenCalledOnce();
            expect(handleAlphaDropForChain).toHaveBeenCalledWith(ethCtx, expect.stringContaining('0xeeee567890abcdef1234567890abcdef12345678'), HANDLERS);
            expect(vi.mocked(handleAlphaDropForChain).mock.calls[0][2]).toBe(HANDLERS);
        });
    });
});
