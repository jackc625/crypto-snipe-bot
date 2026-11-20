// src/api/routes/chains.ts
// Chain status and control routes (DASH-03, D-40, D-41).
// GET /  -- per-chain status with masked RPC URLs and read-only config display.
// POST /:name/stop  -- pauses the chain's DEX factory subscribers (anti-rug and the exit monitors
//                      continue, D-14, D-39).
// POST /:name/start -- re-adds chain to active set and resumes them (onRestart).

import { Router, Request, Response } from 'express';
import type { ChainContext } from '../../chainRegistry';
import { exitConfig } from '../../exitEngine';
import { getRiskLimits } from '../../riskManager';
import { broadcast } from '../ws/broadcaster';
import { logger } from '../../utils/logger';
import { isChainStopped, markChainStarted, markChainStopped } from '../../chainStop';

const log = logger.child({ module: 'api:chains' });

/**
 * Extract hostname from URL, masking credentials and path.
 * e.g. "https://eth-mainnet.g.alchemy.com/v2/abc123" -> "eth-mainnet.g.alchemy.com"
 * Per D-41: "masked RPC URL".
 */
export function maskUrl(url: string): string {
    try {
        const parsed = new URL(url);
        return parsed.hostname;
    } catch {
        return '(invalid url)';
    }
}

/** Callback type for restarting chain listeners after a stop (D-12: returns warnings). */
export type RestartChainListenersCallback = (ctx: ChainContext) => Promise<{ warnings: string[] }>;

/**
 * Build chain control routes.
 *
 * The stopped state is src/chainStop.ts (plan 24-18 Task 2, AUD-BUY-011, D-46): the one state every
 * buy entry point reads, so a chain shown stopped buys nothing.
 *
 * @param contexts   -- Array of ChainContext for all enabled chains.
 * @param onRestart  -- Optional callback to re-subscribe factory events after start.
 */
export function chainRoutes(
    contexts: ChainContext[],
    onRestart?: RestartChainListenersCallback,
): Router {
    const router = Router();

    /** Build chain status array -- shared by GET handler and stop/start broadcast (D-08). */
    async function buildChainStatus(): Promise<Array<{
        name: string; displayName: string; status: string; wsConnected: boolean;
        snipeParams: Record<string, string>; riskLimits: Record<string, string>;
        exitStrategy: Record<string, unknown>; connection: Record<string, unknown>;
        dexes: string[];
    }>> {
        const limits = getRiskLimits();
        return Promise.all(
            contexts.map(async (ctx) => {
                const name = ctx.chain.name;
                let status: 'running' | 'stopped' | 'disconnected';
                let blockNumber: number | null = null;

                if (isChainStopped(name)) {
                    status = 'stopped';
                    try {
                        blockNumber = await ctx.httpProvider.getBlockNumber();
                    } catch {
                        // ignore
                    }
                } else {
                    try {
                        blockNumber = await ctx.httpProvider.getBlockNumber();
                        status = 'running';
                    } catch {
                        status = 'disconnected';
                    }
                }

                // Phase 24 plan 24-07 (D-44): whether the chain's WebSocket is open (the owner's
                // socket), not whether a provider object exists.
                const wsConnected = ctx.wsOwner ? ctx.wsOwner.isUp() : ctx.wsProvider !== null;

                return {
                    name,
                    displayName: ctx.chain.displayName,
                    status,
                    wsConnected,
                    snipeParams: {
                        snipeAmount: ctx.chain.snipeAmount,
                        maxCapital: ctx.chain.maxCapital,
                        minLiquidity: ctx.chain.minLiquidityThreshold,
                    },
                    // Phase 24 plan 24-09 Task 2 (AUD-API-003, OD-25, D-20): the limits the risk gate
                    // enforces, asked from the risk manager; text, as the dashboard type reads them.
                    riskLimits: {
                        maxOpenPositions: String(limits.maxOpenPositions),
                        maxTotalExposure: String(limits.maxTotalExposure),
                        dailyLossPct: String(limits.dailyLossPct),
                    },
                    exitStrategy: {
                        trailingStopPct: exitConfig.trailingStopPct,
                        stopLossPct: exitConfig.stopLossPct,
                        partialSellTiers: exitConfig.partialSellTiers,
                        urgencyWindowMs: exitConfig.urgencyWindowMs,
                    },
                    connection: {
                        rpcUrl: maskUrl(ctx.chain.httpRpcUrl),
                        wsUrl: ctx.chain.wsRpcUrl ? maskUrl(ctx.chain.wsRpcUrl) : null,
                        chainId: ctx.chain.chainId,
                        lastBlock: blockNumber,
                    },
                    dexes: ctx.chain.dexes.map((d) => d.name),
                };
            }),
        );
    }

    // ── GET / ── per-chain status with config display ────────────────────
    router.get('/', async (_req: Request, res: Response) => {
        try {
            const chains = await buildChainStatus();
            res.json({ chains });
        } catch (err) {
            log.error({ err }, 'Error fetching chain status');
            res.status(500).json({ error: 'Failed to fetch chain status' });
        }
    });

    // ── POST /:name/stop ── stop chain listeners (D-12, D-14, D-40) ────
    router.post('/:name/stop', async (req: Request, res: Response) => {
        const name = String(req.params.name).toLowerCase();
        const ctx = contexts.find((c) => c.chain.name.toLowerCase() === name);

        if (!ctx) {
            res.status(404).json({ error: 'Chain not found' });
            return;
        }

        // Phase 24 plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): marking the chain stopped stops its
        // HTTP pollers in the same synchronous step, and from here every buy entry point refuses on it
        // (the claim step, the Telegram routing, and the re-check inside the nonce lock before signing).
        if (!markChainStopped(ctx.chain.name)) {
            res.status(400).json({ error: 'Chain already stopped' });
            return;
        }

        // Phase 24 plan 24-18 (AUD-API-002, OD-51, OD-11, D-39): Stop detaches only the chain's DEX
        // factory subscribers, through the WebSocket owner's serialized pause('dex'): a paused
        // subscriber is never re-attached by a reconnect, and the anti-rug subscriber (kind 'antirug')
        // and every other listener on the shared provider are left alone, so the positions already
        // held keep their rug-log subscription. Never an argument-less remove-all-listeners call on
        // the shared provider: it removed the anti-rug filter too. The provider is not destroyed (D-14).
        if (ctx.wsOwner) {
            await ctx.wsOwner.pause('dex');
        }

        ctx.log.info('Chain listeners stopped via dashboard');
        res.json({ ok: true, chain: ctx.chain.name, status: 'stopped' });

        // D-06, D-07: Broadcast full chain list to all connected sessions.
        // Fire-and-forget so HTTP response is not delayed by async getBlockNumber() calls.
        // Addresses review concern: broadcast failures logged as warnings (not swallowed).
        buildChainStatus().then(chains => {
            broadcast('chain_status_change', { chains });
        }).catch(err => {
            log.warn({ err }, 'Failed to broadcast chain status after stop');
        });
    });

    // ── POST /:name/start ── restart chain listeners (D-12, D-40) ───────
    router.post('/:name/start', async (req: Request, res: Response) => {
        const name = String(req.params.name).toLowerCase();
        const ctx = contexts.find((c) => c.chain.name.toLowerCase() === name);

        if (!ctx) {
            res.status(404).json({ error: 'Chain not found' });
            return;
        }

        // Idempotent (D-46): a second Start is refused here, and onRestart attaches nothing twice and
        // starts no second poller.
        if (!markChainStarted(ctx.chain.name)) {
            res.status(400).json({ error: 'Chain is already running' });
            return;
        }

        if (onRestart) {
            try {
                const result = await onRestart(ctx);
                ctx.log.info({ warnings: result.warnings }, 'Chain listeners restarted via dashboard');
                res.json({
                    ok: true,
                    chain: ctx.chain.name,
                    status: 'running',
                    warnings: result.warnings,  // D-12: always include warnings array
                });

                // D-06, D-07: Broadcast updated chain status
                buildChainStatus().then(chains => {
                    broadcast('chain_status_change', { chains });
                }).catch(err => {
                    log.warn({ err }, 'Failed to broadcast chain status after start');
                });
            } catch (err) {
                ctx.log.error({ err }, 'Failed to restart chain listeners');
                // Even on full failure, chain was removed from stopped set
                res.json({
                    ok: true,
                    chain: ctx.chain.name,
                    status: 'running',
                    warnings: [`Full restart failed: ${err instanceof Error ? err.message : String(err)}`],
                });

                // Broadcast even on restart failure -- chain IS removed from stopped set
                buildChainStatus().then(chains => {
                    broadcast('chain_status_change', { chains });
                }).catch(broadcastErr => {
                    log.warn({ err: broadcastErr }, 'Failed to broadcast chain status after failed restart');
                });
            }
        } else {
            ctx.log.info('Chain removed from stopped set via dashboard (no restart callback)');
            res.json({
                ok: true,
                chain: ctx.chain.name,
                status: 'running',
                warnings: ['No restart callback configured. Full listener restart requires bot restart.'],
            });

            // Broadcast updated status
            buildChainStatus().then(chains => {
                broadcast('chain_status_change', { chains });
            }).catch(err => {
                log.warn({ err }, 'Failed to broadcast chain status after start (no callback)');
            });
        }
    });

    return router;
}
