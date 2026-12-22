// src/api/helpers/positions.ts
// Shared helper to build position data with live on-chain prices via queryPrice().
// Used by the positions API route and any other consumer needing enriched position data.

import type { ChainContext } from '../../chain/index.ts';
import { mayBeMissing } from '../../infra/guardReads.ts';
import { getPnL, getExitState } from '../../infra/db/index.ts';
import { queryPrice, exitConfig, lastExitQuote } from '../../exit/exitEngine.ts';
import type { ExitLastQuote, ExitStateRow } from '../../exit/exitEngine.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import { weiToEth } from '../../infra/amounts.ts';
import { storedPositionDex } from '../../chain/positionDex.ts';
import { nativeCurrencyOf } from '../../chain/nativeCurrency.ts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LivePosition {
    tradeId: number | null;
    token: string;
    chain: string;
    /**
     * Plan 24-28 (AUD-API-033, D-21): the chain's native currency ('ETH', 'BNB'), the unit of every amount of this
     * position, so a reader shows each currency on its own (the Overview Total P&L card).
     */
    currency: string;
    entryPrice: number | null;
    currentPrice: number | null;
    priceStale: boolean;
    /**
     * Plan 24-09 Task 11 (AUD-API-016, D-21): the position's total liquidation value in wei (integer
     * text, the live quote of the token amount still held), or null with valueReason saying why.
     * currentPrice is the same value in ETH.
     */
    valueWei: string | null;
    valueReason: 'quote-failed' | 'position-amount-unknown' | null;
    unrealizedPnl: number | null;
    pnl: number;
    buyCost: string | null;
    buyGas: string | null;
    buyTime: number;
    poolType: string;
    feeTier: number | null;
    sellRevenue: number;
    dexName: string | null;
    /**
     * Plan 24-09 (AUD-API-001, D-23): the exit lifecycle from exit_state. A position whose last
     * exit failed while the wallet still holds it stays open (trades.status 'pending') and reads
     * 'exit_failed_held' here, with exitFailureCount its counted failed attempts; null when the
     * position has no exit_state row or no recorded exit failure.
     */
    exitStatus: string | null;
    exitFailureCount: number;
    exitState: {
        highWaterMark: number | null;
        trailingActivated: boolean;
        partialTiersCompleted: number[];
        urgencyStartTs: number;
        urgencyPct: number;
        originalTokenAmount: string;
        volatilitySamples: number[];
    } | null;
}

/**
 * Phase 27 plan 27-21 (AUD-API-012; D-22, AC-37): how the values are taken. The dashboard broadcast sets
 * reuseExitQuotes: a position whose exit monitor priced it within the last two exit-poll intervals is valued at
 * that per-token probe price times the held amount (no quote of its own; the operator accepted that this ignores
 * price impact, display only), and every other position's quote is bounded by RPC_TIMEOUT_MS. Without it (GET
 * /api/positions) every position is quoted exactly as before.
 */
export interface LivePriceOptions {
    reuseExitQuotes?: boolean;
}

/** The value in wei of `held` raw token units at the exit monitor's probe price, as an integer, or null when not finite. */
/**
 * Plan 28-11 (QUAL-01): a stored JSON list of numbers (exit_state's partial_tiers_completed index list and
 * volatility_samples, NOT NULL DEFAULT '[]', written by the bot from number arrays). Anything else throws, so
 * the caller's existing catch shows the empty list, as it does for text that is not JSON.
 */
function numberList(text: string): number[] {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || !parsed.every((v): v is number => typeof v === 'number')) throw new TypeError('not a JSON list of numbers');
    return parsed;
}

function probeValueWei(q: ExitLastQuote, held: bigint): bigint | null {
    const wei = (q.pricePerToken * Number(held)) / 10 ** q.decimals;
    return Number.isFinite(wei) && wei >= 0 ? BigInt(Math.round(wei)) : null;
}

/** Plan 27-21 (D-22): the exit monitor's probe price of trade `tradeId` when it is at most two exit-poll intervals old, else null. */
function freshExitQuote(tradeId: number | null): ExitLastQuote | null {
    if (tradeId === null) return null;
    const q = lastExitQuote(tradeId);
    return q !== null && Date.now() - q.at <= 2 * exitConfig.pollIntervalMs ? q : null;
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

/**
 * Fetch all open positions, enrich each with a live on-chain price via queryPrice(),
 * and compute unrealized P&L. Queries are issued in parallel across all positions.
 *
 * If the held amount is unknown or the quote fails, the value is null with a reason (valueReason) and
 * priceStale = true; there is no fallback value (plan 24-09 Task 11, AUD-API-016). `opts`: see LivePriceOptions.
 */
export async function buildPositionsWithLivePrices(contexts: ChainContext[], opts: LivePriceOptions = {}): Promise<LivePosition[]> {
    // 1. Fetch open trades
    const allTrades = getPnL();
    const openTrades = allTrades.filter((t) => t.buy_status === 'pending');

    // 2. Process each trade in parallel (D-02)
    const positions = await Promise.all(
        openTrades.map(async (trade): Promise<LivePosition> => {
            // 3. Resolve ChainContext per trade (D-04)
            const ctx = contexts.find((c) => c.chain.name === trade.chain);

            // 4. Resolve the position's DEX. Plan 24-28 Task 3 (AUD-API-029, 24-REVIEW.md IN-40, D-37): the DEX its stored
            // dex_name names (storedPositionDex, as every sell resolves it), never the first DEX of its pool type; a row
            // naming none, or a DEX not configured, is not quoted (valueReason 'quote-failed' below), because no sell
            // would use any other DEX for it. Display only: the sell paths report and hold such a position themselves.
            const dex = ctx ? storedPositionDex(ctx, { dex_name: trade.dex_name ?? null, pool_type: trade.pool_type }) : null;

            // 5. Trade ID and exit state. Plan 24-28 Task 3 (AUD-API-024, 24-REVIEW.md WR-47): the position's own buy
            // row id (was: the newest pending buy of the same token on the chain, so two open positions in one token both
            // carried the newer one's id, exit state and status, and Force Sell on the older one posted the other trade).
            const tradeId: number | null = trade.buy_id;

            let exitState: LivePosition['exitState'] = null;
            let exitStatus: string | null = null;
            let exitFailureCount = 0;

            if (mayBeMissing(tradeId) !== null) {
                const row = getExitState.get(tradeId) as (ExitStateRow & { exit_status?: string | null; exit_failure_count?: number }) | undefined;
                if (row) {
                    exitStatus = row.exit_status ?? null;
                    exitFailureCount = row.exit_failure_count ?? 0;
                    let partialTiersCompleted: number[] = [];
                    // Plan 24-17 Task 9 (AUD-EXIT-025, D-36): completed tiers are stored by target value (their
                    // multiples); a pre-upgrade row (tiers_legacy) keeps its index list. The dashboard shows the count.
                    const r14 = row as ExitStateRow & { partial_tiers_completed_targets?: string | null; tiers_legacy?: number };
                    try {
                        partialTiersCompleted =
                            r14.tiers_legacy === 1 || !r14.partial_tiers_completed_targets
                                ? numberList(row.partial_tiers_completed)
                                : (JSON.parse(r14.partial_tiers_completed_targets) as unknown[]).map((t) => Number(t));
                    } catch {
                        /* empty */
                    }

                    let volatilitySamples: number[] = [];
                    try {
                        volatilitySamples = numberList(row.volatility_samples);
                    } catch {
                        /* empty */
                    }

                    const elapsed = Date.now() - row.urgency_start_ts;
                    const urgencyPct = Math.min(1, elapsed / exitConfig.urgencyWindowMs) * 100;

                    exitState = {
                        highWaterMark: row.high_water_mark,
                        trailingActivated: row.trailing_activated === 1,
                        partialTiersCompleted,
                        urgencyStartTs: row.urgency_start_ts,
                        urgencyPct: Math.round(urgencyPct * 100) / 100,
                        originalTokenAmount: row.original_token_amount,
                        volatilitySamples,
                    };
                }
            }

            // 6. Query live price (D-01, D-02). Plan 24-09 Task 11 (AUD-API-016, OD-58, D-21): the quote is of
            // the token amount the position still holds, in token base units: its position_token_units minus
            // the units every linked sell-side row sold (getPnL held_token_units), never a wei value read as
            // tokens and never the whole bought amount after a partial sell. queryPrice's contract stays
            // "total WETH wei out for the given raw token amount", so the result is the position's total
            // liquidation value. There is no fallback: an unknown held amount shows
            // { valueWei: null, valueReason: 'position-amount-unknown' } and a failed quote (including a DEX
            // that cannot be resolved) { valueWei: null, valueReason: 'quote-failed' }, with currentPrice null
            // and priceStale true; never the exit engine's high-water mark.
            // Plan 24-28 Task 3 (AUD-API-029, D-21): the quote is the exact integer wei queryPrice returns; valueWei is
            // that integer as text, and only the ETH figures (currentPrice, unrealizedPnl) are numbers.
            let quotedWei: bigint | null = null;
            let valueReason: LivePosition['valueReason'] = null;
            const held = trade.held_token_units == null ? null : BigInt(trade.held_token_units);
            if (held === null) {
                valueReason = 'position-amount-unknown';
            } else if (held === 0n) {
                quotedWei = 0n;
            } else if (ctx && dex) {
                // Plan 27-21 (AUD-API-012, D-22): the broadcast reuses a fresh exit probe price (no read), and bounds
                // any other quote by RPC_TIMEOUT_MS; a quote that does not answer in time is a failed quote.
                const fresh = opts.reuseExitQuotes ? freshExitQuote(tradeId) : null;
                const reused = fresh !== null ? probeValueWei(fresh, held) : null;
                if (reused !== null) {
                    quotedWei = reused;
                } else {
                    try {
                        const quote = (): Promise<bigint | null> => queryPrice(ctx, dex, trade.token, trade.fee_tier, held);
                        quotedWei = opts.reuseExitQuotes ? await withTimeout(quote, rpcTimeoutMs(), 'dashboard.quote') : await quote();
                    } catch {
                        quotedWei = null; // queryPrice catches its own errors; guard here too (and the broadcast's bound)
                    }
                }
                if (quotedWei === null) valueReason = 'quote-failed';
            } else {
                valueReason = 'quote-failed';
            }
            const priceStale = quotedWei === null;

            // 7. (Plan 24-09 Task 11: the high-water-mark fallback is gone, see step 6.)

            // 8. Unrealized P&L (D-05), only with a live value: the value (wei / 1e18) plus the position's
            // realized P&L so far (getPnL: proceeds - cost - buy gas - sell gas, all in ETH).
            const buyCostEth = trade.buy_cost_wei ? weiToEth(BigInt(trade.buy_cost_wei)) : null;
            const quotedEth = quotedWei !== null ? Number(quotedWei) / 1e18 : null;
            const unrealizedPnl = quotedEth !== null ? quotedEth + trade.realized_pnl : null;

            // 9. Return enriched position
            return {
                tradeId,
                token: trade.token,
                chain: trade.chain,
                currency: nativeCurrencyOf(trade.chain),
                // Phase 21.4: "Entry" is the ETH cost basis — a consistent ETH unit with the
                // liquidation-value currentPrice below. (Previously the engine's internal price
                // reference, which the dashboard mis-rendered as e.g. "4053 ETH" via formatEth.)
                entryPrice: buyCostEth,
                currentPrice: quotedEth,
                priceStale,
                valueWei: quotedWei !== null ? quotedWei.toString() : null,
                valueReason,
                unrealizedPnl,
                pnl: trade.realized_pnl,
                buyCost: trade.buy_cost,
                buyGas: trade.buy_gas,
                buyTime: trade.buy_time,
                poolType: trade.pool_type,
                feeTier: trade.fee_tier,
                sellRevenue: trade.sell_revenue,
                dexName: trade.dex_name ?? null,
                exitStatus,
                exitFailureCount,
                exitState,
            };
        }),
    );

    return positions;
}
