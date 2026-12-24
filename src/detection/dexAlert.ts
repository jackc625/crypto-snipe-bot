import { sendCtxAlert } from '../infra/notifier.ts';
import type { DexConfig, ChainContext } from '../chain/index.ts';

// ---------------------------------------------------------------------------
// WebSocket DEX listeners: subscribers of the chain's WebSocket owner (D-11, D-38)
// ---------------------------------------------------------------------------
//
// Phase 24 plan 24-07 (AUD-BUY-008, AUD-ANTIRUG-001, OD-11, OD-6, D-38): each DEX listener registers
// with the chain's WebSocket owner (src/utils/provider.ts ChainWsOwner) as a kind 'dex' subscriber
// named after its DEX; the owner alone reconnects and re-attaches it after every reconnect. Before,
// every startDexListener call added its own close handler and reconnect loop on the socket (each
// building a provider, writing ctx.wsProvider, never destroying what it replaced), and the dashboard
// Start stacked one more per DEX. Registering the same DEX again (the dashboard Start's onRestart)
// replaces the subscriber in place, so one socket close reconnects each DEX once. After a reconnect
// the listener replays the factory events of the blocks it missed (from the last live block), read
// with the shared chunked eth_getLogs helper (D-41, C11).

/** The owner subscriber name of a DEX listener. */
export function dexWsSubscriberName(dex: DexConfig): string {
    return `dex:${dex.name}`;
}

/** Send a Telegram alert without awaiting it (D-33: an alert never delays the reconnect). */
export function dexAlertQuietly(ctx: ChainContext, message: string): void {
    void Promise.resolve()
        .then(() => sendCtxAlert(ctx, message))
        .catch((err: unknown) => {
            ctx.log.error({ err, op: 'dex.ws.alert-failed' }, 'DEX WebSocket alert could not be sent');
        });
}
