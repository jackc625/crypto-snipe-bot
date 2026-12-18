import { formatUnits } from 'ethers';
import { capFeeToCeiling, type FeeBid, type FeeMarket, type ReconcileLogger } from './mev/reconciliation.ts';
import type { SettleContext } from './settleTakeover.ts';
import { bounded } from './txSettle.steps.ts';

export function gwei(x: bigint): string {
    return formatUnits(x, 'gwei');
}

export function bidText(b: FeeBid): string {
    return 'gasPrice' in b ? `gasPrice ${gwei(b.gasPrice)} gwei` : `maxFee ${gwei(b.maxFeePerGas)} gwei, tip ${gwei(b.maxPriorityFeePerGas)} gwei`;
}

/** AUD-TX-041: each fee field the higher of the two bids (one fee market; a mixed pair keeps `b`). */
export function higherBid(a: FeeBid, b: FeeBid): FeeBid {
    if ('gasPrice' in a && 'gasPrice' in b) return { gasPrice: a.gasPrice > b.gasPrice ? a.gasPrice : b.gasPrice };
    if (!('gasPrice' in a) && !('gasPrice' in b)) {
        return {
            maxFeePerGas: a.maxFeePerGas > b.maxFeePerGas ? a.maxFeePerGas : b.maxFeePerGas,
            maxPriorityFeePerGas: a.maxPriorityFeePerGas > b.maxPriorityFeePerGas ? a.maxPriorityFeePerGas : b.maxPriorityFeePerGas,
        };
    }
    return b;
}

/** The node's own error text of a failed RPC call (ethers keeps it under info.error), else the error's message. */
export function nodeErrorText(err: unknown): string {
    const e = err as { info?: { error?: { message?: unknown } }; error?: { message?: unknown }; shortMessage?: unknown; message?: unknown } | null;
    const text = e?.info?.error?.message ?? e?.error?.message ?? e?.shortMessage ?? e?.message;
    return typeof text === 'string' && text !== '' ? text : String(err);
}

/** The bid this settle would sign now with no previous one, capped by the leg's total ceiling. */
export async function marketBid(ctx: SettleContext, sink: ReconcileLogger, market: FeeMarket, ceilingWei: bigint): Promise<FeeBid | undefined> {
    if (market.kind === 'legacy') return capFeeToCeiling({ gasPrice: market.gasPriceWei }, ceilingWei);
    const feeData = await bounded(sink, 'fee data', () => ctx.httpProvider.getFeeData());
    if (feeData === undefined) return undefined;
    const tip = feeData.maxPriorityFeePerGas ?? 0n;
    return capFeeToCeiling({ maxFeePerGas: 2n * market.baseFeeWei + tip, maxPriorityFeePerGas: tip }, ceilingWei);
}
