// src/api/routes/chains.ts
// Chain status and control routes (DASH-03, D-40, D-41).
// GET /  -- per-chain status with masked RPC URLs and read-only config display.
// POST /:name/stop  -- pauses the chain's DEX factory subscribers (anti-rug and the exit monitors
//                      continue, D-14, D-39).
// POST /:name/start -- re-adds chain to active set and resumes them (onRestart).

import { Router, type Request, type Response } from 'express';
import type { ChainContext } from '../../chain/index.ts';
import { exitConfig } from '../../exit/exitEngine.ts';
import { getRiskLimits } from '../../risk/riskManager.ts';
import { broadcast } from '../../infra/broadcast.ts';
import { logger } from '../../infra/logger.ts';
import { isChainStopped, markChainStarted, markChainStopped } from '../../chain/chainStop.ts';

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

type ChainStatusBuilder = () => Promise<unknown[]>;

async function handleChainStatus(buildChainStatus: ChainStatusBuilder, res: Response): Promise<void> {
    try {
        const chains = await buildChainStatus();
        res.json({ chains });
    } catch (err) {
        log.error({ err }, 'Error fetching chain status');
        res.status(500).json({ error: 'Failed to fetch chain status' });
    }
}

async function handleChainStop(contexts: ChainContext[], buildChainStatus: ChainStatusBuilder, req: Request, res: Response): Promise<void> {
    const name = String(req.params.name).toLowerCase();
    const ctx = contexts.find((c) => c.chain.name.toLowerCase() === name);

    if (!ctx) {
        res.status(404).json({ error: 'Chain not found' });
        return;
    }

    // Phase 24 plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): marking the chain stopped stops its
    // HTTP pollers in the same synchronous step, and from here every buy entry point refuses on it
    // (the claim step, the Telegram routing, and the re-check inside the nonce lock before signing).
    // Plan 24-28 Task 4 (AUD-API-028, IN-39, D-259): the stop is also saved (it survives a restart until Start);
    // a stop that could not be saved still holds in this process and is reported as a warning.
    const stop = markChainStopped(ctx.chain.name);
    if (!stop.changed) {
        res.status(400).json({ error: 'Chain already stopped' });
        return;
    }
    const warnings: string[] = [];
    if (!stop.saved)
        warnings.push(`The stop could not be saved (${stop.error ?? 'unknown error'}): the chain is stopped now, but a restart would start it again`);

    // Phase 24 plan 24-18 (AUD-API-002, OD-51, OD-11, D-39): Stop detaches only the chain's DEX
    // factory subscribers, through the WebSocket owner's serialized pause('dex'): a paused
    // subscriber is never re-attached by a reconnect, and the anti-rug subscriber (kind 'antirug')
    // and every other listener on the shared provider are left alone, so the positions already
    // held keep their rug-log subscription. Never an argument-less remove-all-listeners call on
    // the shared provider: it removed the anti-rug filter too. The provider is not destroyed (D-14).
    // Plan 24-28 Task 4 (AUD-API-028, IN-39): the chain is stopped from the step above whatever the pause does, so
    // a pause that rejects is caught: the reply still says stopped (ok, with the warning) and the status is still
    // broadcast (was: a 500 with the chain already stopped and no broadcast, so the card kept showing running and
    // a retry answered "Chain already stopped").
    if (ctx.wsOwner) {
        try {
            await ctx.wsOwner.pause('dex');
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.log.error({ err, op: 'chain.stop.pause-failed' }, 'Chain stopped (nothing buys on it), but pausing its DEX subscribers failed');
            warnings.push(`The chain is stopped (nothing buys on it), but pausing its DEX listeners failed: ${msg}`);
        }
    }

    ctx.log.info({ warnings }, 'Chain listeners stopped via dashboard');
    res.json({ ok: true, chain: ctx.chain.name, status: 'stopped', ...(warnings.length > 0 ? { warning: warnings.join('; ') } : {}) });

    // D-06, D-07: Broadcast full chain list to all connected sessions.
    // Fire-and-forget so HTTP response is not delayed by async getBlockNumber() calls.
    // Addresses review concern: broadcast failures logged as warnings (not swallowed).
    buildChainStatus()
        .then((chains) => {
            broadcast('chain_status_change', { chains });
        })
        .catch((err: unknown) => {
            log.warn({ err }, 'Failed to broadcast chain status after stop');
        });
}

async function handleChainStart(
    contexts: ChainContext[],
    onRestart: RestartChainListenersCallback | undefined,
    buildChainStatus: ChainStatusBuilder,
    req: Request,
    res: Response,
): Promise<void> {
    const name = String(req.params.name).toLowerCase();
    const ctx = contexts.find((c) => c.chain.name.toLowerCase() === name);

    if (!ctx) {
        res.status(404).json({ error: 'Chain not found' });
        return;
    }

    // Idempotent (D-46): a second Start is refused here, and onRestart attaches nothing twice and
    // starts no second poller. Plan 24-28 Task 4 (AUD-API-028, D-259): the saved stop is deleted first; when it
    // cannot be, Start is refused and the chain stays stopped (here and after a restart).
    const start = markChainStarted(ctx.chain.name);
    if (!start.changed) {
        if (start.error !== undefined) {
            res.status(500).json({ error: `The saved stop could not be cleared (${start.error}); the chain stays stopped` });
            return;
        }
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
                warnings: result.warnings, // D-12: always include warnings array
            });

            // D-06, D-07: Broadcast updated chain status
            buildChainStatus()
                .then((chains) => {
                    broadcast('chain_status_change', { chains });
                })
                .catch((err: unknown) => {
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
            buildChainStatus()
                .then((chains) => {
                    broadcast('chain_status_change', { chains });
                })
                .catch((broadcastErr: unknown) => {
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
        buildChainStatus()
            .then((chains) => {
                broadcast('chain_status_change', { chains });
            })
            .catch((err: unknown) => {
                log.warn({ err }, 'Failed to broadcast chain status after start (no callback)');
            });
    }
}

/**
 * Build chain control routes.
 *
 * The stopped state is src/chainStop.ts (plan 24-18 Task 2, AUD-BUY-011, D-46): the one state every
 * buy entry point reads, so a chain shown stopped buys nothing.
 *
 * @param contexts   -- Array of ChainContext for all enabled chains.
 * @param onRestart  -- Optional callback to re-subscribe factory events after start.
 */
export function chainRoutes(contexts: ChainContext[], onRestart?: RestartChainListenersCallback): Router {
    const router = Router();

    /** Build chain status array -- shared by GET handler and stop/start broadcast (D-08). */
    async function buildChainStatus(): Promise<
        Array<{
            name: string;
            displayName: string;
            status: string;
            wsConnected: boolean;
            snipeParams: Record<string, string>;
            riskLimits: Record<string, string>;
            exitStrategy: Record<string, unknown>;
            connection: Record<string, unknown>;
            dexes: string[];
        }>
    > {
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
    router.get('/', (_req: Request, res: Response) => handleChainStatus(buildChainStatus, res));

    // ── POST /:name/stop ── stop chain listeners (D-12, D-14, D-40) ────
    router.post('/:name/stop', (req: Request, res: Response) => handleChainStop(contexts, buildChainStatus, req, res));

    // ── POST /:name/start ── restart chain listeners (D-12, D-40) ───────
    router.post('/:name/start', (req: Request, res: Response) => handleChainStart(contexts, onRestart, buildChainStatus, req, res));

    return router;
}
