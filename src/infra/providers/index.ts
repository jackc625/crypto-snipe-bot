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
//
// The same owner alone reconnects, health-checks and destroys the chain's WebSocket provider, and
// re-attaches its subscribers (the DEX listeners and anti-rug) after every reconnect (Phase 24 plan
// 24-07, AUD-ANTIRUG-001, AUD-BUY-008, AUD-ANTIRUG-008, OD-11, D-38): before it, three reconnect
// loops (two in src/bot.ts per DEX, one in the anti-rug detector) each built their own provider on
// a drop, wrote ctx.wsProvider and never destroyed what they replaced, and a constructed provider
// counted as reconnected, so the failure alerts could never fire. ctx.wsProvider is now a getter
// for the owner's current provider (src/chainRegistry.ts createChainContext).
import { ethers, FetchRequest, JsonRpcProvider, Network, WebSocketProvider, Wallet } from 'ethers';
// Phase 27 plan 27-17 (AC-28, OD-63): the boot's settings validation runs when this module loads, as
// it did through the legacy CONFIG module this import replaces (every module that reached that module
// reaches this one or the orchestrator, which imports it too).
import '../../config/requiredEnv.ts';
import { boundedGetUrl } from '../boundedRequest.ts';
import { readEnvNumber, readEnvText, readTextAssumedSet, resolveEthRpcUrl } from '../../config/envNumber.ts';
import { ChainWsOwner } from './wsOwner.ts';
export { wsReconnectDelayMs, ChainWsOwner } from './wsOwner.ts';
export type { WsLifecycleEvent, WsSubscriber } from './wsOwner.ts';

const httpProviders = new Map<string, JsonRpcProvider>();
/** The chain ID each cached HTTP provider was built with, by the same key. */
const httpChainIds = new Map<string, number>();
/** One WebSocket owner per chain key (getWsProvider's cache is the owner's current provider). */
const wsOwners = new Map<string, ChainWsOwner>();

/** The chain's WebSocket owner, created on first use. */
export function getWsOwner(network: string, wsUrl: string, chainId?: number): ChainWsOwner {
    let owner = wsOwners.get(network);
    if (!owner || owner.url !== wsUrl || owner.destroyed) {
        owner = new ChainWsOwner(network, wsUrl, chainId);
        wsOwners.set(network, owner);
    }
    return owner;
}

/**
 * Phase 27 plan 27-17 (AC-28, OD-63): the legacy CONFIG's provider fields, read through the config
 * readers when this module loads (the legacy CONFIG read them when it loaded, as this module's
 * import): the legacy network key (NETWORK, default sepolia, lowercased; the boot's schema validation
 * refuses any other than sepolia, mainnet and bsc, the check the legacy module made), its RPC URL table
 * (eth through the one resolver, ETH_RPC_URL or its alias ALCHEMY_URL) and the wallet key (an earlier
 * check, the boot's presence check, required it).
 */
const legacyNetwork = (readEnvText('NETWORK') || 'sepolia').toLowerCase();
const legacyRpc: Readonly<Record<string, string | undefined>> = {
    sepolia: resolveEthRpcUrl(),
    mainnet: resolveEthRpcUrl(),
    bsc: readEnvText('BSC_RPC_URL') || 'https://bsc-dataseed.binance.org/',
};
const walletPrivateKey = readTextAssumedSet('PRIVATE_KEY');

/**
 * Chain IDs of the keys of the legacy single-chain `rpc` table (legacyRpc above), which the legacy
 * network key is validated against at boot. A legacy no-argument getProvider() call has no chain
 * registry entry, so its chain ID comes from here; a key missing from this map throws naming it. No
 * production caller uses the legacy form any more (pair discovery and the old token-safety helpers
 * were deleted in 25-14; bot.ts, chainRegistry.ts and scripts/preflight.ts pass all three
 * arguments); only test/unit/provider.test.ts reaches it (25-REVIEW IN-05).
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
 * When called without rpcUrl (the legacy path; no production caller since 25-14), falls back to
 * the legacy RPC table (legacyRpc).
 * `chainId` is the chain registry entry's chain ID; without it (the legacy no-argument callers) the
 * chain ID of a legacy network key is used, and any other key throws, so no provider is ever built
 * without a static network. A cached provider is returned only for the chain ID it was built with.
 */
export function getProvider(network?: string, rpcUrl?: string, chainId?: number): JsonRpcProvider {
    const key = network || legacyNetwork;
    let provider = httpProviders.get(key);
    if (provider) {
        const builtWith = httpChainIds.get(key);
        if (chainId !== undefined && chainId !== builtWith) {
            throw new Error(`getProvider(${key}): chain ID ${chainId} differs from the chain ID ${String(builtWith)} its cached provider was built with`);
        }
        return provider;
    }
    const url = rpcUrl || (Object.prototype.hasOwnProperty.call(legacyRpc, key) ? legacyRpc[key] : undefined);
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
 * The chain owner's current WebSocket provider, built through the owner's creator on first use
 * (createChainContext at boot). Returns null if wsUrl is null/empty (WebSocket not configured for
 * this chain).
 */
export function getWsProvider(network: string, wsUrl: string | null, chainId?: number): WebSocketProvider | null {
    if (!wsUrl) return null;
    const owner = getWsOwner(network, wsUrl, chainId);
    return owner.current ?? owner.create();
}

/**
 * Get a Wallet connected to the HTTP provider for the given network.
 * When called with rpcUrl (multi-chain path), passes it through to getProvider, with the chain ID.
 */
export function getWallet(network?: string, rpcUrl?: string, chainId?: number): Wallet {
    return new ethers.Wallet(walletPrivateKey, getProvider(network, rpcUrl, chainId));
}
