import { insertTradeInTransaction, setBuyGasWei, insertTradeAndLinkIntent } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import type { DexConfig, ChainContext } from '../chain/index.ts';
import { readLpBaseline, persistLpBaseline, type LpBaselineReading } from '../anti-rug/lpBaseline.ts';

/**
 * Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the chain reads a landed buy's
 * one recording transaction needs, made before its trades row is written: the LP baseline of its pair
 * or pool and the buy gas from its receipt. Never throws: a failed read is kept with its error, the row
 * is written without that part, and the caller reports it once the row id exists.
 */
export interface BuyRecordInputs {
    baseline: LpBaselineReading | null;
    baselineErr: unknown;
    gasWei: string | null;
    gasUnrecorded: 'no-receipt' | 'receipt-read-failed' | null;
    gasErr: unknown;
}

export async function readBuyRecordInputs(
    ctx: ChainContext,
    dex: DexConfig,
    pairOrPool: string,
    feeTier: number | null,
    txHash: string,
): Promise<BuyRecordInputs> {
    const inputs: BuyRecordInputs = { baseline: null, baselineErr: null, gasWei: null, gasUnrecorded: null, gasErr: null };
    try {
        inputs.baseline = await readLpBaseline(ctx, dex, pairOrPool, feeTier);
    } catch (err) {
        inputs.baselineErr = err;
    }
    try {
        const receipt = await ctx.httpProvider.getTransactionReceipt(txHash);
        if (!receipt) inputs.gasUnrecorded = 'no-receipt';
        else if (typeof receipt.gasUsed !== 'bigint' || typeof receipt.gasPrice !== 'bigint') throw new Error('the buy receipt carries no gasUsed or gasPrice');
        else inputs.gasWei = (receipt.gasUsed * receipt.gasPrice).toString();
    } catch (err) {
        inputs.gasUnrecorded = 'receipt-read-failed';
        inputs.gasErr = err;
    }
    return inputs;
}

/**
 * The landed buy's one recording transaction (D-12 "the post-buy writes go in one transaction", D-66):
 * the trades row, its intent link (when the buy has an intent row), its buy gas and its LP baseline.
 * Returns the inserted row id, the only id every later link uses (AUD-BUY-020). A refused write writes
 * nothing and throws (the snipe's outcome routine then records the landed buy from chain truth).
 */
export function writeLandedBuy(intentId: number | null, row: InsertTradeParams, inputs: BuyRecordInputs): number {
    const also = (tradeId: number): void => {
        if (inputs.gasWei !== null) setBuyGasWei.run(inputs.gasWei, tradeId);
        if (inputs.baseline) persistLpBaseline(tradeId, inputs.baseline);
    };
    return intentId !== null ? insertTradeAndLinkIntent(intentId, row, also) : insertTradeInTransaction(row, also);
}

/** After that transaction, with the row id known: a part that could not be read is reported. */
export function reportBuyRecordGaps(ctx: ChainContext, tradeId: number, txHash: string, pairOrPool: string, inputs: BuyRecordInputs): void {
    if (inputs.gasUnrecorded === 'no-receipt') {
        ctx.log.warn(
            { tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'no-receipt' },
            'Buy gas not recorded: no receipt for the buy hash; the daily loss counts it as 0',
        );
    } else if (inputs.gasUnrecorded === 'receipt-read-failed') {
        ctx.log.warn(
            { err: inputs.gasErr, tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'receipt-read-failed' },
            'Buy gas not recorded: the receipt read failed; the daily loss counts it as 0',
        );
    }
    if (!inputs.baseline) {
        ctx.log.warn(
            { err: inputs.baselineErr, tradeId, pair: pairOrPool, op: 'antirug.baseline-read-failed' },
            'The LP baseline could not be read before the trades row was written; the arming takes the snapshot once more',
        );
    }
}

/**
 * Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): record what a landed buy
 * paid for gas, gasUsed x effectiveGasPrice of its own receipt, on its trades row (buy_gas_wei), so
 * the daily loss counts it. Called by every landed-buy writer once the row exists and the position is
 * armed (it never delays the arming). It never throws: a receipt that cannot be read leaves
 * buy_gas_wei NULL, which the risk readers count as 0, with a warning (op buy.gas.unrecorded).
 */
export async function recordBuyGas(ctx: ChainContext, tradeId: number, txHash: string): Promise<void> {
    try {
        const receipt = await ctx.httpProvider.getTransactionReceipt(txHash);
        if (!receipt) {
            ctx.log.warn(
                { tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'no-receipt' },
                'Buy gas not recorded: no receipt for the buy hash; the daily loss counts it as 0',
            );
            return;
        }
        setBuyGasWei.run((receipt.gasUsed * receipt.gasPrice).toString(), tradeId);
    } catch (err) {
        ctx.log.warn(
            { err, tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'receipt-read-failed' },
            'Buy gas not recorded: the receipt read failed; the daily loss counts it as 0',
        );
    }
}
