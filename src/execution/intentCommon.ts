import { ethers } from 'ethers';
import { sendCtxAlert } from '../infra/notifier.ts';
import { getIntentPoolForTrade } from '../infra/db/index.ts';
import type { BuyIntentRow, InsertTradeParams } from '../infra/db/index.ts';
import { FACTORY_ABI, ERC20_ABI, V3_FACTORY_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { storedPositionDex } from '../chain/positionDex.ts';
import type { DexConfig, ChainContext } from '../chain/index.ts';
import { snapshotLpBaseline } from '../anti-rug/lpBaseline.ts';
import { alertAntiRugNotArmed } from './armPosition.ts';

// ---------------------------------------------------------------------------
// Boot reconciliation of buy intents (D-12, plan 24-10 Task 3(b), AUD-DB-004; OD-18, OD-27)
//
// startMultiChainBot calls reconcileBuyIntents(contexts) after the database migrated (db.ts at import)
// and BEFORE resumeMultiChainMonitoring, so a buy that landed while no process tracked it becomes a
// pending trades row (with its LP baseline) that the normal exit and anti-rug resumes arm. Every
// unresolved intent is decided from chain truth only:
//   - a status-1 receipt of a recorded hash: the trades row is written from the receipt (the amount
//     the wallet received from its Transfer logs; else the balance) and linked in one transaction,
//     the LP baseline snapshotted for it, alert op buy.intent.recovered;
//   - a status-0 receipt of ours: resolved 'reverted', alerted;
//   - the wallet's nonce consumed with no receipt for any recorded hash: never resolved from the
//     missing receipt alone (receipts can lag nonce visibility, review L242@0b6e6a0). A balance
//     above dust is tracked and armed now (a trades row from the balance, the intent
//     'held-receipt-pending', alert op buy.intent.held-receipt-pending) until a receipt confirms it;
//     else the intent stays 'signed' and is re-checked each block, with a nonce-identity scan of the
//     blocks since its created_block: it is resolved 'landed-not-ours' only when the wallet's
//     transaction at that nonce is found, its hash is not one we recorded, and the balance is zero;
//   - the nonce not consumed and every recorded window passed (head above lastTargetBlock, or the
//     latest block's time above deadlineTs): resolved 'not-landed' (window-passed);
//   - the nonce not consumed while a window is still open: left 'signed', alerted once (op
//     buy.intent.may-still-land), re-checked each block;
//   - an intent still 'claimed' (the process died before anything was signed): resolved
//     'not-landed' (never-signed); nothing it holds can land;
//   - any failed read: inconclusive, re-checked each block, never resolved.
// "Above dust" is the decimals-aware threshold of AUD-EXIT-022, max(1, 10^decimals / 10000) raw
// units; a failed decimals read counts as above dust (the fail-closed direction).
// The intents still open after the boot pass are re-checked once per chain block time from
// startBuyIntentWatchers (called after the exit and anti-rug resumes), so a buy that lands after the
// boot is tracked and armed then (recovered live: the trades row, then the same arming a landed snipe
// gets). A re-check stops once its intent is resolved or a shutdown began.
// ---------------------------------------------------------------------------

const ERC20_TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');
/** Intents whose "may still land" / "check by hand" alert was sent (once each). */
const intentAlerted = new Map<number, Set<string>>();

export type IntentDecision =
    | { kind: 'recovered'; tradeId: number }
    | { kind: 'held'; tradeId: number }
    /** Plan 24-10 Task 4 (AUD-BUY-002): landed, its trades row refused; armed under its intent identity. */
    | { kind: 'intent' }
    | { kind: 'resolved'; state: 'not-landed' | 'reverted' | 'landed-not-ours' | 'landed' }
    | { kind: 'open'; why: string };

export function alertOnce(ctx: ChainContext, id: number, key: string, message: string): void {
    let keys = intentAlerted.get(id);
    if (!keys) intentAlerted.set(id, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    sendCtxAlert(ctx, message).catch((err: unknown) => {
        ctx.log.warn({ err, op: 'buy.intent.alert-failed', intentId: id }, 'A buy-intent alert could not be sent');
    });
}

/**
 * Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the DEX the intent's buy was sent through (its stored
 * dex_name), never the chain's first DEX of the type; undefined when it is not configured (every caller
 * escalates loudly and arms nothing through another DEX).
 */
export function intentDex(ctx: ChainContext, row: BuyIntentRow): DexConfig | undefined {
    return storedPositionDex(ctx, row) ?? undefined;
}

/** The token units the wallet received in this receipt (its Transfer logs to the wallet), or null. */
export function receivedInReceipt(receipt: ethers.TransactionReceipt, token: string, wallet: string): bigint | null {
    let sum = 0n;
    let seen = false;
    for (const l of receipt.logs) {
        // Plan 28-12 (AC-13): the recipient topic is read once; a log without it is not counted, as the length check skips it.
        const to = l.topics[2];
        if (l.address.toLowerCase() !== token.toLowerCase() || l.topics.length < 3 || to === undefined || l.topics[0] !== ERC20_TRANSFER_TOPIC) continue;
        if (ethers.getAddress(ethers.dataSlice(to, 12)).toLowerCase() !== wallet.toLowerCase()) continue;
        sum += BigInt(l.data);
        seen = true;
    }
    return seen ? sum : null;
}

export async function aboveDust(ctx: ChainContext, token: string, balance: bigint): Promise<boolean> {
    if (balance === 0n) return false;
    try {
        const decimals = Number(await readContract(ctx, { address: token, abi: ERC20_ABI, fn: 'decimals', args: [], runner: ctx.httpProvider, role: 'held' }));
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return true;
        const scaled = 10n ** BigInt(decimals) / 10_000n;
        return balance > (scaled > 1n ? scaled : 1n);
    } catch {
        return true;
    }
}

export function recoveredTradeRow(ctx: ChainContext, row: BuyIntentRow, txHash: string, block: number | null): InsertTradeParams {
    return {
        token: row.token.toLowerCase(),
        chain: ctx.chain.name,
        action: 'buy',
        txHash,
        block,
        timestamp: Math.floor(Date.now() / 1000),
        amountIn: row.amount_in_wei,
        amountOut: null,
        gasCost: null,
        priceAtAction: null,
        status: 'pending',
        poolType: row.pool_type ?? 'v2',
        feeTier: row.fee_tier,
        dexName: row.dex_name,
    };
}

/** The LP baseline of a recovered position (the anti-rug resume reads it); a failure is alerted. */
export async function snapshotRecoveredBaseline(ctx: ChainContext, row: BuyIntentRow, tradeId: number): Promise<void> {
    const dex = intentDex(ctx, row);
    if (!dex || !row.pair_or_pool) {
        alertAntiRugNotArmed(ctx, row.token, tradeId, new Error(`no configured DEX ${String(row.dex_name)} or no pool recorded for the recovered buy`));
        return;
    }
    try {
        await snapshotLpBaseline(ctx, dex, tradeId, row.pair_or_pool, row.pool_type === 'v3' ? row.fee_tier : null);
    } catch (err) {
        ctx.log.error(
            { err, op: 'antirug.baseline-snapshot-failed', tradeId, pair: row.pair_or_pool, intentId: row.id },
            'Anti-rug baseline snapshot failed for a recovered buy; position UNMONITORED by anti-rug',
        );
        alertAntiRugNotArmed(ctx, row.token, tradeId, err);
    }
}

export function intentFeeTier(row: BuyIntentRow): number | null {
    return row.pool_type === 'v3' ? row.fee_tier : null;
}

/** A closed-before-row position's buy row (written 'sold' by the writer). */
export function closedBuyRow(ctx: ChainContext, row: BuyIntentRow, hash: string, block: number | null): InsertTradeParams {
    return { ...recoveredTradeRow(ctx, row, hash, block), status: 'sold' };
}

/** gasUsed x effectiveGasPrice of a receipt, or null when it cannot be read. */
export async function readBuyGas(ctx: ChainContext, hash: string): Promise<string | null> {
    try {
        const r = await ctx.httpProvider.getTransactionReceipt(hash);
        return r ? (r.gasUsed * r.gasPrice).toString() : null;
    } catch {
        return null;
    }
}

/** Token units the wallet sent in a receipt (its Transfer logs from the wallet), or null. */
export function sentInReceipt(receipt: ethers.TransactionReceipt, token: string, wallet: string): bigint | null {
    let sum = 0n;
    let seen = false;
    for (const l of receipt.logs) {
        // Plan 28-12 (AC-13): the sender topic is read once; a log without it is not counted, as the length check skips it.
        const from = l.topics[1];
        if (l.address.toLowerCase() !== token.toLowerCase() || l.topics.length < 3 || from === undefined || l.topics[0] !== ERC20_TRANSFER_TOPIC) continue;
        if (ethers.getAddress(ethers.dataSlice(from, 12)).toLowerCase() !== wallet.toLowerCase()) continue;
        sum += BigInt(l.data);
        seen = true;
    }
    return seen ? sum : null;
}

/**
 * The pair or pool of an open position with no stored LP baseline: the one its buy intent recorded,
 * else the DEX factory's (V2 getPair, V3 getPool with the trade's fee tier). Throws when neither gives
 * an address.
 */
export async function poolForTrade(ctx: ChainContext, dex: DexConfig, tradeId: number, token: string, feeTier: number | null): Promise<string> {
    const fromIntent = (getIntentPoolForTrade.get(tradeId) as { pair_or_pool: string | null } | undefined)?.pair_or_pool;
    if (fromIntent) return fromIntent;
    return factoryPool(ctx, dex, token, feeTier);
}

/** The DEX factory's pool of `token` with WETH (V2 getPair, V3 getPool with the fee tier); throws when it has none. */
export async function factoryPool(ctx: ChainContext, dex: DexConfig, token: string, feeTier: number | null): Promise<string> {
    let pool: string;
    if (dex.dexType === 'v3') {
        if (feeTier === null) throw new Error('the V3 trade has no fee tier recorded');
        pool = await readContract(ctx, {
            address: dex.factoryAddress,
            abi: V3_FACTORY_ABI,
            fn: 'getPool',
            args: [ctx.chain.wethAddress, token, feeTier],
            runner: ctx.httpProvider,
            role: 'shared',
        });
    } else {
        pool = await readContract(ctx, {
            address: dex.factoryAddress,
            abi: FACTORY_ABI,
            fn: 'getPair',
            args: [ctx.chain.wethAddress, token],
            runner: ctx.httpProvider,
            role: 'shared',
        });
    }
    if (!pool || /^0x0{40}$/i.test(pool)) throw new Error(`the ${dex.name} factory has no pool for the token`);
    return pool;
}
