// src/utils/provider.ts
// Singleton provider factory -- caches providers per network key.
// Supports both HTTP (JsonRpcProvider) and WebSocket (WebSocketProvider) providers.
//
// Every HTTP request the bot makes on the signing path (each JSON-RPC batch of an HTTP provider and
// each relay request) is bounded by RPC_TIMEOUT_MS (Phase 24 plan 24-05, AUD-TX-008, OD-54, D-04):
//   - FetchRequest.timeout is set to it: in Node that is the socket idle timeout of ethers' own
//     transport (lib.commonjs/utils/geturl.js), which frees the socket.
//   - the request's transport is wrapped by a wall-clock timer of the same length (boundedGetUrl),
//     because ethers checks FetchRequest.timeout only before it sends (utils/fetch.js #send) and the
//     socket idle timeout restarts with every chunk, so neither bounds a request that never answers
//     or answers slowly. When the timer fires the call rejects with an ethers TIMEOUT error; the
//     caller decides from chain truth (receipt and nonce), and nothing here releases a nonce lock.
// The two bounds live in src/utils/boundedRequest.ts (no config import, so the MEV strategies can use
// them for their relay requests without loading src/config.ts).
// Without either bound ethers waits up to its 300 s default inside the wallet lock.
//
// Every HTTP provider has a static network (Phase 24 plan 24-06, AUD-TX-028, D-52): it is built
// with the chain ID of its chain registry entry and `staticNetwork: true`, so ethers never
// re-checks the network with an eth_chainId request. Without it, every call of a chain's provider
// waited on one shared eth_chainId sent in the JSON-RPC batch of the call that started it, so one
// stalled call stalled every later call of that chain (exit polls, anti-rug reads, sell reads).
// The RPC's real chain ID is still checked at preflight and boot (src/preflight.ts
// checkRpcChainId asks the RPC with eth_chainId; getNetwork() now returns the configured network).
//
// Every WebSocket provider is built by one creator, ChainWsOwner.build (Phase 24 plan 24-07,
// AUD-ANTIRUG-002, OD-11, D-38, D-01): ethers' WebSocketProvider is given a function that makes the
// socket and attaches an 'error' listener to it before the socket can emit anything. Without that
// listener a refused connect, an unexpected upgrade answer (429, 5xx) or a bad frame makes the ws
// library emit 'error' with no listener, which Node throws as an uncaught exception: the whole
// process exits and every position on every chain loses its exit monitor and anti-rug protection.
// A connection counts as up only once its socket has emitted 'open' (ethers' constructor never
// throws on an unreachable endpoint, so construction proves nothing).
import { createRequire } from 'node:module';
import { ethers, FetchRequest, JsonRpcProvider, Network, WebSocketProvider, Wallet, type WebSocketLike } from 'ethers';
import type WsWebSocket from 'ws';
import { CONFIG } from '../config';
import { boundedGetUrl } from './boundedRequest';
import { readEnvNumber } from './envNumber';
import { logger } from './logger';

const httpProviders = new Map<string, JsonRpcProvider>();
/** The chain ID each cached HTTP provider was built with, by the same key. */
const httpChainIds = new Map<string, number>();
/** One WebSocket owner per chain key (getWsProvider's cache is the owner's current provider). */
const wsOwners = new Map<string, ChainWsOwner>();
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
        const fromHere = createRequire(__filename);
        wsModuleCache = createRequire(fromHere.resolve('ethers'))('ws') as WsModule;
    }
    return wsModuleCache;
}

/** Reconnect backoff (copied from the reconnect loops it replaces): 1 s doubling to 60 s. */
export const WS_RECONNECT_BASE_MS = 1_000;
export const WS_RECONNECT_MAX_MS = 60_000;

/**
 * The delay before reconnect attempt `attempt` (1, 2, ...): 1 s doubling to 60 s, with jitter that
 * only shortens it (to between 80% and 100% of the step), so no attempt is ever later than the old
 * loops' schedule and chains that dropped together do not retry in lockstep.
 */
export function wsReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
    const step = Math.min(WS_RECONNECT_BASE_MS * 2 ** Math.max(0, attempt - 1), WS_RECONNECT_MAX_MS);
    return Math.round(step * (0.8 + 0.2 * random()));
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/**
 * The single per-chain WebSocket owner (D-38, OD-11). It alone builds WebSocket providers for its
 * chain (build, the one creator: an 'error' listener on every socket before its first event) and
 * holds the chain's current provider (getWsProvider returns it).
 *
 * This first step (AUD-ANTIRUG-002) starts no reconnect for a drop: a drop of a provider in use is
 * still handled by the existing reconnect paths (src/bot.ts startDexListener, src/anti-rug/detector.ts
 * handleWsClose), which react to the 'close' that now follows a socket error and build their next
 * provider through build(). The one case no existing path handles is the owner's own first
 * connection failing before it ever opened while nothing else listens for its close (a boot connect
 * refused before any listener is armed); the owner retries that one itself, with the same backoff,
 * so exactly one path acts on any failed socket.
 */
export class ChainWsOwner {
    readonly network: string;
    readonly url: string;
    readonly chainId: number | undefined;
    #current: WebSocketProvider | null = null;
    #currentSocket: WsWebSocket | null = null;
    #up = false;
    #destroyed = false;
    #retryTimer: NodeJS.Timeout | null = null;

    constructor(network: string, url: string, chainId?: number) {
        this.network = network;
        this.url = url;
        this.chainId = chainId;
    }

    /** The chain's current provider (null before the first create and after destroy). */
    get current(): WebSocketProvider | null {
        return this.#current;
    }

    /** True only while the current provider's socket has emitted 'open' and not closed or failed since. */
    isUp(): boolean {
        return this.#up;
    }

    /**
     * The one creator of every WebSocket provider in src/: the socket is made inside the function
     * ethers calls, and its 'error' listener is attached before the socket can emit anything, so a
     * failed connect (refused, an unexpected upgrade answer) or a failed close() of a still-connecting
     * socket is logged here instead of crashing the process; the 'close' that follows reaches the
     * socket's close listeners as for any other drop.
     */
    build(): WebSocketProvider {
        return new ethers.WebSocketProvider(() => {
            const ws = new (wsModule().WebSocket)(this.url);
            ws.on('error', (err: unknown) => this.#onSocketError(ws, err));
            ws.on('open', () => {
                if (ws === this.#currentSocket) this.#up = true;
            });
            ws.on('close', () => {
                if (ws === this.#currentSocket) this.#up = false;
            });
            return ws as unknown as WebSocketLike;
        }, this.chainId);
    }

    /** Build a provider and make it the chain's current one. */
    create(): WebSocketProvider {
        const provider = this.build();
        this.#current = provider;
        this.#currentSocket = socketOf(provider);
        this.#up = false;
        if (this.#currentSocket) this.#watchFirstConnection(provider, this.#currentSocket, 1);
        return provider;
    }

    /** Destroy the current provider (its errors are caught and logged) and forget it. */
    async destroy(): Promise<void> {
        this.#destroyed = true;
        await this.#dropCurrent();
    }

    /** Forget the current provider without marking the owner destroyed (removeWsProvider). */
    async release(): Promise<void> {
        await this.#dropCurrent();
    }

    async #dropCurrent(): Promise<void> {
        if (this.#retryTimer) {
            clearTimeout(this.#retryTimer);
            this.#retryTimer = null;
        }
        const provider = this.#current;
        this.#current = null;
        this.#currentSocket = null;
        this.#up = false;
        if (provider) await destroyQuietly(provider, this.network);
    }

    #onSocketError(ws: WsWebSocket, err: unknown): void {
        if (ws === this.#currentSocket) this.#up = false;
        wsLog.warn({ chain: this.network, err: errText(err), readyState: ws.readyState, op: 'ws.error' }, 'WebSocket error (handled): the connection is down');
    }

    /**
     * The owner's first connection: if its socket closes before it ever opened and nothing but the
     * owner listens for that close, retry with the reconnect backoff until a connection opens.
     */
    #watchFirstConnection(provider: WebSocketProvider, ws: WsWebSocket, attempt: number): void {
        let opened = false;
        ws.on('open', () => {
            opened = true;
        });
        ws.on('close', () => {
            if (opened || this.#destroyed || provider !== this.#current) return;
            // Our own close listeners on this socket: the up-state one (build) and this one.
            if (ws.listenerCount('close') > 2) return;
            const delayMs = wsReconnectDelayMs(attempt);
            wsLog.warn({ chain: this.network, attempt, delayMs, op: 'ws.connect.retry' }, 'WebSocket connection failed before it opened; retrying');
            this.#retryTimer = setTimeout(() => {
                this.#retryTimer = null;
                void this.#retryFirstConnection(provider, attempt + 1);
            }, delayMs);
        });
    }

    async #retryFirstConnection(failed: WebSocketProvider, attempt: number): Promise<void> {
        if (this.#destroyed || failed !== this.#current) return;
        await destroyQuietly(failed, this.network);
        if (this.#destroyed || failed !== this.#current) return;
        const next = this.build();
        this.#current = next;
        this.#currentSocket = socketOf(next);
        this.#up = false;
        if (this.#currentSocket) this.#watchFirstConnection(next, this.#currentSocket, attempt);
    }
}

/** The provider's socket, or null when it has none that emits events (a destroyed provider). */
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

/** The chain's WebSocket owner, created on first use. */
export function getWsOwner(network: string, wsUrl: string, chainId?: number): ChainWsOwner {
    let owner = wsOwners.get(network);
    if (!owner || owner.url !== wsUrl) {
        owner = new ChainWsOwner(network, wsUrl, chainId);
        wsOwners.set(network, owner);
    }
    return owner;
}

/**
 * A new WebSocket provider for the chain, built by the chain owner's creator (the existing
 * reconnect paths call this for their next provider; it does not become the owner's current one).
 */
export function buildWsProvider(network: string, wsUrl: string, chainId?: number): WebSocketProvider {
    return getWsOwner(network, wsUrl, chainId).build();
}

/**
 * Chain IDs of the keys of the legacy single-chain `rpc` table in src/config.ts, which
 * CONFIG.network is validated against at load. A legacy no-argument getProvider() call (pair
 * discovery, the old token-safety helpers) has no chain registry entry, so its chain ID comes from
 * here; a key missing from this map throws naming it.
 */
const LEGACY_NETWORK_CHAIN_IDS: Readonly<Record<string, number>> = { mainnet: 1, sepolia: 11155111, bsc: 56 };

/**
 * Build an HTTP JSON-RPC provider for chain `chainId` whose every request is bounded by
 * RPC_TIMEOUT_MS (see the file header), with a static network: ethers trusts `chainId` and never
 * sends an eth_chainId of its own (AUD-TX-028).
 */
export function buildHttpProvider(url: string, chainId: number): JsonRpcProvider {
    const timeoutMs = readEnvNumber('RPC_TIMEOUT_MS');
    const req = new FetchRequest(url);
    req.timeout = timeoutMs;
    req.getUrlFunc = boundedGetUrl(timeoutMs);
    return new JsonRpcProvider(req, Network.from(chainId), { staticNetwork: true });
}

/**
 * Get or create a cached HTTP JsonRpcProvider for the given network.
 * When called with an explicit rpcUrl (multi-chain path), uses that URL directly.
 * When called without rpcUrl (legacy path), falls back to CONFIG.rpc lookup.
 * `chainId` is the chain registry entry's chain ID; without it (the legacy no-argument callers) the
 * chain ID of a legacy network key is used, and any other key throws, so no provider is ever built
 * without a static network. A cached provider is returned only for the chain ID it was built with.
 */
export function getProvider(network?: string, rpcUrl?: string, chainId?: number): JsonRpcProvider {
    const key = network || CONFIG.network;
    let provider = httpProviders.get(key);
    if (provider) {
        const builtWith = httpChainIds.get(key);
        if (chainId !== undefined && chainId !== builtWith) {
            throw new Error(`getProvider(${key}): chain ID ${chainId} differs from the chain ID ${String(builtWith)} its cached provider was built with`);
        }
        return provider;
    }
    const url = rpcUrl || CONFIG.rpc[key as keyof typeof CONFIG.rpc];
    if (!url) {
        throw new Error(`No RPC URL configured for network: ${key}`);
    }
    const id = chainId ?? (Object.prototype.hasOwnProperty.call(LEGACY_NETWORK_CHAIN_IDS, key) ? LEGACY_NETWORK_CHAIN_IDS[key] : undefined);
    if (id === undefined) {
        throw new Error(
            `No chain ID for network "${key}": pass its chain registry entry's chainId (a call without one knows only the legacy networks ${Object.keys(LEGACY_NETWORK_CHAIN_IDS).join(', ')})`,
        );
    }
    provider = buildHttpProvider(url, id);
    httpProviders.set(key, provider);
    httpChainIds.set(key, id);
    return provider;
}

/**
 * Get or create a cached WebSocketProvider for the given network.
 * Returns null if wsUrl is null/empty (WebSocket not configured for this chain).
 */
export function getWsProvider(network: string, wsUrl: string | null, chainId?: number): WebSocketProvider | null {
    if (!wsUrl) return null;
    const owner = getWsOwner(network, wsUrl, chainId);
    return owner.current ?? owner.create();
}

/**
 * Destroy and remove a cached WebSocket provider (for cleanup/reconnect): the chain owner forgets
 * its current provider, so the next getWsProvider builds a new one.
 */
export function removeWsProvider(network: string): void {
    const owner = wsOwners.get(network);
    if (owner) void owner.release();
}

/**
 * Get a Wallet connected to the HTTP provider for the given network.
 * When called with rpcUrl (multi-chain path), passes it through to getProvider, with the chain ID.
 */
export function getWallet(network?: string, rpcUrl?: string, chainId?: number): Wallet {
    return new ethers.Wallet(CONFIG.walletPrivateKey, getProvider(network, rpcUrl, chainId));
}
