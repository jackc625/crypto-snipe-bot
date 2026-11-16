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
import { ethers, FetchRequest, JsonRpcProvider, Network, WebSocketProvider, Wallet } from 'ethers';
import { CONFIG } from '../config';
import { boundedGetUrl } from './boundedRequest';
import { readEnvNumber } from './envNumber';

const httpProviders = new Map<string, JsonRpcProvider>();
/** The chain ID each cached HTTP provider was built with, by the same key. */
const httpChainIds = new Map<string, number>();
const wsProviders = new Map<string, WebSocketProvider>();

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
    let provider = wsProviders.get(network);
    if (!provider) {
        provider = new ethers.WebSocketProvider(wsUrl, chainId);
        wsProviders.set(network, provider);
    }
    return provider;
}

/**
 * Destroy and remove a cached WebSocket provider (for cleanup/reconnect).
 */
export function removeWsProvider(network: string): void {
    const provider = wsProviders.get(network);
    if (provider) {
        provider.destroy();
        wsProviders.delete(network);
    }
}

/**
 * Get a Wallet connected to the HTTP provider for the given network.
 * When called with rpcUrl (multi-chain path), passes it through to getProvider, with the chain ID.
 */
export function getWallet(network?: string, rpcUrl?: string, chainId?: number): Wallet {
    return new ethers.Wallet(CONFIG.walletPrivateKey, getProvider(network, rpcUrl, chainId));
}
