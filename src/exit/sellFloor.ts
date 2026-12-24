import { ROUTINE_SLIPPAGE_PERCENT, readEnvNumber } from '../config/envNumber.ts';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import { ROUTER_ABI, V3_QUOTER_V2_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';
import { type FullSellReason, emergencySlippagePct, fallbackSlippagePct } from './sellPolicy.ts';
import { liveExitStates } from './liveState.ts';
import { amountOutOf } from './pricing.ts';

/** What a sell quote needs to know about the position it sells. */
export interface SellQuotePosition {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    ref: PositionRef;
    /** The measured sell tax in bps; when absent, the position's live exit state is read. */
    sellTaxBps?: number;
}

/** Positions whose assumed (maximum) sell tax was logged: once per position. */
const sellTaxAssumedLogged = new Set<string>();

export function floorStateKey(chainName: string, ref: PositionRef): string {
    return `${chainName}:${positionKey(ref)}`;
}

/**
 * The sell tax a V2 floor is computed net of: the position's measured tax (the buy's honeypot
 * verdict, carried on its exit state), or, for a position with none, the chain's
 * <PREFIX>_MAX_SELL_TAX_BPS (the most the buy gate allowed), logged once per position.
 */
function floorSellTaxBps(ctx: ChainContext, position: SellQuotePosition): number {
    const measured = position.sellTaxBps ?? liveExitStates.get(positionKey(position.ref))?.sellTaxBps;
    if (measured !== undefined && Number.isInteger(measured) && measured >= 0 && measured < 10_000) return measured;
    const assumed = ctx.chain.honeypotChecker.maxSellTaxBps;
    const key = floorStateKey(ctx.chain.name, position.ref);
    if (!sellTaxAssumedLogged.has(key)) {
        sellTaxAssumedLogged.add(key);
        ctx.log.warn(
            {
                token: position.tokenAddress,
                ...positionLogFields(position.ref),
                assumedSellTaxBps: assumed,
                measured: measured ?? null,
                op: 'exit.sell-tax.assumed-max',
            },
            'No measured sell tax for this position: its V2 sell floor is computed net of the chain maximum sell tax the buy gate allowed',
        );
    }
    return assumed;
}

/**
 * Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28; review L379@0b6e6a0): the ONE quote every sell floor
 * is derived from (24-18's Emergency Sell All floor included), for `amount` of the position's token.
 * V2: getAmountsOut of the amount the pair actually receives, amount x (10000 - sell tax bps) / 10000
 * rounded down, because a reserve quote of the gross amount overstates what a fee-on-transfer sell
 * pays; the tax is the position's measured one or the chain maximum (floorSellTaxBps); for an untaxed
 * token the net amount is the gross one. V3 (taxed tokens are refused at buy, D-34): QuoterV2
 * quoteExactInputSingle of the gross amount. Never above the gross quote (getAmountsOut grows with its
 * input). Returns null when the quote fails, is 0, or the amount is not positive.
 */
export async function sellQuoteForFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<bigint | null> {
    if (amount <= 0n) return null;
    const { dex, tokenAddress, feeTier } = position;
    try {
        let out: bigint;
        if (dex.dexType === 'v3' && feeTier != null) {
            const [amountOut] = await readContract(ctx, {
                address: dex.quoterAddress,
                abi: V3_QUOTER_V2_ABI,
                fn: 'quoteExactInputSingle',
                args: [{ tokenIn: tokenAddress, tokenOut: ctx.chain.wethAddress, amountIn: amount, fee: feeTier, sqrtPriceLimitX96: 0n }],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            out = amountOut;
        } else if (dex.dexType === 'v2') {
            const taxBps = floorSellTaxBps(ctx, position);
            const net = (amount * BigInt(10_000 - taxBps)) / 10_000n;
            if (net <= 0n) return null;
            const amounts = await readContract(ctx, {
                address: dex.routerAddress,
                abi: ROUTER_ABI,
                fn: 'getAmountsOut',
                args: [net, [tokenAddress, ctx.chain.wethAddress]],
                runner: ctx.httpProvider,
                role: 'shared',
            });
            out = amountOutOf(amounts);
        } else {
            return null;
        }
        return out > 0n ? out : null;
    } catch (err) {
        ctx.log.warn({ err, token: tokenAddress, amount: amount.toString(), op: 'exit.sell-quote.failed' }, 'The sell quote for the amount being sold failed');
        return null;
    }
}

/** The routine exit slippage percent: 5 (ROUTINE_SLIPPAGE_PERCENT, the legacy CONFIG.slippagePercent; plan 27-17). */
function routineExitSlippagePct(): number {
    return ROUTINE_SLIPPAGE_PERCENT;
}

export type RoutineFloor = { ok: true; quote: bigint; floor: bigint; slippageBps: number } | { ok: false; cause: string };

/**
 * A routine sell's floor for `amount`: floorFromQuote(sellQuoteForFloor(amount), the routine exit
 * slippage in bps), rounded down, never above the quote (AC-36, AC-37). `ok: false` (with its cause)
 * when there is no usable quote or floorFromQuote refuses: then nothing may be sent.
 * Exported for the fork replay (Plan 24-16 Task 7), unchanged.
 */
export async function routineSellFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<RoutineFloor> {
    const quote = await sellQuoteForFloor(ctx, position, amount);
    if (quote === null) return { ok: false, cause: 'the sell quote for the amount being sold failed or was 0' };
    try {
        const slippageBps = pctToBps(routineExitSlippagePct());
        return { ok: true, quote, floor: floorFromQuote(quote, slippageBps), slippageBps };
    } catch (e) {
        if (e instanceof FloorRefused) return { ok: false, cause: e.message };
        throw e;
    }
}

/**
 * Plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): Emergency Sell All's floor for `amount`: floorFromQuote of the
 * same net-of-tax sell quote the routine floor uses (sellQuoteForFloor), at MEV_SELL_ANTIRUG_SLIPPAGE_PCT in
 * bps (15% by default). `ok: false` when there is no usable quote: nothing is signed (never a 0 floor).
 */
export async function emergencySellFloor(ctx: ChainContext, position: SellQuotePosition, amount: bigint): Promise<RoutineFloor> {
    const quote = await sellQuoteForFloor(ctx, position, amount);
    if (quote === null) return { ok: false, cause: 'the sell quote for the amount being sold failed or was 0' };
    try {
        // Plan 24-27 (AUD-EXIT-045, D-48): the same percent as the Emergency public fallback.
        const slippageBps = pctToBps(emergencySlippagePct());
        return { ok: true, quote, floor: floorFromQuote(quote, slippageBps), slippageBps };
    } catch (e) {
        if (e instanceof FloorRefused) return { ok: false, cause: e.message };
        throw e;
    }
}

/** Consecutive exit polls of a position whose routine sell had no usable floor (keyed chain:position). */
const noFloorStreaks = new Map<string, number>();

function nullQuoteAlertCount(): number {
    return readEnvNumber('EXIT_NULL_QUOTE_ALERT_COUNT');
}

/**
 * A routine sell of `ref` was not sent for want of a floor (D-28). Logs every such poll
 * (op exit.sell.no-floor); alerts once on the first poll of a streak, never per poll, and once more
 * when the streak reaches EXIT_NULL_QUOTE_ALERT_COUNT (op exit.sell-quote.null-streak). Signs nothing,
 * counts no failure and never pauses routine exits: the caller returns and the next poll retries.
 */
export async function routineSellNotSent(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    reason: FullSellReason | 'partial-sell',
    amount: bigint,
    cause: string,
): Promise<void> {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = (noFloorStreaks.get(key) ?? 0) + 1;
    noFloorStreaks.set(key, streak);
    const threshold = nullQuoteAlertCount();
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), reason, amountIn: amount.toString(), cause, streak, op: 'exit.sell.no-floor' },
        'Routine sell NOT sent: no usable floor (a routine sell never uses a 0 floor, D-28); the exit is evaluated again on the next poll',
    );
    if (streak === 1) {
        alertNoWait(
            ctx,
            `*[EXIT NOT SENT]* \`${tokenAddress}\` (${reason}): sell not sent: ${cause}; a routine sell never uses a 0 floor (D-28); ` +
                `retrying every poll; only anti-rug may sell at 0 (anti-rug is ${ctx.chain.antiRug.liveExecute ? 'live' : 'dry-run'} on ${ctx.chain.name})`,
        );
    }
    if (streak === threshold) {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), reason, streak, threshold, op: 'exit.sell-quote.null-streak' },
            'No usable sell quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit polls: the routine sell is still not sent',
        );
        alertNoWait(
            ctx,
            `*[EXIT SELL QUOTE]* \`${tokenAddress}\` (${reason}): ${streak} consecutive exit polls without a usable sell quote (EXIT_NULL_QUOTE_ALERT_COUNT ${threshold}). ` +
                `The sell is still not sent and is retried every poll; a routine sell never uses a 0 floor (D-28). Check the chain RPC and the token's pool.`,
        );
    }
}

/**
 * Plan 24-17 Task 1 (AUD-EXIT-002, OD-35, D-29): consecutive null PRICE PROBE quotes of a position (its
 * entry quote at arming included), keyed chain:position. Separate from the sell-quote streak above
 * (D-28); both alert at EXIT_NULL_QUOTE_ALERT_COUNT.
 */
const probeNullStreaks = new Map<string, number>();

/**
 * The position's price probe returned no quote. Counts the streak; when it reaches
 * EXIT_NULL_QUOTE_ALERT_COUNT, logs op exit.quote.null-streak and sends ONE alert (not one per poll).
 * The monitor stays armed either way (D-29).
 */
export async function probeQuoteNull(ctx: ChainContext, tokenAddress: string, ref: PositionRef, baselined: boolean): Promise<void> {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = (probeNullStreaks.get(key) ?? 0) + 1;
    probeNullStreaks.set(key, streak);
    const threshold = nullQuoteAlertCount();
    ctx.log.debug({ token: tokenAddress, ...positionLogFields(ref), streak, baselined, op: 'exit.quote.null' }, 'Price query returned null, skipping cycle');
    if (streak !== threshold) return;
    ctx.log.error(
        { token: tokenAddress, ...positionLogFields(ref), streak, threshold, baselined, op: 'exit.quote.null-streak' },
        'No price quote for EXIT_NULL_QUOTE_ALERT_COUNT consecutive exit polls',
    );
    alertNoWait(
        ctx,
        `*[EXIT PRICE]* \`${tokenAddress}\` on ${ctx.chain.name}: ${streak} consecutive exit polls without a price quote (EXIT_NULL_QUOTE_ALERT_COUNT ${threshold}). ` +
            (baselined
                ? "Stop-loss, trailing and partial take-profit cannot trigger until a quote succeeds; the monitor stays armed. Check the chain RPC and the token's pool."
                : "The position has NO price baseline yet, so stop-loss, trailing and partial take-profit are not active until a quote succeeds; the monitor stays armed and the 30-minute exit counts from the buy. Check the chain RPC and the token's pool."),
    );
}

/** A price probe quote succeeded: the null-probe streak ends (logged when one was running). */
export function probeQuoteOk(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = probeNullStreaks.get(key);
    if (streak === undefined) return;
    probeNullStreaks.delete(key);
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), afterPolls: streak, op: 'exit.quote.recovered' },
        'A price quote again: the null-quote streak is reset',
    );
}

/** A usable sell quote ends the position's no-floor streak (logged when one was running). */
export function sellQuoteUsable(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    const key = floorStateKey(ctx.chain.name, ref);
    const streak = noFloorStreaks.get(key);
    if (streak === undefined) return;
    noFloorStreaks.delete(key);
    ctx.log.info(
        { token: tokenAddress, ...positionLogFields(ref), afterPolls: streak, op: 'exit.sell-quote.recovered' },
        'A usable sell quote again: the no-floor streak is reset',
    );
}

/** Forget a position's floor state when its monitoring is torn down. */
export function forgetFloorState(chainName: string, ref: PositionRef): void {
    const key = floorStateKey(chainName, ref);
    noFloorStreaks.delete(key);
    probeNullStreaks.delete(key);
    sellTaxAssumedLogged.delete(key);
}

/**
 * Plan 24-27 Task 5 (AUD-EXIT-037, WR-12): a routine public fallback whose exit an anti-rug exit of the same token
 * promoted after the fallback began (the ticket's promotion; `reason` is the call-time one) becomes an anti-rug sell
 * in its swap body: the floor is taken again from a fresh quote at the anti-rug slippage when that is wider. Returns
 * the new floor and slippage, or null when nothing changes (not promoted, already anti-rug, no wider slippage). A
 * failed requote keeps the routine floor (a usable floor; the sell still goes, on the anti-rug leg), logged.
 */
export async function adoptFallbackUpgrade(
    ctx: ChainContext,
    o: { reason: FullSellReason; ticket?: NonceLockTicket; tokenAddress: string; ref: PositionRef; slippagePct: number },
    floorAt: (pct: number) => Promise<{ ok: true; quote: bigint; floor: bigint } | { ok: false; cause: string }>,
): Promise<{ floor: bigint; slippagePct: number } | null> {
    if (o.reason === 'anti-rug' || o.ticket?.promoted !== true) return null;
    const antiRugPct = fallbackSlippagePct('anti-rug');
    if (antiRugPct <= o.slippagePct) return null;
    const g = await floorAt(antiRugPct);
    if (!g.ok) {
        ctx.log.warn(
            { token: o.tokenAddress, ...positionLogFields(o.ref), from: o.reason, cause: g.cause, op: 'exit.fallback.public.upgrade-requote-failed' },
            'Public fallback upgraded to anti-rug, but its requote at the anti-rug slippage failed: the routine floor is kept',
        );
        return null;
    }
    ctx.log.warn(
        {
            token: o.tokenAddress,
            ...positionLogFields(o.ref),
            from: o.reason,
            quote: g.quote.toString(),
            minOut: g.floor.toString(),
            slippagePct: antiRugPct,
            op: 'exit.fallback.public.upgraded',
        },
        'Public fallback upgraded to anti-rug by an anti-rug exit of the same token: anti-rug floor and leg',
    );
    return { floor: g.floor, slippagePct: antiRugPct };
}
