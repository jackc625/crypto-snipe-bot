// src/api/routes/health.ts
// GET /health route factory.
// Unauthenticated endpoint (per D-20) returning chain connectivity,
// position summary, and bot liveness data.
//
// Plan 24-28 Task 2 (AUD-API-026, 24-REVIEW.md IN-36): /health keeps liveness and counts only. The stuck-wallet
// quarantine (wallet, nonce, hash, owner op, reason) and each chain's anti-rug protection state say when the bot
// cannot sell or is unprotected, so they are served only behind the session, at GET /api/health/detail
// (healthDetailRoutes, mounted under the API's auth middleware by src/api/server.ts).

import { Router } from 'express';
import type { ChainContext } from '../../chain/index.ts';
import { getOpenPositionCount } from '../../infra/db/index.ts';
import { getPortfolioExposure, nativeCurrencyOf, pnlEvents } from '../../risk/riskManager.ts';
import { weiToEth } from '../../infra/amounts.ts';
import { readAntiRugHealth } from '../../anti-rug/health.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';
import { getStuckWallets } from '../../infra/concurrency/nonceAuthority.ts';
import { packageVersion } from '../init.ts';

const startTime = Date.now();
// Plan 27-19 (AUD-API-011, D-08): the version is read once by the API init from the repository's
// package.json, found by the repo-root resolver (src/api/init.ts packageVersion), no longer at load from a
// path relative to this module's folder.

/**
 * Create health route handler bound to the given chain contexts.
 * Response shape per D-29; status codes per D-30.
 */
export function healthRoutes(contexts: ChainContext[], getTelegramStatus?: () => { connected: boolean; error: string | null }): Router {
    const router = Router();

    router.get(
        '/',
        asyncHandler(async (_req, res) => {
            const chainResults = await Promise.allSettled(
                contexts.map(async (ctx) => {
                    let connected = false;
                    let latestBlock: number | null = null;
                    try {
                        latestBlock = await ctx.httpProvider.getBlockNumber();
                        connected = true;
                    } catch {
                        connected = false;
                    }
                    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): `antiRug` is the chain's
                    // anti-rug protection state ('connected' only with a live rug-log subscription
                    // for every held position, or a completed HTTP fallback poll; 'armed-no-positions',
                    // 'reconnecting', 'disconnected', 'unprotected', 'starting' otherwise), and
                    // `wsConnected` is whether the chain's WebSocket is open (was: whether a provider
                    // object existed, which said "connected" with no live socket).
                    // AUD-API-026 (IN-36): the chain's anti-rug state is served by GET /api/health/detail only.
                    return {
                        name: ctx.chain.name,
                        displayName: ctx.chain.displayName,
                        connected,
                        latestBlock,
                        wsConnected: ctx.wsOwner ? ctx.wsOwner.isUp() : ctx.wsProvider !== null,
                    };
                }),
            );

            const chains = chainResults.map((r) =>
                r.status === 'fulfilled' ? r.value : { name: 'unknown', displayName: '?', connected: false, latestBlock: null, wsConnected: false },
            );

            const anyDisconnected = chains.some((c) => !c.connected);

            // Position data
            const posResult = getOpenPositionCount.get() as { count: number };
            const exposure = getPortfolioExposure();

            // 24h P&L. Plan 24-28 Task 3 (AUD-API-025, 24-REVIEW.md WR-51): what the sell-side events of the last
            // 24 h realized, each its cost-basis P&L (pnlEvents, as /api/risk/pnl and the daily-loss breaker read it),
            // summed in wei per native currency (AUD-API-027, D-21: ETH and BNB apart). Was getPnL filtered by the
            // BUY's timestamp, which counted every position bought today as a full loss (its cost and buy gas) and
            // left out the positions bought earlier and sold today. Every chain's currency is listed, 0 with no event.
            const oneDayAgoSec = Math.floor((Date.now() - 86_400_000) / 1000);
            const dailyWei = new Map<string, bigint>();
            for (const ctx of contexts) dailyWei.set(nativeCurrencyOf(ctx.chain.name), 0n);
            for (const e of pnlEvents(oneDayAgoSec)) {
                const cur = nativeCurrencyOf(e.chain);
                dailyWei.set(cur, (dailyWei.get(cur) ?? 0n) + e.pnlWei);
            }
            const dailyPnLByCurrency: Record<string, number> = {};
            for (const [cur, wei] of dailyWei) dailyPnLByCurrency[cur] = weiToEth(wei);

            const status = anyDisconnected ? 'degraded' : 'ok';
            const statusCode = anyDisconnected ? 503 : 200;

            // D-19: Telegram connection status
            const telegramStatus = getTelegramStatus ? getTelegramStatus() : { connected: false, error: 'Not configured' };

            res.status(statusCode).json({
                status,
                version: packageVersion(),
                uptime: Math.floor((Date.now() - startTime) / 1000),
                chains,
                // AUD-API-025 and AUD-API-027 (D-21): per native currency (were totalExposure and dailyPnL, ETH and
                // BNB added together).
                positions: {
                    open: posResult.count,
                    totalExposureByCurrency: exposure.byCurrency,
                    dailyPnLByCurrency,
                },
                telegramConnected: telegramStatus.connected, // D-19
                telegramError: telegramStatus.error, // D-19
            });
        }),
    );

    return router;
}

/**
 * Plan 24-28 Task 2 (AUD-API-026, 24-REVIEW.md IN-36): GET /detail, mounted at /api/health behind the session (the
 * API's auth middleware). Each chain's anti-rug protection state and the stuck-wallet quarantine.
 */
export function healthDetailRoutes(contexts: ChainContext[]): Router {
    const router = Router();

    router.get(
        '/detail',
        asyncHandler(async (_req, res) => {
            const chains = await Promise.all(
                contexts.map(async (ctx) => {
                    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): `antiRug` is the chain's anti-rug protection
                    // state ('connected' only with a live rug-log subscription for every held position, or a completed
                    // HTTP fallback poll; 'armed-no-positions', 'reconnecting', 'disconnected', 'unprotected',
                    // 'starting' otherwise).
                    let antiRug: string;
                    try {
                        antiRug = await readAntiRugHealth(ctx.chain.name);
                    } catch {
                        antiRug = 'starting';
                    }
                    return { name: ctx.chain.name, displayName: ctx.chain.displayName, antiRug };
                }),
            );
            res.json({
                chains,
                // Plan 24-12 (AUD-TX-002, D-05; review L289@0b6e6a0): wallets whose lock holder keeps the
                // lock behind a public nonce the fee ceiling blocks from being replaced (the quarantine).
                stuckWallets: getStuckWallets(),
            });
        }),
    );

    return router;
}
