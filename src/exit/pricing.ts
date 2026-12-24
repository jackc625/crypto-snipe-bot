import { readEnvNumber } from '../config/envNumber.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ROUTER_ABI, V3_QUOTER_V2_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { log } from './log.ts';

// ---------------------------------------------------------------------------
// I/O Helpers: Price Query, Sell Execution, Notifications
// ---------------------------------------------------------------------------

/**
 * Query current price for a position. Dispatches to V2 (getAmountsOut) or V3 (QuoterV2).
 * Returns the total WETH wei out for the given raw token amount, as the exact integer the router or quoter
 * answered (plan 24-28 Task 3, AUD-API-029, D-21: was Number(amountOut), a float labeled as wei by its reader).
 * Returns null on error.
 */
export async function queryPrice(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    buyAmountWei: bigint,
): Promise<bigint | null> {
    try {
        if (dex.dexType === 'v3' && feeTier != null) {
            const quoteParams = {
                tokenIn: tokenAddress,
                tokenOut: ctx.chain.wethAddress,
                amountIn: buyAmountWei,
                fee: feeTier,
                sqrtPriceLimitX96: 0n,
            };
            const [amountOut] = await readContract(ctx, {
                address: dex.quoterAddress,
                abi: V3_QUOTER_V2_ABI,
                fn: 'quoteExactInputSingle',
                args: [quoteParams],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            return amountOut;
        } else if (dex.dexType === 'v2') {
            const path = [tokenAddress, ctx.chain.wethAddress];
            const amounts = await readContract(ctx, {
                address: dex.routerAddress,
                abi: ROUTER_ABI,
                fn: 'getAmountsOut',
                args: [buyAmountWei, path],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            return amountOutOf(amounts);
        }
        return null;
    } catch (e) {
        log.debug({ err: e, token: tokenAddress }, 'Price query failed');
        return null;
    }
}

/**
 * The amount out of a two-element getAmountsOut answer (its second element). A shorter answer throws, as converting
 * the missing element did, so the caller's catch takes its failed-quote path (null).
 */
export function amountOutOf(amounts: readonly bigint[]): bigint {
    const out = amounts[1];
    if (out === undefined) throw new TypeError('getAmountsOut answered without an amount out');
    return out;
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30): the price probe's size, one-thousandth of the held raw
 * balance, at least 1 raw unit.
 */
export function probeAmountFor(heldRaw: bigint): bigint {
    const p = heldRaw / 1000n;
    return p > 0n ? p : 1n;
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, OD-36, D-30; review L403@0b6e6a0): the exit monitor's price, in WETH
 * wei per WHOLE token, from one token -> WETH quote of `probeAmountRaw` raw units and the token's
 * `decimals`. Null when the quote fails. A separate function from queryPrice, whose contract ("total
 * WETH wei out for the given raw token amount") the dashboard depends on and which is unchanged; only
 * the exit monitor's entry, current and resume prices use this one.
 */
export async function probePricePerToken(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    probeAmountRaw: bigint,
    decimals: number,
): Promise<number | null> {
    if (probeAmountRaw <= 0n) return null;
    try {
        let amountOut: bigint;
        if (dex.dexType === 'v3' && feeTier != null) {
            const [out] = await readContract(ctx, {
                address: dex.quoterAddress,
                abi: V3_QUOTER_V2_ABI,
                fn: 'quoteExactInputSingle',
                args: [{ tokenIn: tokenAddress, tokenOut: ctx.chain.wethAddress, amountIn: probeAmountRaw, fee: feeTier, sqrtPriceLimitX96: 0n }],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            amountOut = out;
        } else if (dex.dexType === 'v2') {
            const amounts = await readContract(ctx, {
                address: dex.routerAddress,
                abi: ROUTER_ABI,
                fn: 'getAmountsOut',
                args: [probeAmountRaw, [tokenAddress, ctx.chain.wethAddress]],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            amountOut = amountOutOf(amounts);
        } else {
            return null;
        }
        return (Number(amountOut) / Number(probeAmountRaw)) * 10 ** decimals;
    } catch (e) {
        log.debug({ err: e, token: tokenAddress }, 'Price query failed');
        return null;
    }
}

/**
 * Plan 24-17 Task 4 (AUD-EXIT-005, OD-38, D-33): probePricePerToken bounded by RPC_TIMEOUT_MS (label
 * exit.quote); a timeout answers null, logged at warn.
 */
export async function boundedProbePrice(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    feeTier: number | null,
    probe: bigint,
    decimals: number,
    ref: PositionRef,
): Promise<number | null> {
    try {
        return await withTimeout(() => probePricePerToken(ctx, dex, tokenAddress, feeTier, probe, decimals), readEnvNumber('RPC_TIMEOUT_MS'), 'exit.quote');
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.quote.timeout' },
            'Exit price quote timed out (RPC_TIMEOUT_MS): no price this poll',
        );
        return null;
    }
}
