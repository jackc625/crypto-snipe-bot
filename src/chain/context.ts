import { ethers, WebSocketProvider } from 'ethers';
import { logger } from '../infra/logger.ts';
import { getProvider, getWsOwner, getWsProvider } from '../infra/providers/index.ts';
import type { ChainConfig, ChainContext } from './types.ts';
import { readTextAssumedSet } from '../config/envNumber.ts';

/**
 * Create a ChainContext for a given chain config.
 * Provides HTTP/WS providers, wallet, and a chain-scoped pino logger.
 */
export function createChainContext(chain: ChainConfig): ChainContext {
    const httpProvider = getProvider(chain.name, chain.httpRpcUrl, chain.chainId);
    // The chain's WebSocket owner builds the provider (through its one creator) and alone replaces
    // it; ctx.wsProvider reads the owner's current provider every time (Phase 24 plan 24-07, D-38).
    getWsProvider(chain.name, chain.wsRpcUrl, chain.chainId);
    const wsOwner = chain.wsRpcUrl ? getWsOwner(chain.name, chain.wsRpcUrl, chain.chainId) : null;
    wsOwner?.configure({ blockTimeMs: chain.blockTimeMs, readHead: () => httpProvider.getBlockNumber() });
    const wallet = new ethers.Wallet(readTextAssumedSet('PRIVATE_KEY'), httpProvider);
    const chainLog = logger.child({ chain: chain.name });

    const ctx: ChainContext = {
        chain,
        httpProvider,
        get wsProvider(): WebSocketProvider | null {
            return wsOwner?.current ?? null;
        },
        wallet,
        log: chainLog,
    };
    Object.defineProperty(ctx, 'wsOwner', { value: wsOwner, enumerable: false });
    return ctx;
}
