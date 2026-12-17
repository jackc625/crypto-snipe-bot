import { createRequire } from 'node:module';
import { ethers, WebSocketProvider, type WebSocketLike } from 'ethers';
import type WsWebSocket from 'ws';
import { readEnvNumber } from '../../config/envNumber.ts';
import { logger } from '../logger.ts';
import { clear, every, once } from '../timers.ts';

const wsLog = logger.child({ module: 'wsOwner' });

type WsModule = { WebSocket: new (url: string) => WsWebSocket };
let wsModuleCache: WsModule | null = null;

/**
 * The ws module ethers itself loads (resolved from ethers' own folder, so the bot's sockets run on
 * the same ws release ethers does, as before this change). Its `WebSocket` export is read at each
 * build, never captured, so whatever class the module exports at that moment is the one used.
 */
function wsModule(): WsModule {
    if (wsModuleCache === null) {
        const fromHere = createRequire(import.meta.filename);
        wsModuleCache = createRequire(fromHere.resolve('ethers'))('ws') as WsModule;
    }
    return wsModuleCache;
}

/** Reconnect backoff (copied from the reconnect loops it replaces): 1 s doubling to 60 s. */
const WS_RECONNECT_BASE_MS = 1_000;
const WS_RECONNECT_MAX_MS = 60_000;
/** The heartbeat interval (moved from the anti-rug detector's setupHeartbeat): ping, and terminate on a missed pong. */
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
/**
 * The block-stream health check runs every max(3 x the chain's block time, this) ms. The floor keeps
 * a fast chain (Arbitrum 250 ms) from probing several times a second.
 */
const WS_HEALTH_MIN_STALE_MS = 30_000;
/** The WebSocket readyState of an open socket (WHATWG values, which ws uses: CONNECTING 0, OPEN 1, CLOSING 2, CLOSED 3). */
const WS_READY_STATE_OPEN = 1;

/**
 * The delay before reconnect attempt `attempt` (1, 2, ...): 1 s doubling to 60 s, with jitter that
 * only shortens it (to between 80% and 100% of the step), so no attempt is ever later than the old
 * loops' schedule and chains that dropped together do not retry in lockstep. Exported for
 * test/integration/wsReconnect.test.ts (25-REVIEW PRE-D4), which pins the schedule on this function.
 */
export function wsReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
    const step = Math.min(WS_RECONNECT_BASE_MS * 2 ** Math.max(0, attempt - 1), WS_RECONNECT_MAX_MS);
    return Math.round(step * (0.8 + 0.2 * random()));
}

function errText(err: unknown): string {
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
type WsDetach = () => void | Promise<void>;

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

interface WsEntry {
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
interface HeartbeatSocket {
    readonly readyState: number;
    on(event: 'pong', handler: () => void): void;
    ping(): void;
    terminate(): void;
}

type OpenOutcome = 'open' | 'error' | 'close' | 'timeout' | 'destroyed';

/**
 * The single per-chain WebSocket owner (D-38, OD-11; Phase 24 plan 24-07, AUD-ANTIRUG-001,
 * AUD-BUY-008, AUD-ANTIRUG-008). It alone builds (build, the one creator: an 'error' listener on
 * every socket before its first event), health-checks, reconnects and destroys the chain's
 * WebSocket provider; ctx.wsProvider is a getter for `current`.
 *
 *  - One reconnect loop per chain (guarded by `reconnecting`): backoff 1 s doubling to 60 s with
 *    jitter. An attempt fails when its socket emits 'error' or 'close' before 'open', or has not
 *    emitted 'open' within RPC_TIMEOUT_MS (the opening deadline: the socket is terminated, the
 *    attempt counts as failed and its generation is invalidated, so a late 'open' attaches
 *    nothing). The old provider is destroyed (awaited, errors caught) before the next is built.
 *  - Subscribers (DEX listeners, anti-rug) register with it and are re-attached in registration
 *    order after every reconnect, then given [last live block + 1, head] to backfill.
 *  - Health: a 'block' subscription tracks the last live block; when no block arrived for
 *    max(3 x block time, 30 s) while the HTTP head moved past it, the socket is terminated
 *    (op ws.health.stale), which starts the reconnect. The 30 s ping/pong heartbeat (moved here from
 *    the anti-rug detector) pings only an OPEN socket (D-62) and terminates one that missed a pong.
 *  - Lifecycle concurrency: every change (reconnect attempt, register, unregister, pause, resume,
 *    destroy) runs through one serialized queue; `generation` increases with every socket built, and
 *    an attach is kept only if, when it completes, its generation is still current, the subscriber
 *    is still active and the owner is not destroyed; otherwise its detach runs at once
 *    (op ws.attach.stale). unregister and pause mark the subscriber at once, so no in-flight or later
 *    re-attach restores it; a register during a reconnect is attached once, on the new connection.
 */
export class ChainWsOwner {
    readonly network: string;
    readonly url: string;
    readonly chainId: number | undefined;
    #current: WebSocketProvider | null = null;
    #generation = 0;
    #up = false;
    #destroyed = false;
    #reconnecting = false;
    #attempts = 0;
    #disconnectedAt = 0;
    #queue: Promise<unknown> = Promise.resolve();
    #entries: WsEntry[] = [];
    #sleep: { timer: NodeJS.Timeout; resolve: () => void } | null = null;
    #openWaiters = new Set<() => void>();
    #heartbeat: NodeJS.Timeout | null = null;
    #health: NodeJS.Timeout | null = null;
    #lastLiveBlock: number | null = null;
    /** The generation of the socket that delivered the newest block seen (null before the first). */
    #lastLiveGeneration: number | null = null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): HTTP-read heads, kept apart from lastLiveBlock (which
     * holds only blocks a socket delivered): the head the last reconnect backfill read up to (where the
     * next reconnect backfill starts), and the head the stale check read before any block was seen.
     */
    #backfilledThrough: number | null = null;
    #staleBase: number | null = null;
    /** Plan 24-24 Task 5 (AUD-TX-035): a reconnect backfill or an owed-window retry is running (a retry then waits for the next heartbeat). */
    #reconnectBackfilling = false;
    #retryingOwed = false;
    #lastBlockAt = 0;
    #blockTimeMs: number | null = null;
    #readHead: (() => Promise<number>) | null = null;

    constructor(network: string, url: string, chainId?: number) {
        this.network = network;
        this.url = url;
        this.chainId = chainId;
    }

    /** The chain's block time (for the health check) and how to read the head over HTTP (health check, backfill range). */
    configure(opts: { blockTimeMs?: number; readHead?: () => Promise<number> }): void {
        if (opts.blockTimeMs !== undefined) this.#blockTimeMs = opts.blockTimeMs;
        if (opts.readHead !== undefined) this.#readHead = opts.readHead;
    }

    /** The chain's current provider: the open one, or the one a reconnect attempt is opening (null before create and after destroy). */
    get current(): WebSocketProvider | null {
        return this.#current;
    }

    /** Increases with every socket the owner builds. */
    get generation(): number {
        return this.#generation;
    }

    /** True while the reconnect loop runs (the connection is down). */
    get reconnecting(): boolean {
        return this.#reconnecting;
    }

    get destroyed(): boolean {
        return this.#destroyed;
    }

    /**
     * The highest block number the current or an earlier connection delivered live over its socket (null
     * before the first). Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): never an HTTP-read head.
     */
    get lastLiveBlock(): number | null {
        return this.#lastLiveBlock;
    }

    /** The generation of the socket that delivered the newest block seen; equal to `generation` once the current socket delivered one. */
    get lastLiveGeneration(): number | null {
        return this.#lastLiveGeneration;
    }

    /** True only while the current provider's socket has emitted 'open' and not closed or failed since. */
    isUp(): boolean {
        return this.#up;
    }

    /** The registered subscribers' names and states, in registration order. */
    subscribers(): Array<{ name: string; kind: WsSubscriber['kind']; state: WsSubscriberState; attached: boolean }> {
        return this.#entries.map((e) => ({ name: e.sub.name, kind: e.sub.kind, state: e.state, attached: e.detach !== null }));
    }

    /**
     * The one creator of every WebSocket provider in src/: the socket is made inside the function
     * ethers calls, and its 'error' listener is attached before the socket can emit anything, so a
     * failed connect (refused, an unexpected upgrade answer) or a failed close() of a still-connecting
     * socket is logged here instead of crashing the process; the 'close' that follows reaches the
     * owner as for any other drop.
     */
    build(): WebSocketProvider {
        return new ethers.WebSocketProvider(() => {
            const ws = new (wsModule().WebSocket)(this.url);
            ws.on('error', (err: unknown) => {
                wsLog.warn(
                    { chain: this.network, err: errText(err), readyState: ws.readyState, op: 'ws.error' },
                    'WebSocket error (handled): the connection is down',
                );
            });
            return ws as unknown as WebSocketLike;
        }, this.chainId);
    }

    /**
     * Build the first provider and make it the chain's current one (getWsProvider at boot).
     *
     * Plan 24-24 Task 4 (AUD-TX-033, CR-13): the first socket has the same opening deadline as a reconnect
     * attempt. If it has not emitted 'open' within RPC_TIMEOUT_MS (a handshake that stalls after the TCP
     * accept never closes either), the owner logs ws.connect.timeout (initial), invalidates the socket's
     * generation (its late 'open' or 'close' does nothing) and enters the reconnect loop, which emits
     * 'disconnected' and terminates the stalled socket. Before, only reconnect attempts had a deadline, so
     * a stalled first connect left the chain with no reconnect, no lifecycle event and no alert.
     */
    create(): WebSocketProvider {
        if (this.#destroyed) throw new Error(`the WebSocket owner of ${this.network} was destroyed`);
        const gen = ++this.#generation;
        const provider = this.build();
        this.#current = provider;
        this.#up = false;
        const ws = socketOf(provider);
        if (ws) {
            this.#watch(provider, ws, gen, null);
            this.#armFirstOpenDeadline(provider, ws, gen);
        }
        return provider;
    }

    #armFirstOpenDeadline(provider: WebSocketProvider, ws: WsWebSocket, gen: number): void {
        const timeoutMs = readEnvNumber('RPC_TIMEOUT_MS');
        const timer = once('ws.first-open-deadline', timeoutMs, () => {
            if (gen !== this.#generation || this.#up || this.#destroyed || provider !== this.#current) return;
            wsLog.warn(
                { chain: this.network, generation: gen, timeoutMs, initial: true, op: 'ws.connect.timeout' },
                'The first WebSocket did not open within RPC_TIMEOUT_MS; reconnecting',
            );
            this.#generation += 1;
            this.#onDown(gen, false);
        });
        ws.once('open', () => clear(timer));
        ws.once('close', () => clear(timer));
    }

    /** Run `fn` in the owner's queue, after every change queued before it (subscription changes of a subscriber). */
    serialize<T>(fn: () => T | Promise<T>): Promise<T> {
        return this.#enqueue(fn);
    }

    /**
     * Register a subscriber (or replace the one with the same name, in place). It is attached at
     * once on the current connection, or, during a reconnect, once on the new connection.
     */
    register(sub: WsSubscriber): Promise<void> {
        return this.#enqueue(async () => {
            if (this.#destroyed) return;
            const entry: WsEntry = { sub, state: 'active', detach: null, generation: null, backfilledThrough: null, owedFrom: null };
            const i = this.#entries.findIndex((e) => e.sub.name === sub.name);
            if (i >= 0) {
                const old = this.#entries[i];
                old.state = 'unregistered';
                await this.#detachEntry(old);
                this.#entries[i] = entry;
            } else {
                this.#entries.push(entry);
            }
            if (!this.#reconnecting && this.#current) {
                await this.#attachEntry(entry, this.#current, this.#generation, false);
            } else {
                wsLog.debug(
                    { chain: this.network, subscriber: sub.name, op: 'ws.register.deferred' },
                    'Subscriber registered during a reconnect; it is attached on the new connection',
                );
            }
        });
    }

    /** Detach a subscriber and forget it; no later reconnect re-attaches it. */
    unregister(name: string): Promise<void> {
        const entry = this.#entries.find((e) => e.sub.name === name);
        if (entry) entry.state = 'unregistered';
        return this.#enqueue(async () => {
            if (!entry) return;
            await this.#detachEntry(entry);
            const i = this.#entries.indexOf(entry);
            if (i >= 0) this.#entries.splice(i, 1);
        });
    }

    /** Detach every subscriber of `kind` and keep it paused (no reconnect re-attaches it) until resume(kind). */
    pause(kind: WsSubscriber['kind']): Promise<void> {
        const entries = this.#entries.filter((e) => e.sub.kind === kind && e.state === 'active');
        // Plan 24-24 Task 5 (AUD-TX-035): a paused subscriber owes nothing; a later resume does not replay a
        // window from before the pause (a Stop), as no window was replayed after a Stop before.
        for (const e of entries) {
            e.state = 'paused';
            e.owedFrom = null;
        }
        return this.#enqueue(async () => {
            for (const e of entries) await this.#detachEntry(e);
        });
    }

    /** Attach every paused subscriber of `kind` again (at once, or on the new connection during a reconnect). */
    resume(kind: WsSubscriber['kind']): Promise<void> {
        return this.#enqueue(async () => {
            for (const e of this.#entries) {
                if (e.sub.kind !== kind || e.state !== 'paused') continue;
                e.state = 'active';
                if (!this.#reconnecting && this.#current && !this.#destroyed) await this.#attachEntry(e, this.#current, this.#generation, false);
            }
        });
    }

    /**
     * Shut the owner down for good (bot shutdown): the generation is invalidated and the current
     * provider destroyed at once, so an attach still in flight detaches itself when it completes and
     * no reconnect starts; the subscribers are then detached in the queue.
     */
    destroy(): Promise<void> {
        if (this.#destroyed) return this.#enqueue(() => undefined);
        this.#destroyed = true;
        this.#generation += 1;
        this.#reconnecting = false;
        this.#up = false;
        this.#stopHealth();
        this.#cancelSleep();
        for (const settle of [...this.#openWaiters]) settle();
        const provider = this.#current;
        this.#current = null;
        const destroying = provider ? destroyQuietly(provider, this.network) : Promise.resolve();
        return this.#enqueue(async () => {
            await destroying;
            for (const e of this.#entries) {
                e.state = 'unregistered';
                await this.#detachEntry(e);
            }
            this.#entries = [];
        });
    }

    #enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
        const run = this.#queue.then(() => fn());
        this.#queue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }

    #emit(event: Omit<WsLifecycleEvent, 'chain'>): void {
        const full: WsLifecycleEvent = { ...event, chain: this.network };
        for (const e of this.#entries) {
            if (e.state !== 'active' || !e.sub.onLifecycle) continue;
            try {
                e.sub.onLifecycle(full);
            } catch (err) {
                wsLog.error(
                    { chain: this.network, subscriber: e.sub.name, event: event.type, err: errText(err), op: 'ws.lifecycle.handler-failed' },
                    'A WebSocket lifecycle handler threw (caught)',
                );
            }
        }
    }

    async #attachEntry(entry: WsEntry, provider: WebSocketProvider, gen: number, reconnect: boolean): Promise<void> {
        let detach: WsDetach;
        try {
            detach = await entry.sub.attach(provider, { reconnect, generation: gen });
        } catch (err) {
            wsLog.error(
                { chain: this.network, subscriber: entry.sub.name, generation: gen, err: errText(err), op: 'ws.attach.failed' },
                'Attaching a WebSocket subscriber failed',
            );
            return;
        }
        if (gen !== this.#generation || this.#destroyed || entry.state !== 'active' || provider !== this.#current || !this.#entries.includes(entry)) {
            wsLog.info(
                {
                    chain: this.network,
                    subscriber: entry.sub.name,
                    generation: gen,
                    currentGeneration: this.#generation,
                    state: entry.state,
                    destroyed: this.#destroyed,
                    op: 'ws.attach.stale',
                },
                'A subscriber attach completed for a replaced connection or a detached subscriber; detached at once',
            );
            await runDetach(detach, this.network, entry.sub.name);
            return;
        }
        entry.detach = detach;
        entry.generation = gen;
    }

    async #detachEntry(entry: WsEntry): Promise<void> {
        const detach = entry.detach;
        entry.detach = null;
        entry.generation = null;
        if (detach) await runDetach(detach, this.network, entry.sub.name);
    }

    /**
     * Follow one socket of generation `gen`. `settle` is set for a reconnect attempt, which waits
     * for the socket's outcome; once that socket has opened, its close is a drop like any other.
     */
    #watch(provider: WebSocketProvider, ws: WsWebSocket, gen: number, settle: ((o: OpenOutcome) => void) | null): void {
        let opened = false;
        ws.on('open', () => {
            if (gen !== this.#generation || this.#destroyed || provider !== this.#current) {
                wsLog.info(
                    { chain: this.network, generation: gen, currentGeneration: this.#generation, op: 'ws.open.stale' },
                    'A replaced WebSocket opened late; nothing is attached to it',
                );
                return;
            }
            opened = true;
            if (settle) settle('open');
            else {
                this.#up = true;
                this.#startHealth(provider, ws, gen);
            }
        });
        ws.on('error', () => {
            if (!opened && settle && gen === this.#generation) settle('error');
        });
        ws.on('close', () => {
            if (gen !== this.#generation || this.#destroyed) return;
            if (!opened && settle) {
                settle('close');
                return;
            }
            // Plan 24-24 Task 4 (AUD-TX-034, WR-23): an attempt socket that opened and closed before the
            // owner settled the attempt (#finishAttempt waits in the queue): its generation is invalidated,
            // so #finishAttempt counts the attempt as failed and the loop goes on (before, #onDown returned
            // because the loop was still running, and #finishAttempt then declared the dead socket up).
            if (opened && settle && this.#reconnecting) this.#generation += 1;
            this.#onDown(gen, opened);
        });
    }

    #onDown(gen: number, opened: boolean): void {
        this.#up = false;
        this.#stopHealth();
        if (this.#reconnecting || this.#destroyed) return;
        this.#reconnecting = true;
        this.#attempts = 0;
        this.#disconnectedAt = Date.now();
        wsLog.info(
            { chain: this.network, generation: gen, opened, op: 'ws.disconnected' },
            opened ? 'WebSocket connection lost; reconnecting' : 'WebSocket connection failed before it opened; reconnecting',
        );
        this.#emit({ type: 'disconnected', attempts: 0, disconnectedMs: 0 });
        void this.#reconnectLoop();
    }

    async #reconnectLoop(): Promise<void> {
        while (this.#reconnecting && !this.#destroyed) {
            this.#attempts += 1;
            await this.#sleepFor(wsReconnectDelayMs(this.#attempts));
            if (this.#destroyed || !this.#reconnecting) return;
            let result: 'opened' | 'retry' | 'stop' = 'retry';
            let started: { provider: WebSocketProvider; ws: WsWebSocket | null; gen: number; lastLive: number | null; outcome: Promise<OpenOutcome> } | null =
                null;
            try {
                // Build the attempt's provider in the queue (after the old one is destroyed); wait for
                // its socket OUTSIDE the queue, so a register, unregister or pause meanwhile is not held
                // up by the opening wait (it marks the subscriber, and the re-attach below honors it);
                // then settle the outcome in the queue.
                started = await this.#enqueue(() => this.#startAttempt());
                if (!started) return;
                const { provider, ws, gen } = started;
                const outcome = await started.outcome;
                result = await this.#enqueue(() => this.#finishAttempt(provider, ws, gen, outcome));
            } catch (err) {
                wsLog.error(
                    { chain: this.network, attempt: this.#attempts, err: errText(err), op: 'ws.reconnect.attempt-error' },
                    'A WebSocket reconnect attempt threw (caught; the loop retries)',
                );
                this.#emit({ type: 'attempt-failed', attempts: this.#attempts, disconnectedMs: Date.now() - this.#disconnectedAt });
                result = 'retry';
            }
            if (result === 'stop') return;
            if (result === 'opened' && started) {
                // The backfill runs outside the queue too (its eth_getLogs calls can take a while).
                await this.#backfill(started.gen, started.lastLive);
                return;
            }
        }
    }

    /** Destroy the old provider and build the attempt's one, in the queue (null: the loop is over). */
    async #startAttempt(): Promise<{
        provider: WebSocketProvider;
        ws: WsWebSocket | null;
        gen: number;
        lastLive: number | null;
        outcome: Promise<OpenOutcome>;
    } | null> {
        if (this.#destroyed || !this.#reconnecting) return null;
        // The backfill starts after the newest block already covered: delivered live, or read by the
        // previous reconnect's backfill.
        const lastLive =
            this.#lastLiveBlock === null
                ? this.#backfilledThrough
                : this.#backfilledThrough === null
                  ? this.#lastLiveBlock
                  : Math.max(this.#lastLiveBlock, this.#backfilledThrough);
        const gen = ++this.#generation;
        const old = this.#current;
        if (old) await destroyQuietly(old, this.network);
        if (this.#destroyed) return null;
        const provider = this.build();
        this.#current = provider;
        this.#up = false;
        const ws = socketOf(provider);
        // The socket's listeners are attached now, in the same turn as its construction, so its
        // 'open' (or 'error') can never fire before the owner listens.
        const outcome: Promise<OpenOutcome> = ws ? this.#awaitOpen(provider, ws, gen) : Promise.resolve('open');
        return { provider, ws, gen, lastLive, outcome };
    }

    /** Settle one attempt's outcome, in the queue: on 'open', re-attach every active subscriber in registration order. */
    async #finishAttempt(provider: WebSocketProvider, ws: WsWebSocket | null, gen: number, outcome: OpenOutcome): Promise<'opened' | 'retry' | 'stop'> {
        if (outcome === 'destroyed' || this.#destroyed || !this.#reconnecting) return 'stop';
        if (outcome === 'open' && (gen !== this.#generation || provider !== this.#current)) outcome = 'close';
        // Plan 24-24 Task 4 (AUD-TX-034, WR-23): an 'open' outcome whose socket is no longer OPEN is a failed attempt.
        if (outcome === 'open' && ws && (ws as unknown as HeartbeatSocket).readyState !== WS_READY_STATE_OPEN) outcome = 'close';
        if (outcome !== 'open') {
            if (outcome === 'timeout') {
                // The opening deadline (the generation was invalidated when it fired, so a late
                // 'open' or the terminated socket's 'close' does nothing): terminate it.
                wsLog.warn(
                    { chain: this.network, attempt: this.#attempts, timeoutMs: readEnvNumber('RPC_TIMEOUT_MS'), op: 'ws.connect.timeout' },
                    'WebSocket did not open within RPC_TIMEOUT_MS; terminated',
                );
            }
            await destroyQuietly(provider, this.network);
            wsLog.warn({ chain: this.network, attempt: this.#attempts, outcome, op: 'ws.reconnect.failed' }, 'WebSocket reconnect attempt failed');
            this.#emit({ type: 'attempt-failed', attempts: this.#attempts, disconnectedMs: Date.now() - this.#disconnectedAt });
            return 'retry';
        }
        const attempts = this.#attempts;
        const disconnectedMs = Date.now() - this.#disconnectedAt;
        this.#reconnecting = false;
        this.#attempts = 0;
        this.#up = true;
        wsLog.info({ chain: this.network, attempts, disconnectedMs, generation: gen, op: 'ws.reconnected' }, 'WebSocket reconnected; re-attaching subscribers');
        if (ws) this.#startHealth(provider, ws, gen);
        for (const e of [...this.#entries]) {
            if (e.state === 'active') await this.#attachEntry(e, provider, gen, true);
        }
        this.#emit({ type: 'reconnected', attempts, disconnectedMs });
        return 'opened';
    }

    #awaitOpen(provider: WebSocketProvider, ws: WsWebSocket, gen: number): Promise<OpenOutcome> {
        return new Promise<OpenOutcome>((resolve) => {
            let done = false;
            const settle = (o: OpenOutcome): void => {
                if (done) return;
                done = true;
                clear(timer);
                this.#openWaiters.delete(onDestroy);
                resolve(o);
            };
            const onDestroy = (): void => settle('destroyed');
            this.#openWaiters.add(onDestroy);
            const timer = once('ws.open-deadline', readEnvNumber('RPC_TIMEOUT_MS'), () => {
                // The opening deadline: invalidate the attempt's generation at once.
                if (gen === this.#generation) this.#generation += 1;
                settle('timeout');
            });
            this.#watch(provider, ws, gen, settle);
        });
    }

    /**
     * The reconnect backfill: each active backfill subscriber reads [from, head], where `from` is the start
     * of a window it still owes, else the last covered block + 1.
     *
     * Plan 24-24 Task 5 (AUD-TX-035, IN-17): a window that is not read (the subscriber's backfill threw, the
     * head read failed, or a new drop cut the loop short) is owed by that subscriber (WsEntry.owedFrom) and
     * read again on the next heartbeat (#retryOwed) and by the next reconnect backfill. Before, it was only
     * logged and the owner moved past it, so a launch mined during the outage was never seen.
     */
    async #backfill(gen: number, lastLive: number | null): Promise<void> {
        const backfillers = this.#entries.filter((e) => e.state === 'active' && e.sub.backfill);
        if (backfillers.length === 0 || !this.#readHead) return;
        const fromOf = (e: WsEntry): number | null => e.owedFrom ?? (lastLive === null ? null : lastLive + 1);
        if (backfillers.every((e) => fromOf(e) === null)) {
            wsLog.info({ chain: this.network, op: 'ws.backfill.no-last-live' }, 'No block was seen live before the drop; nothing to backfill');
            return;
        }
        this.#reconnectBackfilling = true;
        try {
            let head: number;
            try {
                head = await this.#readHead();
            } catch (err) {
                for (const e of backfillers) this.#owe(e, fromOf(e), 'head-failed');
                wsLog.warn(
                    { chain: this.network, err: errText(err), op: 'ws.backfill.head-failed' },
                    'Reading the head for the reconnect backfill failed; the window is owed and read on the next heartbeat',
                );
                return;
            }
            for (const e of backfillers) {
                if (gen !== this.#generation || this.#destroyed) {
                    // A new drop cut the loop short: this and every later subscriber owes its window.
                    for (const rest of backfillers.slice(backfillers.indexOf(e))) {
                        if (rest.state === 'active') this.#owe(rest, fromOf(rest), 'cut-short');
                    }
                    return;
                }
                if (e.state !== 'active') continue;
                const from = fromOf(e);
                if (from === null || from > head) continue;
                try {
                    await e.sub.backfill!(from, head);
                    this.#backfillDone(e, from, head);
                } catch (err) {
                    wsLog.error(
                        { chain: this.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, err: errText(err), op: 'ws.backfill.failed' },
                        'A subscriber backfill after the reconnect failed; the window is owed and read on the next heartbeat',
                    );
                    this.#owe(e, from, 'failed');
                }
            }
            // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the HTTP head is recorded apart; lastLiveBlock holds only
            // blocks a socket delivered (before, it was set to this head, which no socket had delivered).
            if (this.#backfilledThrough === null || this.#backfilledThrough < head) this.#backfilledThrough = head;
        } finally {
            this.#reconnectBackfilling = false;
        }
    }

    /** Plan 24-24 Task 5 (AUD-TX-035): `entry` owes the window from `from` (kept at the earliest owed block). */
    #owe(entry: WsEntry, from: number | null, why: 'failed' | 'head-failed' | 'cut-short' | 'retry-failed'): void {
        if (from === null) return;
        entry.owedFrom = entry.owedFrom === null ? from : Math.min(entry.owedFrom, from);
        wsLog.warn(
            { chain: this.network, subscriber: entry.sub.name, owedFrom: entry.owedFrom, why, op: 'ws.backfill.owed' },
            'A subscriber backfill window is owed; it is read again on the next heartbeat',
        );
    }

    #backfillDone(entry: WsEntry, from: number, head: number): void {
        if (entry.owedFrom !== null && entry.owedFrom >= from) entry.owedFrom = null;
        if (entry.backfilledThrough === null || entry.backfilledThrough < head) entry.backfilledThrough = head;
    }

    /**
     * Plan 24-24 Task 5 (AUD-TX-035, IN-17): on a heartbeat of generation `gen`, read every owed window
     * again, [owedFrom, HTTP head], one subscriber after the other. A failure keeps it owed for the next
     * heartbeat. A retry whose generation was replaced while it ran leaves the owed state to the new
     * connection's reconnect backfill. Never throws (it runs from a timer).
     */
    async #retryOwed(gen: number): Promise<void> {
        if (this.#reconnectBackfilling || this.#retryingOwed || !this.#readHead) return;
        const owed = this.#entries.filter((e) => e.state === 'active' && e.sub.backfill && e.owedFrom !== null);
        if (owed.length === 0) return;
        this.#retryingOwed = true;
        try {
            let head: number;
            try {
                head = await this.#readHead();
            } catch (err) {
                wsLog.warn(
                    { chain: this.network, err: errText(err), op: 'ws.backfill.retry-head-failed' },
                    'Reading the head for an owed backfill window failed; retried on the next heartbeat',
                );
                return;
            }
            for (const e of owed) {
                if (gen !== this.#generation || this.#destroyed) return;
                const from = e.owedFrom;
                if (e.state !== 'active' || from === null || from > head) continue;
                try {
                    await e.sub.backfill!(from, head);
                    if (gen !== this.#generation) return;
                    this.#backfillDone(e, from, head);
                    wsLog.info(
                        { chain: this.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, op: 'ws.backfill.retried' },
                        'An owed subscriber backfill window was read',
                    );
                } catch (err) {
                    if (gen !== this.#generation) return;
                    wsLog.error(
                        { chain: this.network, subscriber: e.sub.name, fromBlock: from, toBlock: head, err: errText(err), op: 'ws.backfill.retry-failed' },
                        'Reading an owed subscriber backfill window failed; retried on the next heartbeat',
                    );
                    this.#owe(e, from, 'retry-failed');
                }
            }
        } catch (err) {
            wsLog.error({ chain: this.network, err: errText(err), op: 'ws.backfill.retry-error' }, 'The owed backfill retry threw (caught)');
        } finally {
            this.#retryingOwed = false;
        }
    }

    #sleepFor(ms: number): Promise<void> {
        return new Promise<void>((resolve) => {
            const timer = once('ws.reconnect-delay', ms, () => {
                this.#sleep = null;
                resolve();
            });
            this.#sleep = { timer, resolve };
        });
    }

    #cancelSleep(): void {
        if (!this.#sleep) return;
        clear(this.#sleep.timer);
        const { resolve } = this.#sleep;
        this.#sleep = null;
        resolve();
    }

    /** The block stream (last live block), the 30 s heartbeat and the stale-stream check of generation `gen`. */
    #startHealth(provider: WebSocketProvider, ws: WsWebSocket, gen: number): void {
        this.#stopHealth();
        this.#lastBlockAt = Date.now();
        const onBlock = (n: unknown): void => {
            if (gen !== this.#generation) return;
            const block = Number(n);
            if (!Number.isSafeInteger(block)) return;
            if (this.#lastLiveBlock === null || block > this.#lastLiveBlock) this.#lastLiveBlock = block;
            this.#lastLiveGeneration = gen;
            this.#lastBlockAt = Date.now();
        };
        subscribeHeads(provider, onBlock, this.network);

        const raw = ws as unknown as HeartbeatSocket;
        let alive = true;
        let lastPongAt = Date.now();
        raw.on('pong', () => {
            alive = true;
            lastPongAt = Date.now();
        });
        // A throw out of a timer callback is an uncaughtException (AUD-ANTIRUG-026, D-62): the tick
        // pings only an OPEN socket (ws's ping() throws while CONNECTING) and catches its own body.
        this.#heartbeat = every('ws.heartbeat', WS_HEARTBEAT_INTERVAL_MS, () => {
            try {
                if (gen !== this.#generation) return;
                if (!alive) {
                    wsLog.warn({ chain: this.network, generation: gen, op: 'ws.heartbeat.dead' }, 'WebSocket heartbeat missed a pong; terminating the socket');
                    raw.terminate();
                    return;
                }
                this.#emit({ type: 'heartbeat', attempts: 0, disconnectedMs: 0, lastPongAt });
                // Plan 24-24 Task 5 (AUD-TX-035, IN-17): read owed backfill windows again (over HTTP).
                void this.#retryOwed(gen);
                if (raw.readyState !== WS_READY_STATE_OPEN) {
                    wsLog.debug(
                        { chain: this.network, readyState: raw.readyState, op: 'ws.heartbeat.not-open' },
                        'WebSocket heartbeat skipped: the socket is not open',
                    );
                    return;
                }
                alive = false;
                raw.ping();
            } catch (err) {
                wsLog.error(
                    { chain: this.network, err: errText(err), op: 'ws.heartbeat.tick-failed' },
                    'WebSocket heartbeat tick failed (caught; the timer keeps running)',
                );
            }
        });

        if (this.#readHead && this.#blockTimeMs !== null) {
            const staleMs = Math.max(3 * this.#blockTimeMs, WS_HEALTH_MIN_STALE_MS);
            // Card OD-80 (D-26, D-18; AC-33 to AC-35): one check at a time per socket generation. A check that
            // comes while this loop's previous check still runs is dropped (not queued, not caught up) and
            // logged at debug; the flag is cleared in finally. #checkStale catches its own failures. NAC-9: its
            // one await, the head read, goes through the chain's HTTP provider (src/chain/context.ts), whose every
            // request is bounded by RPC_TIMEOUT_MS (buildHttpProvider, boundedGetUrl).
            let checking = false;
            this.#health = every('ws.stale-check', staleMs, async () => {
                if (checking) {
                    wsLog.debug(
                        { chain: this.network, generation: gen, op: 'ws.health.skipped-in-flight' },
                        'WebSocket health check skipped: the previous check is still running',
                    );
                    return;
                }
                checking = true;
                try {
                    await this.#checkStale(raw, gen, staleMs);
                } finally {
                    checking = false;
                }
            });
        }
    }

    #stopHealth(): void {
        if (this.#heartbeat) {
            clear(this.#heartbeat);
            this.#heartbeat = null;
        }
        if (this.#health) {
            clear(this.#health);
            this.#health = null;
        }
    }

    /**
     * No block for `staleMs`: read the head over HTTP, and only when the chain advanced past the
     * last live block (the stream went silent, the chain did not) terminate the socket, which starts
     * the reconnect. A quiet chain is never treated as stale.
     */
    async #checkStale(ws: HeartbeatSocket, gen: number, staleMs: number): Promise<void> {
        try {
            if (gen !== this.#generation || !this.#up || this.#reconnecting || this.#destroyed) return;
            const silentMs = Date.now() - this.#lastBlockAt;
            if (silentMs < staleMs) return;
            const head = await this.#readHead!();
            if (gen !== this.#generation || !this.#up) return;
            // The newest block known covered: delivered live, read by a reconnect backfill, or (before any)
            // the head an earlier check read. Plan 24-24 Task 3 (WR-19): an HTTP head never enters lastLiveBlock.
            const known = [this.#lastLiveBlock, this.#backfilledThrough, this.#staleBase].filter((b): b is number => b !== null);
            const ref = known.length > 0 ? Math.max(...known) : null;
            if (ref === null || head <= ref) {
                if (ref === null) this.#staleBase = head;
                this.#lastBlockAt = Date.now();
                return;
            }
            wsLog.warn(
                { chain: this.network, lastLiveBlock: this.#lastLiveBlock, head, silentMs, op: 'ws.health.stale' },
                'No block arrived over the WebSocket while the chain advanced; forcing a reconnect',
            );
            ws.terminate();
        } catch (err) {
            wsLog.warn(
                { chain: this.network, err: errText(err), op: 'ws.health.check-failed' },
                'The WebSocket health check failed (it runs again next interval)',
            );
        }
    }
}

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

async function runDetach(detach: WsDetach, network: string, name: string): Promise<void> {
    try {
        await detach();
    } catch (err) {
        wsLog.warn({ chain: network, subscriber: name, err: errText(err), op: 'ws.detach.failed' }, 'Detaching a WebSocket subscriber failed (ignored)');
    }
}

/** The provider's socket, or null when it has none that emits events (a destroyed provider, a test double). */
function socketOf(provider: WebSocketProvider): WsWebSocket | null {
    try {
        const ws = provider.websocket as unknown as WsWebSocket | undefined;
        return ws && typeof ws.on === 'function' && typeof ws.listenerCount === 'function' ? ws : null;
    } catch {
        return null;
    }
}

async function destroyQuietly(provider: WebSocketProvider, network: string): Promise<void> {
    try {
        await provider.destroy();
    } catch (err) {
        wsLog.warn({ chain: network, err: errText(err), op: 'ws.destroy.failed' }, 'Destroying a WebSocket provider failed (ignored)');
    }
}
