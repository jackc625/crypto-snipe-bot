// test/unit/telegramListener.test.ts
// The Telegram alpha listener (src/detection/telegramListener.ts startTelegramListener): its start and its
// source allowlist under the explicit TELEGRAM_ALLOW_MODE (D-10, Phase 24 plan 24-11, AUD-BUY-006).
//
// Phase 28 plan 28-27 Task 3 (TEST-07, D-07, D-10, AUD-TESTU-021): rewritten in place. Only the Telegram
// client library (allowed) and the logger (allowed, recorded here) are faked; alphaDrop, the chain registry,
// the chain context (createChainContext) and the dashboard chain stop are the real modules. The old file
// faked alphaDrop, cast hand-built chain contexts with `as any`, wrote process.env directly, and its
// allowlist cases read "OR logic" as the rule.
//
// Each mode case starts the real listener under one mode and delivers one message per source (both
// listed, sender only, channel only, neither), each naming its own address. A rejected message is the
// listener's telegram.rejected line, before any chain call. An accepted one goes on to chain routing on
// the real ETH chain context, which is stopped from the dashboard (the real markChainStopped on this file's
// temporary database), so it ends at the listener's own buy.skip.chain-stopped skip: no contract read, no
// RPC request and no buy handler is reached (the routing past that point is the real-path tests', e.g.
// test/realpath/triage/AUD-BUY-006.test.ts and test/realpath/harnessTelegram.test.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ethers } from 'ethers';
import { must } from '../helpers/must.ts';

interface LogEntry {
    level: string;
    obj: Record<string, unknown> | undefined;
    msg: string | undefined;
}

/** The Telegram client fake's state: the handlers the listener registered, and whether connect() fails. */
const tg = vi.hoisted(() => ({
    handlers: [] as Array<(event: unknown) => void>,
    connectError: null as Error | null,
    logs: [] as LogEntry[],
}));

vi.mock('telegram', () => {
    class TelegramClient {
        connect(): Promise<void> {
            return tg.connectError ? Promise.reject(tg.connectError) : Promise.resolve();
        }
        addEventHandler(handler: (event: unknown) => void): void {
            tg.handlers.push(handler);
        }
        disconnect(): Promise<void> {
            return Promise.resolve();
        }
    }
    return { TelegramClient };
});

vi.mock('telegram/sessions/index.js', () => ({
    StringSession: class {
        readonly session: string;
        constructor(session: string) {
            this.session = session;
        }
    },
}));

vi.mock('telegram/events/index.js', () => ({
    NewMessage: class {
        readonly params: unknown;
        constructor(params: unknown = {}) {
            this.params = params;
        }
    },
}));

// The logger, recorded: every level of the root logger and of every child.
vi.mock('../../src/infra/logger.ts', () => {
    const recorder = (level: string) => (a?: unknown, b?: unknown) => {
        if (typeof a === 'string') tg.logs.push({ level, obj: undefined, msg: a });
        else tg.logs.push({ level, obj: a as Record<string, unknown> | undefined, msg: typeof b === 'string' ? b : undefined });
    };
    const make = (): Record<string, unknown> => ({
        trace: recorder('trace'),
        debug: recorder('debug'),
        info: recorder('info'),
        warn: recorder('warn'),
        error: recorder('error'),
        fatal: recorder('fatal'),
        child: () => make(),
    });
    return { logger: make() };
});

import { startTelegramListener } from '../../src/detection/telegramListener.ts';
import type { AlphaDropHandlers } from '../../src/detection/alphaDrop.ts';
import { buildChainRegistry, createChainContext } from '../../src/chain/index.ts';
import { markChainStopped } from '../../src/chain/chainStop.ts';

/** The listener hands each routed drop to these; no case here routes that far, so each refuses if reached. */
const HANDLERS: AlphaDropHandlers = {
    handleNewPairForChain: () => Promise.reject(new Error('handleNewPairForChain reached')),
    handleNewV3PoolForChain: () => Promise.reject(new Error('handleNewV3PoolForChain reached')),
    v3LiquidityGate: () => Promise.reject(new Error('v3LiquidityGate reached')),
};

const LISTED = { sender: '111222333', channel: '-1001112223334' };
const STRANGER = { sender: '987654321', channel: '-1009876543210' };

type Source = 'listed-both' | 'sender-only' | 'channel-only' | 'neither';
const SOURCES: Record<Source, { sender: string; channel: string }> = {
    'listed-both': { sender: LISTED.sender, channel: LISTED.channel },
    'sender-only': { sender: LISTED.sender, channel: STRANGER.channel },
    'channel-only': { sender: STRANGER.sender, channel: LISTED.channel },
    neither: { sender: STRANGER.sender, channel: STRANGER.channel },
};

const realSetImmediate = globalThis.setImmediate;

beforeEach(() => {
    tg.handlers.length = 0;
    tg.connectError = null;
    // The listener's configuration and one ETH chain with no WebSocket URL (the provider is built, never called).
    vi.stubEnv('TELEGRAM_API_ID', '12345');
    vi.stubEnv('TELEGRAM_API_HASH', 'abc');
    vi.stubEnv('TELEGRAM_SESSION', 'session');
    vi.stubEnv('ENABLED_CHAINS', 'eth');
    vi.stubEnv('ETH_RPC_URL', 'https://eth-rpc.example.com');
    vi.stubEnv('ETH_WS_URL', '');
    vi.stubEnv('FLASHBOTS_AUTH_KEY', 'test-flashbots-key');
    vi.stubEnv('PRIVATE_KEY', '0x' + '1'.repeat(64));
});

afterEach(() => {
    vi.unstubAllEnvs();
});

/** The real ETH chain context, its chain stopped from the dashboard. */
function stoppedEthContext(): ReturnType<typeof createChainContext> {
    const ctx = createChainContext(must(buildChainRegistry().get('eth'), 'the eth chain config'));
    markChainStopped('eth');
    return ctx;
}

/** Deliver one message to the listener's handler and let its routing run out. */
async function deliver(text: string, sender: string, channel: string): Promise<void> {
    const handler = must(tg.handlers[0], 'the registered handler');
    handler({ message: { senderId: { toString: () => sender }, message: text }, chatId: { toString: () => channel } });
    await new Promise<void>((resolve) => realSetImmediate(resolve));
}

/** One listener under `mode` and the given lists; per source, whether its message was accepted or rejected. */
async function decisions(mode: string, senders: string, channels: string): Promise<Record<Source, 'accepted' | 'rejected'>> {
    vi.stubEnv('TELEGRAM_ALLOW_MODE', mode);
    vi.stubEnv('TELEGRAM_ALLOWED_SENDERS', senders);
    vi.stubEnv('TELEGRAM_ALLOWED_CHANNELS', channels);
    tg.handlers.length = 0;
    const handle = await startTelegramListener([stoppedEthContext()], { alphaDropHandlers: HANDLERS });
    expect(handle.connected).toBe(true);
    const out: Partial<Record<Source, 'accepted' | 'rejected'>> = {};
    for (const source of Object.keys(SOURCES) as Source[]) {
        const address = ethers.id(`telegram.${mode}.${senders}.${channels}.${source}`).slice(0, 42);
        const from = tg.logs.length;
        await deliver(`gem ${address}`, SOURCES[source].sender, SOURCES[source].channel);
        const since = tg.logs.slice(from);
        const accepted = since.some((l) => l.obj?.op === 'buy.skip.chain-stopped' && l.obj.token === address && l.obj.source === 'telegram');
        const rejected = since.some(
            (l) =>
                l.obj?.op === 'telegram.rejected' &&
                l.obj.mode === mode.trim().toLowerCase() &&
                l.obj.senderId === SOURCES[source].sender &&
                l.obj.chatId === SOURCES[source].channel,
        );
        expect(accepted !== rejected, `${mode} ${source}: exactly one of accepted or rejected`).toBe(true);
        out[source] = accepted ? 'accepted' : 'rejected';
    }
    return {
        'listed-both': must(out['listed-both'], 'listed-both'),
        'sender-only': must(out['sender-only'], 'sender-only'),
        'channel-only': must(out['channel-only'], 'channel-only'),
        neither: must(out.neither, 'neither'),
    };
}

describe('startTelegramListener', () => {
    it('returns null client when TELEGRAM_API_ID is missing', async () => {
        vi.stubEnv('TELEGRAM_API_ID', '');
        vi.stubEnv('TELEGRAM_API_HASH', '');
        vi.stubEnv('TELEGRAM_SESSION', '');
        const from = tg.logs.length;

        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result).toEqual({ client: null, connected: false });
        expect(tg.handlers).toEqual([]);
        expect(tg.logs.slice(from).map((l) => l.msg)).toContain('Telegram env vars missing, running in factory-event-only mode');
    });

    it('returns null client when connect() throws', async () => {
        tg.connectError = new Error('Connection refused');
        const from = tg.logs.length;

        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result).toEqual({ client: null, connected: false });
        expect(tg.handlers).toEqual([]);
        expect(
            tg.logs
                .slice(from)
                .filter((l) => l.msg === 'Failed to connect Telegram listener')
                .map((l) => l.obj?.err),
        ).toEqual([tg.connectError]);
    });

    it('connects successfully with valid env vars and registers one message handler', async () => {
        const result = await startTelegramListener([], { alphaDropHandlers: HANDLERS });

        expect(result.connected).toBe(true);
        expect(result.client).not.toBeNull();
        expect(tg.handlers).toHaveLength(1);
    });

    describe('the source allowlist under TELEGRAM_ALLOW_MODE (D-10, AUD-TESTU-021)', () => {
        it('mode sender: only a listed sender is accepted, whatever the channel; a listed channel alone is rejected', async () => {
            expect(await decisions('sender', LISTED.sender, LISTED.channel)).toEqual({
                'listed-both': 'accepted',
                'sender-only': 'accepted',
                'channel-only': 'rejected',
                neither: 'rejected',
            });
        });

        it('mode channel: only a listed channel is accepted, whatever the sender; a listed sender alone is rejected', async () => {
            expect(await decisions('channel', LISTED.sender, LISTED.channel)).toEqual({
                'listed-both': 'accepted',
                'sender-only': 'rejected',
                'channel-only': 'accepted',
                neither: 'rejected',
            });
        });

        it('mode both: only a listed sender in a listed channel is accepted', async () => {
            expect(await decisions('both', LISTED.sender, LISTED.channel)).toEqual({
                'listed-both': 'accepted',
                'sender-only': 'rejected',
                'channel-only': 'rejected',
                neither: 'rejected',
            });
        });

        it('mode either: a listed sender or a listed channel is accepted; a source on neither list is rejected before any chain call', async () => {
            expect(await decisions('either', LISTED.sender, LISTED.channel)).toEqual({
                'listed-both': 'accepted',
                'sender-only': 'accepted',
                'channel-only': 'accepted',
                neither: 'rejected',
            });
        });

        it('a list the mode uses that is empty allows no one, in every mode; under either, the other list still decides', async () => {
            const none = { 'listed-both': 'rejected', 'sender-only': 'rejected', 'channel-only': 'rejected', neither: 'rejected' };
            expect(await decisions('sender', '', LISTED.channel)).toEqual(none);
            expect(await decisions('channel', LISTED.sender, '')).toEqual(none);
            expect(await decisions('both', LISTED.sender, '')).toEqual(none);
            expect(await decisions('either', '', '')).toEqual(none);
            expect(await decisions('either', '', LISTED.channel)).toEqual({
                'listed-both': 'accepted',
                'sender-only': 'rejected',
                'channel-only': 'accepted',
                neither: 'rejected',
            });
        });
    });
});
