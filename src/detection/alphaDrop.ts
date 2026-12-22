// src/alphaDrop.ts
// Alpha drop handler for both legacy single-chain and multi-chain routing.
// handleAlphaDropForChain discovers which DEX the token is on by querying factories,
// then routes to the appropriate handleNewPairForChain or handleNewV3PoolForChain.

import type { ChainContext, DexConfigV2, DexConfigV3 } from '../chain/index.ts';
import { PAIR_ABI, FACTORY_ABI, V3_FACTORY_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { sendTelegramAlert } from '../infra/notifier.ts';
import { logger } from '../infra/logger.ts';

const log = logger.child({ module: 'alphaDrop' });

// ---------------------------------------------------------------------------
// Multi-chain alpha drop handler (D-16, D-17)
// ---------------------------------------------------------------------------

/**
 * What routing an alpha drop on one chain came to (plan 24-11 Task 2, AUD-BUY-021, OD-31, D-11):
 *   'routed'  a pair or pool was found and its buy handler judged the token (its outcome 'evaluated':
 *             the handler's own gates decide whether it buys);
 *   'skipped-transient' (plan 24-25 Task 6, AUD-BUY-056, 24-REVIEW.md IN-07) a pair or pool was found
 *             but its buy handler decided nothing about the token, because of the bot's own passing
 *             state (the D-13 claim held by another detection, or a risk-gate refusal such as the
 *             cooldown); the address stays retryable on a later message;
 *   'no-pair' no pair or pool on any configured DEX of the chain yet, or only V3 pools below the
 *             minimum liquidity (alpha.v3.liquidity-low, each one logged; plan 24-25 Task 6,
 *             AUD-BUY-052: every fee tier of every DEX is tried before this answer);
 *   'error'   a read or the handler threw (logged and alerted as before).
 * The Telegram listener marks an address processed on a chain only on 'routed'.
 */
export type AlphaRoutingOutcome = 'routed' | 'skipped-transient' | 'no-pair' | 'error';

/**
 * The bot's buy handlers an alpha drop routes to (plan 25-18, CLEAN-03). src/bot.ts passes its own
 * handleNewPairForChain, handleNewV3PoolForChain and v3LiquidityGate in through
 * startTelegramListener (the composition root), so this module never imports the bot, not even
 * for a type: the signatures are declared here structurally, matching the bot's exports.
 */
export interface AlphaDropHandlers {
    /** src/bot.ts handleNewPairForChain: 'evaluated' when its gates judged the token. */
    handleNewPairForChain: (
        ctx: ChainContext,
        dex: DexConfigV2,
        token0: string,
        token1: string,
        pairAddress: string,
    ) => Promise<'evaluated' | 'skipped-transient'>;
    /** src/bot.ts handleNewV3PoolForChain: 'evaluated' when its gates judged the token. */
    handleNewV3PoolForChain: (
        ctx: ChainContext,
        dex: DexConfigV3,
        token0: string,
        token1: string,
        feeTier: number,
        poolAddress: string,
        blockNumber: number,
        liquidity?: 'mint-wait' | 'present',
    ) => Promise<'evaluated' | 'skipped-transient'>;
    /** src/bot.ts v3LiquidityGate: the one V3 liquidity gate (AUD-BUY-017). */
    v3LiquidityGate: (
        ctx: ChainContext,
        pool: { address: string; token: string; dex: DexConfigV3 },
        feeTier: number,
    ) => Promise<{ pass: boolean; measured: string; reason?: string }>;
}

/**
 * Multi-chain alpha drop handler.
 * Discovers which DEX the token is on by querying each factory,
 * then routes to the appropriate handleNewPairForChain or handleNewV3PoolForChain (the bot's,
 * passed in as handlers).
 */
export async function handleAlphaDropForChain(ctx: ChainContext, tokenAddress: string, handlers: AlphaDropHandlers): Promise<AlphaRoutingOutcome> {
    try {
        // Plan 24-25 Task 6 (AUD-BUY-052, 24-REVIEW.md WR-05): a V3 pool below the minimum is recorded
        // and the next fee tier and DEX are tried, so a dust pool at one tier (anyone can create one)
        // cannot hide the token's real pool at another tier or on a later DEX.
        const lowPools: string[] = [];
        // Try each DEX factory to find the pair/pool
        for (const dex of ctx.chain.dexes) {
            if (dex.dexType === 'v2') {
                // Plan 28-06 (QUAL-03): factory and pair reads through readContract (role shared).
                const pairAddress = await readContract(ctx, {
                    address: dex.factoryAddress,
                    abi: FACTORY_ABI,
                    fn: 'getPair',
                    args: [tokenAddress, ctx.chain.wethAddress],
                    runner: ctx.httpProvider,
                    role: 'shared',
                });
                if (pairAddress && pairAddress !== '0x0000000000000000000000000000000000000000') {
                    const pair = { address: pairAddress, abi: PAIR_ABI, args: [], runner: ctx.httpProvider, role: 'shared' } as const;
                    const token0 = await readContract(ctx, { ...pair, fn: 'token0' });
                    const token1 = await readContract(ctx, { ...pair, fn: 'token1' });
                    // The bot's handler, passed in by the bot (plan 25-18): no import of the bot here.
                    const outcome = await handlers.handleNewPairForChain(ctx, dex as DexConfigV2, token0, token1, pairAddress);
                    return outcome === 'evaluated' ? 'routed' : 'skipped-transient';
                }
            }
            // V3: check if pool exists for common fee tiers
            if (dex.dexType === 'v3') {
                for (const feeTier of [500, 3000, 10000]) {
                    const pool = await readContract(ctx, {
                        address: dex.factoryAddress,
                        abi: V3_FACTORY_ABI,
                        fn: 'getPool',
                        args: [tokenAddress, ctx.chain.wethAddress, feeTier],
                        runner: ctx.httpProvider,
                        role: 'shared',
                    });
                    if (pool && pool !== '0x0000000000000000000000000000000000000000') {
                        // Plan 24-11 Task 3 (AUD-BUY-017, OD-31, D-11): an alpha drop names a pool
                        // that may have held liquidity for a long time, so it is judged on its
                        // CURRENT liquidity by the V3 handler's own gate (one function, never a
                        // copy), instead of block 0 and a wait for a new Mint that may never come.
                        const judgedAt = await ctx.httpProvider.getBlockNumber();
                        const verdict = await handlers.v3LiquidityGate(ctx, { address: pool, token: tokenAddress, dex }, feeTier);
                        if (!verdict.pass) {
                            log.info(
                                {
                                    op: 'alpha.v3.liquidity-low',
                                    token: tokenAddress,
                                    chain: ctx.chain.name,
                                    pool,
                                    feeTier,
                                    measured: verdict.measured,
                                    reason: verdict.reason,
                                },
                                'V3 alpha drop skipped: the pool is below the minimum liquidity',
                            );
                            lowPools.push(pool);
                            continue;
                        }
                        const outcome = await handlers.handleNewV3PoolForChain(
                            ctx,
                            dex,
                            tokenAddress,
                            ctx.chain.wethAddress,
                            feeTier,
                            pool,
                            judgedAt,
                            'present',
                        );
                        return outcome === 'evaluated' ? 'routed' : 'skipped-transient';
                    }
                }
            }
        }
        // Not routed: the address stays retryable on a later message.
        if (lowPools.length > 0) {
            await sendTelegramAlert(`${ctx.chain.displayName} V3 alpha drop skipped, pool below min liquidity for \`${tokenAddress}\``);
            return 'no-pair';
        }
        log.warn({ token: tokenAddress, chain: ctx.chain.name }, 'No pair/pool found on any DEX for chain');
        await sendTelegramAlert(`${ctx.chain.displayName} No pair found for \`${tokenAddress}\``);
        return 'no-pair';
    } catch (e) {
        log.error({ err: e, token: tokenAddress, chain: ctx.chain.name }, 'Error in handleAlphaDropForChain');
        await sendTelegramAlert(`${ctx.chain.displayName} Error handling drop for \`${tokenAddress}\``);
        return 'error';
    }
}
