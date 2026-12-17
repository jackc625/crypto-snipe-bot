import type { WebSocketProvider } from 'ethers';
import { logger } from '../logger.ts';

export const wsLog = logger.child({ module: 'wsOwner' });

/** The WebSocket readyState of an open socket (WHATWG values, which ws uses: CONNECTING 0, OPEN 1, CLOSING 2, CLOSED 3). */
export const WS_READY_STATE_OPEN = 1;

export function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** What a subscriber hears about its chain's WebSocket connection (D-38). */
export interface WsLifecycleEvent {
    /**
     * disconnected: the connection was lost (or the first one never opened); the owner reconnects.
     * attempt-failed: one reconnect attempt failed ('error' or 'close' before 'open', or no 'open'
     * within RPC_TIMEOUT_MS). reconnected: a new connection opened and every active subscriber was
     * re-attached on it. heartbeat: a heartbeat tick found the socket alive (every 30 s).
     */
    type: 'disconnected' | 'attempt-failed' | 'reconnected' | 'heartbeat';
    chain: string;
    /** Failed attempts so far in this disconnect window (on 'reconnected': the attempts it took, the successful one included). */
    attempts: number;
    /** Milliseconds since the connection was lost (0 while connected). */
    disconnectedMs: number;
    /** The time of the last pong of the current socket (heartbeat events), as Date.now(). */
    lastPongAt?: number;
}

/** Undo one attach (remove the listeners it added). Errors are caught and logged by the owner. */
export type WsDetach = () => void | Promise<void>;

/** A consumer of a chain's WebSocket: the DEX listeners and anti-rug (D-38). */
export interface WsSubscriber {
    /** Unique per owner; registering the same name again replaces the earlier subscriber in place. */
    readonly name: string;
    readonly kind: 'dex' | 'antirug';
    /**
     * Add this subscriber's listeners to `provider` and return how to remove them. `reconnect` is
     * true when the owner re-attaches it on a new connection after a reconnect.
     */
    attach(provider: WebSocketProvider, info: { reconnect: boolean; generation: number }): WsDetach | Promise<WsDetach>;
    /** After a reconnect: replay what the subscriber missed in blocks [fromBlock, toBlock] (the last live block + 1 to the head). */
    backfill?(fromBlock: number, toBlock: number): Promise<void>;
    /** Lifecycle events; called synchronously, so a handler never delays the reconnect (D-33: alerts are not awaited). */
    onLifecycle?(event: WsLifecycleEvent): void;
}

export type WsSubscriberState = 'active' | 'paused' | 'unregistered';

export interface WsEntry {
    sub: WsSubscriber;
    state: WsSubscriberState;
    detach: WsDetach | null;
    generation: number | null;
    /**
     * Plan 24-24 Task 5 (AUD-TX-035, IN-17): the head this subscriber's last successful backfill read
     * through (null before the first), and the first block of a window it still owes: a reconnect
     * backfill that threw, whose head read failed, or that a new drop cut short. An owed window is read
     * again on the next heartbeat (and by the next reconnect backfill) until it succeeds; no alert (D-33).
     */
    backfilledThrough: number | null;
    owedFrom: number | null;
}

/** The parts of the ws socket the owner's heartbeat uses (ws 8: ping/pong frames, terminate). */
export interface HeartbeatSocket {
    readonly readyState: number;
    on(event: 'pong', handler: () => void): void;
    ping(): void;
    terminate(): void;
}

export interface WsOwnerState {
    readonly network: string;
    current: WebSocketProvider | null;
    generation: number;
    up: boolean;
    destroyed: boolean;
    reconnecting: boolean;
    entries: WsEntry[];
    heartbeat: NodeJS.Timeout | null;
    health: NodeJS.Timeout | null;
    lastLiveBlock: number | null;
    /** The generation of the socket that delivered the newest block seen (null before the first). */
    lastLiveGeneration: number | null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): HTTP-read heads, kept apart from lastLiveBlock (which
     * holds only blocks a socket delivered): the head the last reconnect backfill read up to (where the
     * next reconnect backfill starts), and the head the stale check read before any block was seen.
     */
    backfilledThrough: number | null;
    staleBase: number | null;
    /** Plan 24-24 Task 5 (AUD-TX-035): a reconnect backfill or an owed-window retry is running (a retry then waits for the next heartbeat). */
    reconnectBackfilling: boolean;
    retryingOwed: boolean;
    lastBlockAt: number;
    blockTimeMs: number | null;
    readHead: (() => Promise<number>) | null;
}

export function createWsOwnerState(network: string): WsOwnerState {
    return {
        network,
        current: null,
        generation: 0,
        up: false,
        destroyed: false,
        reconnecting: false,
        entries: [],
        heartbeat: null,
        health: null,
        lastLiveBlock: null,
        lastLiveGeneration: null,
        backfilledThrough: null,
        staleBase: null,
        reconnectBackfilling: false,
        retryingOwed: false,
        lastBlockAt: 0,
        blockTimeMs: null,
        readHead: null,
    };
}
