import type { WebSocketProvider } from 'ethers';
import { errText, wsLog } from './wsCommon.ts';

/** The heartbeat interval (moved from the anti-rug detector's setupHeartbeat): ping, and terminate on a missed pong. */
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
/**
 * The block-stream health check runs every max(3 x the chain's block time, this) ms. The floor keeps
 * a fast chain (Arbitrum 250 ms) from probing several times a second.
 */
export const WS_HEALTH_MIN_STALE_MS = 30_000;

/**
 * The owner's own block stream: one eth_subscribe newHeads on the socket, registered with the
 * provider's subscription dispatch directly rather than as an ethers 'block' listener, so (a) its
 * request has a rejection handler (an ethers listener's eth_subscribe still queued when the provider
 * is destroyed rejects with no handler, an unhandledRejection) and (b) the dashboard Stop route's
 * removeAllListeners() does not remove the owner's health signal. It lives as long as the socket;
 * a new connection subscribes again.
 */
export function subscribeHeads(provider: WebSocketProvider, onBlock: (n: unknown) => void, network: string): void {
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
