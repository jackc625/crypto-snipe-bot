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
import { ethers, FetchRequest, JsonRpcProvider, WebSocketProvider, Wallet, type Networkish } from 'ethers';
import { CONFIG } from '../config';
import { boundedGetUrl } from './boundedRequest';
import { readEnvNumber } from './envNumber';

const httpProviders = new Map<string, JsonRpcProvider>();
const wsProviders = new Map<string, WebSocketProvider>();

/**
 * Build an HTTP JSON-RPC provider whose every request is bounded by RPC_TIMEOUT_MS (see the file
 * header). `network` is passed to JsonRpcProvider unchanged (today the callers pass none, so the
 * provider detects it; plan 24-06 adds the static network here for AUD-TX-028).
 */
export function buildHttpProvider(url: string, network?: Networkish): JsonRpcProvider {
    const timeoutMs = readEnvNumber('RPC_TIMEOUT_MS');
    const req = new FetchRequest(url);
    req.timeout = timeoutMs;
    req.getUrlFunc = boundedGetUrl(timeoutMs);
    return new JsonRpcProvider(req, network);
}

/**
 * Get or create a cached HTTP JsonRpcProvider for the given network.
 * When called with an explicit rpcUrl (multi-chain path), uses that URL directly.
 * When called without rpcUrl (legacy path), falls back to CONFIG.rpc lookup.
 */
export function getProvider(network?: string, rpcUrl?: string): JsonRpcProvider {
    const key = network || CONFIG.network;
    let provider = httpProviders.get(key);
    if (!provider) {
        const url = rpcUrl || CONFIG.rpc[key as keyof typeof CONFIG.rpc];
        if (!url) {
            throw new Error(`No RPC URL configured for network: ${key}`);
        }
        provider = buildHttpProvider(url);
        httpProviders.set(key, provider);
    }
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
 * When called with rpcUrl (multi-chain path), passes it through to getProvider.
 */
export function getWallet(network?: string, rpcUrl?: string): Wallet {
    return new ethers.Wallet(CONFIG.walletPrivateKey, getProvider(network, rpcUrl));
}
