import { ethers } from 'ethers';
import { selectClosedBeforeRowIntents, writeClosedBeforeRowRecords, getBuyIntent, ownIntentHashes } from '../infra/db/index.ts';
import type { BuyIntentRow, ClosedSellRecord, InsertTradeParams } from '../infra/db/index.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import type { ChainContext } from '../chain/index.ts';
import { log } from '../infra/botLog.ts';
import { errText } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { alertOnce, receivedInReceipt, closedBuyRow, sentInReceipt } from './intentCommon.ts';
import { once } from '../infra/timers.ts';

/** Closed-before-row intents whose closed-record writer is running (one per intent). */
const closedWriters = new Set<number>();

interface ClosedRecords {
    buyRow: InsertTradeParams;
    buyGasWei: string | null;
    units: string;
    sells: ClosedSellRecord[];
}

/**
 * Write a closed-before-row position's records (writeClosedBeforeRowRecords, one transaction), at once
 * and then once per block until the trades table accepts them; it stops once the intent has its
 * trade_id or a shutdown began. A failure is logged, and alerted once. Contained (D-01).
 */
export function startClosedRecordWriter(ctx: ChainContext, row: BuyIntentRow, source: () => Promise<ClosedRecords>): void {
    if (closedWriters.has(row.id)) return;
    closedWriters.add(row.id);
    const tick = (): void => {
        void (async () => {
            const now = getBuyIntent.get(row.id);
            if (!now || now.trade_id !== null || isShuttingDown()) return void closedWriters.delete(row.id);
            const rec = await source();
            const tradeId = writeClosedBeforeRowRecords(row.id, rec.buyRow, rec.buyGasWei, rec.units, rec.sells);
            closedWriters.delete(row.id);
            ctx.log.warn(
                { op: 'buy.intent.closed-records-written', intentId: row.id, tradeId, token: row.token, sells: rec.sells.length },
                'The closed records of a position that closed before its trades row was written are written (buy row sold, sell rows linked)',
            );
            alertOnce(
                ctx,
                row.id,
                'closed-written',
                `*[CLOSED POSITION RECORDED]* \`${row.token}\` on ${ctx.chain.name}: the position that closed while its trades could not be written is now recorded (trade ${tradeId}, sold, ${rec.sells.length} sell row(s)).`,
            );
        })().catch((err: unknown) => {
            ctx.log.warn(
                { err, op: 'buy.intent.closed-records-retry', intentId: row.id, token: row.token },
                'The closed records of a closed-before-row position could not be written; retried at the next block',
            );
            alertOnce(
                ctx,
                row.id,
                'closed-write-failed',
                `*[CLOSED POSITION NOT RECORDED YET]* \`${row.token}\` on ${ctx.chain.name}: the position closed, but its trades rows cannot be written yet (${errText(err)}); retried each block.`,
            );
            if (isShuttingDown()) return void closedWriters.delete(row.id);
            once('buy.closed-record-retry', ctx.chain.blockTimeMs ?? 12_000, tick, { unref: true });
        });
    };
    tick();
}

/**
 * Boot (D-12, plan check round 3): every closed-before-row intent with no trade_id gets its closed
 * records written from chain truth: the buy receipt among its recorded hashes and the sell receipts its
 * reason names (the last named sell a full sell, the partials partial sells). Never a pending row.
 */
export function reconcileClosedBeforeRowIntents(contexts: ChainContext[]): void {
    for (const row of selectClosedBeforeRowIntents.all()) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            log.warn(
                { op: 'buy.intent.no-chain', intentId: row.id, chain: row.chain, token: row.token },
                'A closed-before-row buy intent names a chain that is not enabled: left as it is',
            );
            continue;
        }
        log.warn(
            { op: 'buy.intent.closed-before-row.boot', intentId: row.id, token: row.token, reason: row.resolution_reason },
            'A position closed before its trades row was written: writing its closed records from chain truth',
        );
        startClosedRecordWriter(ctx, row, () => closedRecordsFromChain(ctx, row));
    }
}

async function closedRecordsFromChain(ctx: ChainContext, row: BuyIntentRow): Promise<ClosedRecords> {
    const wallet = ctx.wallet.address.toLowerCase();
    let buy: { hash: string; receipt: ethers.TransactionReceipt } | null = null;
    for (const h of ownIntentHashes(row)) {
        const r = await ctx.httpProvider.getTransactionReceipt(h.hash);
        if (r && r.status === 1) {
            buy = { hash: h.hash, receipt: r };
            break;
        }
    }
    if (!buy) throw new Error(`closed-before-row intent ${row.id}: no landed buy receipt among its recorded hashes`);
    const units = receivedInReceipt(buy.receipt, row.token, wallet) ?? 0n;
    const m = /^closed-before-row: (\S+)(?: partials=(\S+))?/.exec(row.resolution_reason ?? '');
    const fullHash = m && m[1] !== 'no-sell' ? m[1] : null;
    const partialHashes = m?.[2] ? m[2].split(',') : [];
    const sells: ClosedSellRecord[] = [];
    for (const [hash, action] of [...partialHashes.map((h) => [h, 'partial_sell'] as const), ...(fullHash ? [[fullHash, 'sell'] as const] : [])]) {
        const r = await ctx.httpProvider.getTransactionReceipt(hash);
        if (!r) throw new Error(`closed-before-row intent ${row.id}: no receipt for its sell ${hash} yet`);
        const decoded = await decodeReceipt(hash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
        sells.push({
            rowId: null,
            row: {
                token: row.token.toLowerCase(),
                chain: ctx.chain.name,
                action,
                txHash: hash,
                block: decoded.blockNumber,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: (sentInReceipt(r, row.token, wallet) ?? 0n).toString(),
                amountOut: decoded.amountOut,
                gasCost: decoded.gasCost,
                priceAtAction: null,
                status: 'sold',
                poolType: row.pool_type ?? 'v2',
                feeTier: row.fee_tier,
                dexName: row.dex_name,
            },
        });
    }
    return {
        buyRow: closedBuyRow(ctx, row, buy.hash, buy.receipt.blockNumber),
        buyGasWei: (buy.receipt.gasUsed * buy.receipt.gasPrice).toString(),
        units: units.toString(),
        sells,
    };
}
