import { ethers, Contract } from 'ethers';
import { V3_POOL_ABI, V3_QUOTER_V2_ABI } from '../infra/abis.ts';
import type { DexConfigV3, ChainContext } from '../chain/index.ts';
import type { MintSocketProvider } from '../infra/providers/socketTypes.ts';
import { clear, once } from '../infra/timers.ts';
import { readContract } from '../infra/contractRead.ts';

// ---------------------------------------------------------------------------
// V3 helper functions (QuoterV2 pricing, liquidity wait, min liquidity check)
// ---------------------------------------------------------------------------

export async function waitForLiquidity(ctx: ChainContext, poolAddress: string, blockNumber: number): Promise<boolean> {
    const pool = new Contract(poolAddress, V3_POOL_ABI, ctx.httpProvider);

    // D-02: Same-block check first -- atomic launch scripts emit PoolCreated + Mint in one block
    try {
        // Plan 28-07 (QUAL-03): getEvent('Mint') is the event `pool.filters.Mint` returned (ethers'
        // filters proxy calls getEvent), so the same log query is sent.
        const mintFilter = pool.getEvent('Mint')();
        const existingMints = await pool.queryFilter(mintFilter, blockNumber, blockNumber);
        if (existingMints.length > 0) {
            ctx.log.info({ pool: poolAddress, block: blockNumber }, 'Mint found in same block as PoolCreated');
            return true;
        }
    } catch (e) {
        ctx.log.warn({ err: e, pool: poolAddress }, 'Error querying same-block Mints, falling through to subscription');
    }

    // D-01: Subscribe + timeout for future Mints (30 seconds)
    // Plan 24-25 Task 3 (AUD-BUY-054, IN-04): the watch is started by watchPoolMints, whose failure is
    // caught here: a watch that cannot start (its WebSocket provider was destroyed, as a reconnect leaves
    // it) drops the pool (no liquidity) instead of rejecting unhandled, which the process backstop would
    // turn into a shutdown of the whole bot. The watch is stopped once, on a Mint or the timeout.
    return new Promise<boolean>((resolve) => {
        let settled = false;
        let stopWatch: (() => void) | null = null;
        const finish = (hasLiquidity: boolean): void => {
            if (settled) return;
            settled = true;
            clear(timeout);
            stopWatch?.(); // Pitfall 7: prevent stale callbacks
            resolve(hasLiquidity);
        };
        const timeout = once('safety.mint-wait', 30_000, () => {
            ctx.log.info({ pool: poolAddress }, 'Mint timeout (30s), dropping opportunity');
            finish(false);
        });

        watchPoolMints(ctx, poolAddress, () => {
            if (settled) return;
            ctx.log.info({ pool: poolAddress }, 'Mint event received, proceeding to snipe');
            finish(true);
        }).then(
            (stop) => {
                if (settled) stop();
                else stopWatch = stop;
            },
            (err: unknown) => {
                if (settled) return;
                ctx.log.warn(
                    { err, pool: poolAddress, op: 'dex.v3.mint-watch.failed' },
                    'The Mint watch could not start (its provider is gone): dropping the opportunity',
                );
                finish(false);
            },
        );
    });
}

/** The V3 pool's Mint event topic (computed at first use). */
let v3MintTopic: string | null = null;
function mintTopic(): string {
    if (v3MintTopic === null) {
        const mint = new ethers.Interface(V3_POOL_ABI).getEvent('Mint');
        if (mint === null) throw new Error('V3_POOL_ABI has no Mint event');
        v3MintTopic = mint.topicHash;
    }
    return v3MintTopic;
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-054, IN-04): start watching `pool` for a Mint, calling `onMint` for each;
 * resolves to the function that stops the watch, and rejects when the watch cannot start.
 * On a WebSocket provider the bot sends the eth_subscribe itself and waits for the node's
 * acknowledgement, as the rug-log subscription does (src/anti-rug/detector.ts subscribeRugLogs): ethers'
 * Contract.on() resolves before the node answers and keeps its eth_subscribe request with no handler,
 * so on a destroyed provider ("provider destroyed; cancelled request") that request rejected unhandled
 * (twice: its stop() chains on it again). A provider without the socket internals (no WebSocket: the
 * HTTP provider's polling listener; a test stub) is watched through Contract.on(), caught.
 */
async function watchPoolMints(ctx: ChainContext, pool: string, onMint: () => void): Promise<() => void> {
    const ws = ctx.wsProvider;
    const sp = ws as unknown as Partial<MintSocketProvider> | null;
    if (ws && sp && typeof sp.send === 'function' && typeof sp._register === 'function') {
        const socket = sp as MintSocketProvider;
        const id = await socket.send('eth_subscribe', ['logs', { address: pool, topics: [mintTopic()] }]);
        if (socket.destroyed) throw new Error('the WebSocket provider was destroyed while the Mint watch subscribed');
        let active = true;
        socket._register(id, {
            _handleMessage: () => {
                if (active) onMint();
            },
        });
        return () => {
            active = false;
            if (!socket.destroyed)
                void Promise.resolve()
                    .then(() => socket.send('eth_unsubscribe', [id]))
                    .catch(() => undefined);
        };
    }
    const contract = new Contract(pool, V3_POOL_ABI, ws || ctx.httpProvider);
    const listener = (): void => {
        onMint();
    };
    await contract.on('Mint', listener);
    return () => {
        void Promise.resolve()
            .then(() => contract.off('Mint', listener))
            .catch((err: unknown) => {
                ctx.log.warn({ err, pool, op: 'dex.v3.mint-watch.stop-failed' }, 'The Mint watch could not be removed');
            });
    };
}

/** A V3 pool the liquidity gate judges: its address, the target token and its DEX (the quoter). */
export interface V3PoolRef {
    address: string;
    token: string;
    dex: DexConfigV3;
}

/** The V3 liquidity gate's verdict: whether it passes, what it measured, and why it refused. */
export interface V3LiquidityVerdict {
    pass: boolean;
    measured: string;
    reason?: string;
}

/**
 * The ONE V3 liquidity gate (plan 24-11 Task 3, AUD-BUY-017, OD-31, D-11): the V3 handler and the
 * Telegram alpha path both call it, so the alpha check and the handler's gate can never drift.
 *
 * Plan 24-11 Task 6 (AUD-BUY-015, OD-30, D-14; UFV-07 agrees, D-49): a real depth check against the
 * per-chain <PREFIX>_MIN_LIQUIDITY (ctx.chain.minLiquidityThreshold), in wei. The measure is the
 * WETH the pool can actually pay a seller of the token, across every tick:
 *   1. QuoterV2 quoteExactOutputSingle(token -> WETH, amount = threshold, no price limit): the token
 *      input that buys exactly the threshold in WETH. With no price limit QuoterV2 requires the
 *      whole output, so a pool that cannot pay the threshold reverts here;
 *   2. quoteExactInputSingle(token -> WETH, amountIn = that input): the WETH that input really
 *      delivers, which must be at least the threshold (a second, independent read of the same depth,
 *      so a quoter that answered a partial fill without reverting cannot pass the gate).
 * The measured depth is step 2's WETH. Any failure (a revert, an RPC error, a zero input) refuses
 * (fail closed). Not used: the pool's in-range liquidity() and slot0 (a narrow position at the
 * current tick inflates in-range liquidity with almost no capital) and "the quoter did not revert"
 * on an exact-input buy quote (UFV-07: a 0.01 WETH pool answered a 0.5 ETH exact-input quote).
 */
export async function v3LiquidityGate(ctx: ChainContext, pool: V3PoolRef, feeTier: number): Promise<V3LiquidityVerdict> {
    const threshold = ethers.parseEther(ctx.chain.minLiquidityThreshold);
    // Plan 28-07 (QUAL-03): both quotes through readContract, role shared (a quoter read).
    const quoter = { address: pool.dex.quoterAddress, abi: V3_QUOTER_V2_ABI, runner: ctx.httpProvider, role: 'shared' } as const;
    const refuse = (measured: string, detail: string): V3LiquidityVerdict => {
        ctx.log.info(
            { op: 'buy.skip.liquidity-v3-depth', token: pool.token, pool: pool.address, feeTier, threshold: threshold.toString(), measured, detail },
            'V3 pool depth below the minimum liquidity',
        );
        return { pass: false, measured, reason: 'liquidity-v3-depth' };
    };
    let tokensIn: bigint;
    try {
        const [amountIn] = await readContract(ctx, {
            ...quoter,
            fn: 'quoteExactOutputSingle',
            args: [{ tokenIn: pool.token, tokenOut: ctx.chain.wethAddress, amount: threshold, fee: feeTier, sqrtPriceLimitX96: 0n }],
        });
        tokensIn = amountIn;
    } catch (err) {
        return refuse('0', `the pool cannot pay ${threshold} wei WETH to a seller: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
    if (tokensIn <= 0n) return refuse('0', 'the exact-output quote answered a zero input');
    let delivered: bigint;
    try {
        const [amountOut] = await readContract(ctx, {
            ...quoter,
            fn: 'quoteExactInputSingle',
            args: [{ tokenIn: pool.token, tokenOut: ctx.chain.wethAddress, amountIn: tokensIn, fee: feeTier, sqrtPriceLimitX96: 0n }],
        });
        delivered = amountOut;
    } catch (err) {
        return refuse('0', `the exact-input re-check failed: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
    if (delivered < threshold) return refuse(delivered.toString(), `${tokensIn} token wei deliver only ${delivered} wei WETH`);
    return { pass: true, measured: delivered.toString() };
}
