import { WebSocketProvider } from 'ethers';
import type { Log } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { broadcast } from '../infra/broadcast.ts';
import type { ChainWsOwner } from '../infra/providers/index.ts';
import type { AntiRugHealthState } from './health.ts';
import { getRegisteredPositions } from './registry.ts';

// ---------------------------------------------------------------------------
// Plan 19-04c — WS lifecycle constants
// ---------------------------------------------------------------------------

// The heartbeat (30 s ping/pong/terminate, pinging only an OPEN socket: AUD-ANTIRUG-026, D-62) and
// the reconnect backoff (1 s doubling to 60 s) moved to the chain's WebSocket owner in Phase 24 plan
// 24-07 (src/utils/provider.ts ChainWsOwner, D-38); anti-rug hears their outcomes as lifecycle events.

/**
 * Threshold for the "[WS DISCONNECTED >60s]" alert tier per D-VIS-WS-HEALTH
 * (Warning 9 from plan-checker iteration 1). Fires AT MOST ONCE per
 * disconnect window: one timer per window, started on the owner's 'disconnected' event.
 */
export const DISCONNECT_ALERT_THRESHOLD_MS = 60_000;

/**
 * Threshold for the "[WS RECONNECT FAILED]" alert tier per D-VIS-WS-HEALTH.
 * Fires AT MOST ONCE per disconnect window (when `consecutiveFailures`
 * crosses this count exactly once).
 */
export const RECONNECT_FAILURE_ALERT_THRESHOLD = 3;

/**
 * HTTP polling fallback interval — matches src/bot.ts:758-810 startHttpPollingListener
 * precedent (2 seconds). Slow vs WS but functional when no WS endpoint is
 * configured for the chain.
 */
export const HTTP_POLL_INTERVAL_MS = 2_000;

/**
 * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): this many failed HTTP polls in a row (6 s at the 2 s
 * interval) make an HTTP-only chain 'unprotected', with one [ANTI-RUG UNPROTECTED] alert per streak.
 */
export const HTTP_POLL_UNPROTECTED_FAILURES = 3;

// ---------------------------------------------------------------------------
// Types — registry + per-chain state
// ---------------------------------------------------------------------------

/**
 * Per-chain WS subscription state.
 *
 * This plan initialises with a minimal {wsProvider:null, heartbeatInterval:
 * null, reconnectAttempts:0, lastSeenBlock:0, healthState:'disconnected',
 * lastPongTs:0} record on first registerAntiRugPosition. Plan 19-04c
 * populates the rest as part of the heartbeat + reconnect + backfill cycle.
 */
export interface ChainAntiRugState {
    reconnectAttempts: number;
    lastSeenBlock: number;
    healthState: 'connected' | 'reconnecting' | 'disconnected';
    lastPongTs: number;
    /**
     * The dispatcher currently wired to the WS subscription. Tracked so we
     * can call `wsProvider.off(filter, dispatcher)` to drop the prior
     * subscription before installing a fresh one on address/topic-set change.
     * `null` when no subscription is active.
     */
    activeDispatcher: ((logEvent: Log) => void) | null;
    /**
     * The filter object the activeDispatcher is wired to. Used for the
     * `wsProvider.off(...)` call when re-subscribing.
     */
    activeFilter: { address: string[]; topics: string[][] } | null;
    /** The provider the active dispatcher is subscribed on (ctx.wsProvider at that moment). */
    subscribedOn: WebSocketProvider | null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18): the rug-log subscription the node acknowledged on
     * `subscribedOn` (its eth_subscribe id), or, for a provider without the socket internals (a unit-test
     * stub), an ethers on() listener (id null). null when the node refused, timed out or nothing was
     * subscribed. Only an acknowledged subscription counts as covering the positions.
     */
    rugSub: RugLogSubscription | null;
    /** The "[ANTI-RUG UNPROTECTED]" alert of the current uncovered streak was sent. */
    alertedUnprotected: boolean;
    /** A re-subscribe after an uncovered heartbeat is queued or running. */
    resubscribing: boolean;
    /** The chain WebSocket owner anti-rug is registered with (once per owner). */
    wsOwner: ChainWsOwner | null;
    /** The ">60 s disconnected" alert timer of the current disconnect window. */
    disconnectTimer: NodeJS.Timeout | null;
    /** The "[WS RECONNECT FAILED]" alert fired in the current disconnect window. */
    alertedForReconnectFailures: boolean;
    /** Plan 24-24 Task 4 (AUD-TX-033): anti-rug ran its 'disconnected' handling for the current disconnect window. */
    inDisconnectWindow: boolean;
    /** The WebSocket lifecycle has been armed (startChainAntiRugListener finished on a WebSocket). */
    wsArmed: boolean;
    /** The chain runs the HTTP polling fallback (no WebSocket URL). */
    httpPolling: boolean;
    /** The HTTP fallback has completed at least one poll (D-44: only then is it "connected"). */
    httpPollCompleted: boolean;
    /**
     * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): the chain's one HTTP poller (null when none runs; a
     * later arm finds it and starts no other), its consecutive failed polls (HTTP_POLL_UNPROTECTED_FAILURES
     * in a row make the chain 'unprotected'), whether that streak's alert was sent, and a restart resume's
     * rewind (the boot checkpoint) the running poller applies at its next tick.
     */
    httpPollTimer: NodeJS.Timeout | null;
    httpPollFailures: number;
    httpPollAlerted: boolean;
    httpPollRewindTo: number | null;
}
export const chainState = new Map<string, ChainAntiRugState>();

// ---------------------------------------------------------------------------
// Plan 19-04c / Phase 24 plan 24-07 — WS lifecycle internals
// ---------------------------------------------------------------------------

/** The chain's anti-rug state record, created empty on first use. */
export function ensureChainState(chainName: string): ChainAntiRugState {
    let state = chainState.get(chainName);
    if (!state) {
        state = {
            reconnectAttempts: 0,
            lastSeenBlock: 0,
            healthState: 'disconnected',
            lastPongTs: 0,
            activeDispatcher: null,
            activeFilter: null,
            subscribedOn: null,
            rugSub: null,
            alertedUnprotected: false,
            resubscribing: false,
            wsOwner: null,
            disconnectTimer: null,
            alertedForReconnectFailures: false,
            inDisconnectWindow: false,
            wsArmed: false,
            httpPolling: false,
            httpPollCompleted: false,
            httpPollTimer: null,
            httpPollFailures: 0,
            httpPollAlerted: false,
            httpPollRewindTo: null,
        };
        chainState.set(chainName, state);
    }
    return state;
}

/**
 * The chain's anti-rug protection state (D-44, AUD-ANTIRUG-008; src/anti-rug/health.ts names the
 * states). 'connected' only when the chain WebSocket owner is up and its current provider holds the
 * rug-log listener whose filter covers every registered position, or when the HTTP fallback has
 * completed a poll.
 */
export async function antiRugHealth(ctx: ChainContext): Promise<AntiRugHealthState> {
    const chainName = ctx.chain.name;
    const state = chainState.get(chainName);
    if (!state) return 'starting';
    const provider = ctx.wsProvider;
    if (!provider) {
        if (!state.httpPolling) return 'starting';
        // Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): a fallback whose last polls all failed protects nothing.
        if (state.httpPollFailures >= HTTP_POLL_UNPROTECTED_FAILURES) return 'unprotected';
        return state.httpPollCompleted ? (getRegisteredPositions(chainName).length === 0 ? 'armed-no-positions' : 'connected') : 'starting';
    }
    if (state.healthState === 'reconnecting') return 'reconnecting';
    if (state.healthState === 'disconnected') return state.wsArmed ? 'disconnected' : 'starting';
    if (!state.wsArmed) return 'starting';
    const owner = ctx.wsOwner ?? null;
    if (owner && (owner.reconnecting || !owner.isUp())) return owner.reconnecting ? 'reconnecting' : 'starting';
    const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
    if (addresses.length === 0) return 'armed-no-positions';
    if (!state.activeDispatcher || !state.activeFilter || state.subscribedOn !== provider) return 'unprotected';
    const covered = new Set(state.activeFilter.address.map((a) => a.toLowerCase()));
    if (!addresses.every((a) => covered.has(a.toLowerCase()))) return 'unprotected';
    // Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18; IN-19): the node acknowledged the subscription on this
    // provider (a refused or unanswered eth_subscribe leaves none), or, on a stub provider, its on()
    // listener is still there (any off() removes it).
    if (!(await rugSubscriptionLive(provider, state))) return 'unprotected';
    return 'connected';
}

/** Broadcast the chain's truthful anti-rug state (chain_ws_health_change). */
export async function broadcastAntiRugHealth(ctx: ChainContext, state: ChainAntiRugState): Promise<void> {
    let health: AntiRugHealthState;
    try {
        health = await antiRugHealth(ctx);
    } catch {
        health = 'unprotected';
    }
    broadcast('chain_ws_health_change', {
        chain: ctx.chain.name,
        state: health,
        lastPongTs: state.lastPongTs,
        ...(ctx.wsProvider ? {} : { mode: 'http-polling' }),
    });
}

/** The ws socket ethers holds for `provider`, if it exposes one (a destroyed provider throws on `.websocket`). */
export function socketHandle(provider: WebSocketProvider): { on?: unknown } | undefined {
    try {
        return (provider as unknown as { websocket?: { on?: unknown } }).websocket;
    } catch {
        return undefined;
    }
}

/** The socket internals of an ethers WebSocketProvider the rug-log subscription uses (absent on a unit-test stub). */
interface RugSocketProvider {
    send(method: string, params: unknown[]): Promise<unknown>;
    _register(id: unknown, subscriber: { _handleMessage(message: unknown): void }): void;
    _wrapLog(value: unknown, network: unknown): Log;
    readonly _network: unknown;
    readonly destroyed: boolean;
}

/** Plan 24-24 Task 3 (AUD-ANTIRUG-031): one rug-log subscription; `active` false stops its messages. */
export interface RugLogSubscription {
    /** The id the node acknowledged; null for a stub provider's on() listener. */
    id: unknown;
    handle: { active: boolean };
}

export function rugSocket(provider: WebSocketProvider): RugSocketProvider | null {
    const sp = provider as unknown as Partial<RugSocketProvider>;
    return typeof sp.send === 'function' && typeof sp._register === 'function' && typeof sp._wrapLog === 'function' ? (sp as RugSocketProvider) : null;
}

/** The chain's rug-log subscription on `provider` is live: acknowledged by the node, or a stub's on() listener still present. */
export async function rugSubscriptionLive(provider: WebSocketProvider, state: ChainAntiRugState): Promise<boolean> {
    const sub = state.rugSub;
    if (!sub || state.subscribedOn !== provider || !state.activeFilter) return false;
    if (sub.id !== null) return !(rugSocket(provider)?.destroyed ?? false);
    const counter = (provider as unknown as { listenerCount?: (event: unknown) => Promise<number> }).listenerCount;
    if (typeof counter !== 'function') return true;
    return (await counter.call(provider, state.activeFilter)) > 0;
}
