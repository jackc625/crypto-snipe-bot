import type { IntentSignedHash, BuyIntentRow } from '../infra/db/index.ts';
import { resolveBuyIntent, resolveHeldIntentLanded } from '../infra/db/index.ts';
import type { ChainContext } from '../chain/index.ts';
import { type IntentDecision, alertOnce, receivedInReceipt } from './intentCommon.ts';
import { recordLandedIntent } from './intentArm.ts';

export async function receiptDecision(
    ctx: ChainContext,
    row: BuyIntentRow,
    live: boolean,
    wallet: string,
    signed: { hashes: IntentSignedHash[]; takeovers: IntentSignedHash[]; cancels: IntentSignedHash[] },
): Promise<IntentDecision | null> {
    const { hashes, takeovers, cancels } = signed;
    for (const h of hashes) {
        const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
        if (!receipt) continue;
        if (receipt.status === 1) {
            const received = receivedInReceipt(receipt, row.token, wallet);
            if (row.state === 'held-receipt-pending' && row.trade_id !== null) {
                resolveHeldIntentLanded.run(row.id, null);
                ctx.log.info(
                    {
                        op: 'buy.intent.receipt-confirmed',
                        intentId: row.id,
                        tradeId: row.trade_id,
                        hash: h.hash,
                        block: receipt.blockNumber,
                        received: received?.toString() ?? null,
                    },
                    'The held buy now has its receipt: intent resolved landed (the position was already tracked)',
                );
                return { kind: 'resolved', state: 'landed' };
            }
            return await recordLandedIntent(ctx, row, { hash: h.hash, block: receipt.blockNumber, held: false, received, balance: null }, live);
        }
        resolveBuyIntent.run({ id: row.id, state: 'reverted', reason: `reverted: ${h.hash}` });
        ctx.log.warn(
            { op: 'buy.intent.reverted', intentId: row.id, token: row.token, hash: h.hash, block: receipt.blockNumber },
            'The buy reverted on-chain: intent resolved reverted',
        );
        alertOnce(
            ctx,
            row.id,
            'reverted',
            `*[BUY REVERTED]* \`${row.token}\` on ${ctx.chain.name}: the buy ${h.hash} was mined with status 0 (reverted); nothing was bought.`,
        );
        return { kind: 'resolved', state: 'reverted' };
    }
    // Plan 24-12 Task 10 (D-57 durability): a receipt (any status) for an anti-rug transaction that
    // took the buy's settling nonce over, with none for the buy's own hashes: nothing of the buy
    // executed. Resolved not-landed (preempted-by-antirug), never a trades row from that receipt and
    // never landed-not-ours. Live and at boot (reconcileBuyIntents) alike.
    for (const t of takeovers) {
        const receipt = await ctx.httpProvider.getTransactionReceipt(t.hash);
        if (!receipt) continue;
        resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `preempted-by-antirug: ${t.hash}` });
        ctx.log.info(
            {
                op: 'buy.intent.preempted-by-antirug',
                intentId: row.id,
                token: row.token,
                nonce: row.nonce,
                takeoverHash: t.hash,
                takenBy: t.takeover?.by ?? null,
                block: receipt.blockNumber,
            },
            "An anti-rug sell took the buy's nonce over: intent resolved not-landed, nothing was bought",
        );
        return { kind: 'resolved', state: 'not-landed' };
    }
    // Plan 24-30 Task 2 (AUD-TX-052, D-600): a receipt (any status) of the bloXroute nonce cancel's own
    // 0-value transfer, with none for the buy's own hashes or a takeover: the buy's nonce was cancelled and
    // nothing was bought. Resolved not-landed (cancelled), never a trades row from that receipt.
    for (const c of cancels) {
        const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
        if (!receipt) continue;
        resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `cancelled: ${c.hash}` });
        ctx.log.info(
            { op: 'buy.intent.cancelled', intentId: row.id, token: row.token, nonce: row.nonce, cancelHash: c.hash, block: receipt.blockNumber },
            "The buy's nonce was cancelled by the bot's own 0-value transfer: intent resolved not-landed, nothing was bought",
        );
        return { kind: 'resolved', state: 'not-landed' };
    }
    return null;
}

export async function windowDecision(ctx: ChainContext, row: BuyIntentRow, head: number): Promise<IntentDecision> {
    const latestBlock = await ctx.httpProvider.getBlock('latest');
    const blockPassed = row.valid_until_block === null || head > row.valid_until_block;
    const timePassed = row.valid_until_ts === null || (latestBlock !== null && latestBlock.timestamp > row.valid_until_ts);
    if (blockPassed && timePassed) {
        resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: 'window-passed' });
        ctx.log.info(
            {
                op: 'buy.intent.not-landed',
                intentId: row.id,
                token: row.token,
                head,
                validUntilBlock: row.valid_until_block,
                validUntilTs: row.valid_until_ts,
            },
            'Buy intent resolved not-landed: every recorded window passed with no receipt and the nonce unused',
        );
        return { kind: 'resolved', state: 'not-landed' };
    }
    ctx.log.warn(
        {
            op: 'buy.intent.may-still-land',
            intentId: row.id,
            token: row.token,
            head,
            validUntilBlock: row.valid_until_block,
            validUntilTs: row.valid_until_ts,
        },
        'A recorded buy could still land: left open and re-checked each block',
    );
    alertOnce(
        ctx,
        row.id,
        'may-still-land',
        `*[BUY MAY STILL LAND]* \`${row.token}\` on ${ctx.chain.name}: a buy signed before the restart could still land (its window ends at ${row.valid_until_block !== null ? `block ${row.valid_until_block}` : `time ${String(row.valid_until_ts)}`}); the bot re-checks each block and tracks it if it lands.`,
    );
    return { kind: 'open', why: 'window open' };
}
