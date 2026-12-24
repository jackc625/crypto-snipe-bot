import { ethers } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { updateTradeStatusById, getTradeById, recordLandedExitSell } from '../infra/db/index.ts';
import type { ExitAttemptRow, UnresolvedExitAttempt } from '../infra/db/index.ts';
import { decodeReceipt } from '../submission/receiptDecoder.ts';
import { positionLabel, positionLogFields, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { alertNoWait } from './log.ts';
import { dustThresholdFor, landedSaleEndsFailures } from './positionMemory.ts';
import { type ExitAttemptDecision, closeRecordedSale, recordPartialFromChain } from './attemptRecord.steps.ts';

export type { ExitAttemptDecision } from './attemptRecord.steps.ts';

/** An attempt's position. */
export function attemptRef(row: Pick<ExitAttemptRow, 'trade_id' | 'intent_id'>): PositionRef {
    return row.trade_id !== null ? tradeRef(row.trade_id) : { kind: 'intent', intentId: row.intent_id as number };
}

/** The token units this receipt moved out of the wallet (a Transfer of the token from the wallet). */
export function receiptSoldToken(receipt: ethers.TransactionReceipt, token: string, wallet: string): boolean {
    const topic = ethers.id('Transfer(address,address,uint256)');
    return receipt.logs.some(
        (l) =>
            l.address.toLowerCase() === token.toLowerCase() &&
            l.topics[0] === topic &&
            l.topics.length >= 3 &&
            l.topics[1] !== undefined &&
            `0x${l.topics[1].slice(26)}`.toLowerCase() === wallet.toLowerCase(),
    );
}

/**
 * Record a landed attempt from chain truth (its receipt), once: a partial sell's partial_sell row and its
 * tier completion; a full, fallback or anti-rug sell's sell row (action 'sell' when the re-read balance is at
 * or below dust, then the position is closed: its buy row 'sold' and, once the sale is final at the
 * confirmation depth, the teardown; 'partial_sell' when the wallet still holds the position, which stays
 * monitored), each in one transaction with the attempt's resolution.
 */
export async function recordAttemptFromChain(
    ctx: ChainContext,
    row: UnresolvedExitAttempt,
    hash: string,
    receipt: ethers.TransactionReceipt,
): Promise<ExitAttemptDecision> {
    const ref = attemptRef(row);
    const tokenAddress = row.token;
    const trade =
        row.trade_id !== null
            ? (getTradeById.get(row.trade_id) as { pool_type: string | null; fee_tier: number | null; dex_name: string | null } | undefined)
            : undefined;
    const decoded = await decodeReceipt(hash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
    const base: Omit<InsertTradeParams, 'action'> = {
        token: tokenAddress.toLowerCase(),
        chain: ctx.chain.name,
        txHash: hash,
        block: receipt.blockNumber,
        timestamp: Math.floor(Date.now() / 1000),
        amountIn: row.amount_raw,
        amountOut: decoded.amountOut,
        gasCost: decoded.gasCost,
        priceAtAction: null,
        status: 'sold',
        poolType: trade?.pool_type ?? 'v2',
        feeTier: trade?.fee_tier ?? null,
        dexName: trade?.dex_name ?? null,
        buyTradeId: row.trade_id,
    };
    if (row.kind === 'partial') {
        return await recordPartialFromChain(ctx, { row, ref, tokenAddress, hash, receipt, base });
    }
    const held = await readContract(ctx, {
        address: tokenAddress,
        abi: ERC20_ABI,
        fn: 'balanceOf',
        args: [ctx.wallet.address],
        runner: ctx.wallet,
        role: 'held',
    });
    const dust = await dustThresholdFor(ctx, tokenAddress, ref);
    const closed = held <= dust;
    const rec = recordLandedExitSell(row.id, { ...base, action: closed ? 'sell' : 'partial_sell' }, () => {
        if (closed && row.trade_id !== null) {
            const buy = getTradeById.get(row.trade_id) as { status: string } | undefined;
            if (buy && buy.status === 'pending') updateTradeStatusById.run('sold', row.trade_id);
        }
    });
    ctx.log.warn(
        {
            token: tokenAddress,
            ...positionLogFields(ref),
            attemptId: row.id,
            hash,
            block: receipt.blockNumber,
            held: held.toString(),
            closed,
            sellRowId: rec.rowId,
            inserted: rec.inserted,
            op: 'exit.attempt.recovered-sell',
        },
        closed
            ? 'A landed sell recorded from chain truth: the position is closed (sold), once'
            : 'A landed sell recorded from chain truth: the wallet still holds the position, which stays monitored',
    );
    if (rec.inserted)
        alertNoWait(
            ctx,
            `*[EXIT RECOVERED]* \`${tokenAddress}\` (${positionLabel(ref)}): the sell ${hash} landed while the bot was not tracking it; recorded from the chain${closed ? ' and the position closed (sold)' : '; the wallet still holds part of the position, which stays monitored'}.`,
        );
    if (!closed) landedSaleEndsFailures(ctx, tokenAddress, ref);
    if (!closed || ref.kind !== 'trade') return { kind: 'resolved', state: 'landed' };
    return await closeRecordedSale(ctx, row, ref, tokenAddress, hash, receipt, rec.rowId);
}
