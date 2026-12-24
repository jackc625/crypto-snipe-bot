import type { WebSocketProvider } from 'ethers';
import { readNow } from '../guardReads.ts';
import type WsWebSocket from 'ws';
import { clear, every } from '../timers.ts';
import { retryOwed } from './wsBackfill.ts';
import { errText, WS_READY_STATE_OPEN, wsLog, type HeartbeatSocket, type WsOwnerState } from './wsCommon.ts';
import { emitLifecycle } from './wsSubscribers.ts';

/** The heartbeat interval (moved from the anti-rug detector's setupHeartbeat): ping, and terminate on a missed pong. */
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
/**
 * The block-stream health check runs every max(3 x the chain's block time, this) ms. The floor keeps
 * a fast chain (Arbitrum 250 ms) from probing several times a second.
 */
const WS_HEALTH_MIN_STALE_MS = 30_000;

/**
 * The owner's own block stream: one eth_subscribe newHeads on the socket, registered with the
 * provider's subscription dispatch directly rather than as an ethers 'block' listener, so (a) its
 * request has a rejection handler (an ethers listener's eth_subscribe still queued when the provider
 * is destroyed rejects with no handler, an unhandledRejection) and (b) the dashboard Stop route's
 * removeAllListeners() does not remove the owner's health signal. It lives as long as the socket;
 * a new connection subscribes again.
 */
function subscribeHeads(provider: WebSocketProvider, onBlock: (n: unknown) => void, network: string): void {
    const socketProvider = provider as unknown as {
        send(method: string, params: unknown[]): Promise<unknown>;
        _register(id: unknown, subscriber: { _handleMessage(message: unknown): void }): void;
        destroyed: boolean;
    };
    if (typeof socketProvider.send !== 'function' || typeof socketProvider._register !== 'function') return;
    void Promise.resolve()
        .then(() => socketProvider.send('eth_subscribe', ['newHeads']))
        .then((id) => {
            if (socketProvider.destroyed) return;
            socketProvider._register(id, {
                _handleMessage: (message: unknown) => {
                    const number = (message as { number?: unknown } | null)?.number;
                    if (typeof number === 'string') onBlock(parseInt(number, 16));
                    else if (typeof number === 'number') onBlock(number);
                },
            });
        })
        .catch((err: unknown) => {
            if (socketProvider.destroyed) return;
            wsLog.warn({ chain: network, err: errText(err), op: 'ws.health.subscribe-failed' }, 'Subscribing to new blocks failed');
        });
}

/** The block stream (last live block), the 30 s heartbeat and the stale-stream check of generation `gen`. */
export function startHealth(s: WsOwnerState, provider: WebSocketProvider, ws: WsWebSocket, gen: number): void {
    stopHealth(s);
    s.lastBlockAt = Date.now();
    const onBlock = (n: unknown): void => {
        if (gen !== s.generation) return;
        const block = Number(n);
        if (!Number.isSafeInteger(block)) return;
        if (s.lastLiveBlock === null || block > s.lastLiveBlock) s.lastLiveBlock = block;
        s.lastLiveGeneration = gen;
        s.lastBlockAt = Date.now();
    };
    subscribeHeads(provider, onBlock, s.network);

    const raw = ws as unknown as HeartbeatSocket;
    let alive = true;
    let lastPongAt = Date.now();
    raw.on('pong', () => {
        alive = true;
        lastPongAt = Date.now();
    });
    // A throw out of a timer callback is an uncaughtException (AUD-ANTIRUG-026, D-62): the tick
    // pings only an OPEN socket (ws's ping() throws while CONNECTING) and catches its own body.
    s.heartbeat = every('ws.heartbeat', WS_HEARTBEAT_INTERVAL_MS, () => {
        try {
            if (gen !== s.generation) return;
            if (!alive) {
                wsLog.warn({ chain: s.network, generation: gen, op: 'ws.heartbeat.dead' }, 'WebSocket heartbeat missed a pong; terminating the socket');
                raw.terminate();
                return;
            }
            emitLifecycle(s, { type: 'heartbeat', attempts: 0, disconnectedMs: 0, lastPongAt });
            // Plan 24-24 Task 5 (AUD-TX-035, IN-17): read owed backfill windows again (over HTTP).
            void retryOwed(s, gen);
            if (raw.readyState !== WS_READY_STATE_OPEN) {
                wsLog.debug(
                    { chain: s.network, readyState: raw.readyState, op: 'ws.heartbeat.not-open' },
                    'WebSocket heartbeat skipped: the socket is not open',
                );
                return;
            }
            alive = false;
            raw.ping();
        } catch (err) {
            wsLog.error(
                { chain: s.network, err: errText(err), op: 'ws.heartbeat.tick-failed' },
                'WebSocket heartbeat tick failed (caught; the timer keeps running)',
            );
        }
    });

    if (s.readHead && s.blockTimeMs !== null) {
        const staleMs = Math.max(3 * s.blockTimeMs, WS_HEALTH_MIN_STALE_MS);
        // Card OD-80 (D-26, D-18; AC-33 to AC-35): one check at a time per socket generation. A check that
        // comes while this loop's previous check still runs is dropped (not queued, not caught up) and
        // logged at debug; the flag is cleared in finally. #checkStale catches its own failures. NAC-9: its
        // one await, the head read, goes through the chain's HTTP provider (src/chain/context.ts), whose every
        // request is bounded by RPC_TIMEOUT_MS (buildHttpProvider, boundedGetUrl).
        let checking = false;
        s.health = every('ws.stale-check', staleMs, async () => {
            if (checking) {
                wsLog.debug(
                    { chain: s.network, generation: gen, op: 'ws.health.skipped-in-flight' },
                    'WebSocket health check skipped: the previous check is still running',
                );
                return;
            }
            checking = true;
            try {
                await checkStale(s, raw, gen, staleMs);
            } finally {
                checking = false;
            }
        });
    }
}

export function stopHealth(s: WsOwnerState): void {
    if (s.heartbeat) {
        clear(s.heartbeat);
        s.heartbeat = null;
    }
    if (s.health) {
        clear(s.health);
        s.health = null;
    }
}

/**
 * No block for `staleMs`: read the head over HTTP, and only when the chain advanced past the
 * last live block (the stream went silent, the chain did not) terminate the socket, which starts
 * the reconnect. A quiet chain is never treated as stale.
 */
async function checkStale(s: WsOwnerState, ws: HeartbeatSocket, gen: number, staleMs: number): Promise<void> {
    try {
        if (gen !== s.generation || !s.up || s.reconnecting || s.destroyed) return;
        const silentMs = Date.now() - s.lastBlockAt;
        if (silentMs < staleMs) return;
        if (!s.readHead) throw new Error('the WebSocket owner has no head read');
        const head = await s.readHead();
        if (readNow(() => gen !== s.generation || !s.up)) return;
        // The newest block known covered: delivered live, read by a reconnect backfill, or (before any)
        // the head an earlier check read. Plan 24-24 Task 3 (WR-19): an HTTP head never enters lastLiveBlock.
        const known = [s.lastLiveBlock, s.backfilledThrough, s.staleBase].filter((b): b is number => b !== null);
        const ref = known.length > 0 ? Math.max(...known) : null;
        if (ref === null || head <= ref) {
            if (ref === null) s.staleBase = head;
            s.lastBlockAt = Date.now();
            return;
        }
        wsLog.warn(
            { chain: s.network, lastLiveBlock: s.lastLiveBlock, head, silentMs, op: 'ws.health.stale' },
            'No block arrived over the WebSocket while the chain advanced; forcing a reconnect',
        );
        ws.terminate();
    } catch (err) {
        wsLog.warn({ chain: s.network, err: errText(err), op: 'ws.health.check-failed' }, 'The WebSocket health check failed (it runs again next interval)');
    }
}
