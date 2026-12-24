import type { ChainContext } from '../chain/index.ts';
import { broadcast } from '../infra/broadcast.ts';
import type { ChainWsOwner, WsLifecycleEvent, WsSubscriber } from '../infra/providers/index.ts';
import { log, alertQuietly } from './detectorLog.ts';
import { DISCONNECT_ALERT_THRESHOLD_MS, RECONNECT_FAILURE_ALERT_THRESHOLD, type ChainAntiRugState, broadcastAntiRugHealth } from './chainState.ts';
import { checkpointFor } from './checkpoints.ts';
import { refreshRugLogSubscription, dropRugSubscription } from './subscription.ts';
import { advanceCheckpointFromLive, backfillSinceLastSeen } from './backfill.ts';
import { clear, once } from '../infra/timers.ts';

/**
 * Register anti-rug with the chain's WebSocket owner once per owner (kind 'antirug'). Its attach
 * on a reconnect subscribes the current positions on the new provider (the previous subscription
 * died with the replaced provider); its detach removes the subscription it installed.
 */
export async function ensureAntiRugWsSubscriber(ctx: ChainContext, owner: ChainWsOwner, state: ChainAntiRugState): Promise<void> {
    if (state.wsOwner === owner) return;
    state.wsOwner = owner;
    const subscriber: WsSubscriber = {
        name: 'antirug',
        kind: 'antirug',
        attach: async (provider, { reconnect }) => {
            if (reconnect) {
                // The previous subscription died with the replaced provider.
                if (state.rugSub) state.rugSub.handle.active = false;
                state.activeDispatcher = null;
                state.activeFilter = null;
                state.subscribedOn = null;
                state.rugSub = null;
                await refreshRugLogSubscription(ctx, provider, state);
            }
            return () => {
                if (state.subscribedOn !== provider) return;
                void dropRugSubscription(ctx.chain.name, provider, state);
            };
        },
        onLifecycle: (event) => {
            onAntiRugLifecycle(ctx, state, event);
        },
    };
    await owner.register(subscriber);
}

/**
 * The operator-visible duties of the deleted handleWsClose loop, driven by the owner's real attempt
 * outcomes (D-VIS-WS-HEALTH tiers, same texts, ops and thresholds):
 *   disconnected   'reconnecting' broadcast and the antirug.ws.disconnected log; once per disconnect
 *                  window, after DISCONNECT_ALERT_THRESHOLD_MS (60 s) still down, the
 *                  "[WS DISCONNECTED >60s]" alert, its log and the 'disconnected' broadcast.
 *   attempt-failed the antirug.ws.reconnect-failed log; once per window, at
 *                  RECONNECT_FAILURE_ALERT_THRESHOLD (3) consecutive failed attempts, the
 *                  "[WS RECONNECT FAILED]" alert and its log.
 *   reconnected    the antirug.ws.reconnected log, the 'connected' broadcast, then
 *                  backfillSinceLastSeen (the owner has already re-subscribed the positions).
 *   heartbeat      the 'connected' re-broadcast on every healthy 30 s tick, so a dashboard that
 *                  connected later still gets the chain's state.
 * Alerts are never awaited (D-33).
 */
export function onAntiRugLifecycle(ctx: ChainContext, state: ChainAntiRugState, event: WsLifecycleEvent): void {
    const chainName = ctx.chain.name;
    switch (event.type) {
        case 'disconnected': {
            // Plan 24-19 Task 4 (D-41): a gap opens; the checkpoint holds until a backfill reads it.
            checkpointFor(chainName).gap = true;
            state.inDisconnectWindow = true;
            state.healthState = 'reconnecting';
            state.reconnectAttempts = 0;
            state.alertedForReconnectFailures = false;
            broadcast('chain_ws_health_change', {
                chain: chainName,
                state: 'reconnecting',
            });
            log.warn(
                {
                    chain: chainName,
                    op: 'antirug.ws.disconnected',
                },
                'Anti-rug WS disconnected — the chain WebSocket owner is reconnecting',
            );
            if (state.disconnectTimer) clear(state.disconnectTimer);
            const disconnectStartTs = Date.now();
            state.disconnectTimer = once('antirug.ws-disconnect-alert', DISCONNECT_ALERT_THRESHOLD_MS, () => {
                state.disconnectTimer = null;
                if (state.healthState === 'connected') return;
                const durationSec = Math.floor((Date.now() - disconnectStartTs) / 1000);
                log.error(
                    {
                        chain: chainName,
                        durationSec,
                        op: 'antirug.ws.disconnected-over-60s',
                    },
                    'WS disconnected >60s',
                );
                alertQuietly(
                    ctx,
                    `*[WS DISCONNECTED >60s]* ${chainName} — anti-rug monitor offline for ${durationSec} seconds; positions on this chain are UNMONITORED`,
                );
                state.healthState = 'disconnected';
                broadcast('chain_ws_health_change', {
                    chain: chainName,
                    state: 'disconnected',
                    disconnectedDurationSec: durationSec,
                });
            });
            return;
        }
        case 'attempt-failed': {
            state.reconnectAttempts = event.attempts;
            log.warn(
                {
                    chain: chainName,
                    attempts: event.attempts,
                    disconnectedMs: event.disconnectedMs,
                    op: 'antirug.ws.reconnect-failed',
                },
                'Anti-rug WS reconnect failed — retrying',
            );
            // Fires AT MOST ONCE per disconnect window so a long outage with
            // many failures does not spam Telegram.
            if (event.attempts >= RECONNECT_FAILURE_ALERT_THRESHOLD && !state.alertedForReconnectFailures) {
                state.alertedForReconnectFailures = true;
                log.error(
                    {
                        chain: chainName,
                        attempts: event.attempts,
                        op: 'antirug.ws.reconnect-failed-3x',
                    },
                    'Anti-rug WS reconnect failed 3 consecutive times',
                );
                alertQuietly(ctx, `*[WS RECONNECT FAILED]* ${chainName} — 3 consecutive reconnect attempts failed; manual intervention may be required`);
            }
            return;
        }
        case 'reconnected': {
            state.inDisconnectWindow = false;
            if (state.disconnectTimer) {
                clear(state.disconnectTimer);
                state.disconnectTimer = null;
            }
            state.reconnectAttempts = 0;
            log.info(
                {
                    chain: chainName,
                    attempts: event.attempts,
                    op: 'antirug.ws.reconnected',
                },
                'Anti-rug WS reconnected — re-subscribed + backfilling',
            );
            state.healthState = 'connected';
            state.lastPongTs = Date.now();
            // D-44: the truthful state ('connected' only with the positions' subscription live).
            void broadcastAntiRugHealth(ctx, state);
            void backfillSinceLastSeen(ctx).catch((err: unknown) => {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.backfill.failed' },
                    'Anti-rug backfill after the reconnect failed',
                );
            });
            return;
        }
        case 'heartbeat': {
            if (event.lastPongAt !== undefined) state.lastPongTs = event.lastPongAt;
            // Re-broadcast the state on every healthy tick so dashboards that connected AFTER the
            // initial startChainAntiRugListener broadcast still receive a chain_ws_health_change
            // within the heartbeat interval. The API server has no state-snapshot replay on new
            // client connect, so without this the indicator would stay empty until the next
            // register / reconnect event. D-44 (AUD-ANTIRUG-008): the state is checked, not assumed:
            // 'connected' only while the positions' rug-log subscription is live (was: 'connected'
            // on every healthy tick, with or without a subscription).
            void broadcastAntiRugHealth(ctx, state);
            // Plan 24-19 Task 4 (D-41): the live stream advances the processed checkpoint (or retries
            // a failed backfill).
            advanceCheckpointFromLive(ctx, state);
            return;
        }
    }
}
