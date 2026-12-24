import { ethers } from 'ethers';
import { mayBeMissing } from '../infra/guardReads.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { FACTORY_ABI, ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { recordSnipe } from '../risk/riskManager.ts';
import { type BuyRecordInputs, readBuyRecordInputs, writeLandedBuy, reportBuyRecordGaps } from './buyRecord.ts';
import { armPositionMonitoring } from './armPosition.ts';
import type { DeliberateRun } from './deliberateGuards.ts';

/** The chain's inclusion re-check settings (as src/utils/txManager.ts sendTxWithRetry fills them). */
export function deliberateFinality(ctx: ChainContext): { depth: number; blockTimeMs: number; alert: (msg: string) => Promise<void> } {
    return { depth: ctx.chain.confirmDepth, blockTimeMs: ctx.chain.blockTimeMs, alert: (msg: string) => sendCtxAlert(ctx, msg) };
}

// Record a successful deliberate buy in the trades audit trail. Kept separate so
// every landed-buy branch (private / late-land / public) records identically.
// Plan 24-10 Task 5 (AUD-BUY-020, OD-27, D-12, D-66): the row is written in one transaction with its
// buy gas and LP baseline (writeLandedBuy), and the id that insert returned is the one every later
// link uses.
function recordDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    dex: DexConfigV2,
    amountInWei: bigint,
    txHash: string,
    inputs: BuyRecordInputs,
    intentId: number | null,
): number {
    recordSnipe(ctx.chain.name);
    // Plan 24-13 Task 1 (D-12): the trades row and its intent link in one transaction.
    return writeLandedBuy(
        intentId,
        {
            token: targetToken.toLowerCase(),
            chain: ctx.chain.name,
            action: 'buy',
            txHash: mayBeMissing(txHash) ?? 'mev_bundle',
            block: null,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: amountInWei.toString(), // Plan 24-09 Task 8 (AUD-DB-002, D-21): native cost in wei
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: dex.name,
        },
        inputs,
    );
}

/**
 * The deliberate buy's V2 pair through the dex factory (FACTORY_ABI getPair(weth, token), the codebase
 * pattern, e.g. alphaDrop.ts); '' when the read fails (logged).
 */
export async function resolveDeliberatePair(ctx: ChainContext, dex: DexConfigV2, targetToken: string, txHash: string | null): Promise<string> {
    try {
        return await readContract(ctx, {
            address: dex.factoryAddress,
            abi: FACTORY_ABI,
            fn: 'getPair',
            args: [ctx.chain.wethAddress, targetToken],
            runner: ctx.httpProvider,
            role: 'shared',
        });
    } catch (err) {
        ctx.log.error(
            { err, op: 'buy.deliberate.pair-resolve-failed', token: targetToken, hash: txHash },
            'Deliberate buy: failed to resolve V2 pair for anti-rug; arming exit monitor, anti-rug baseline will be skipped',
        );
        return '';
    }
}

// ---------------------------------------------------------------------------
// recordAndArmDeliberateBuy — record a landed deliberate buy AND arm monitoring
// (Phase 21.3 / Plan 21.3-05, STOP-THE-LINE-06).
//
// Closes the gap where a landed deliberate buy was recorded but left UNMONITORED
// (no exit monitor) and RUG-UNPROTECTED (no anti-rug registration / no
// lp_baseline → silently dropped from getResumeAntiRugTrades' INNER JOIN on
// restart). EVERY landed deliberate branch (private-landed, late-land-included,
// public-fallback) routes through here so a held deliberate position gets the
// SAME register->monitor wiring the snipe handler uses (the shared
// armPositionMonitoring helper) — they cannot drift again.
//
// Steps (mirror the snipe handler's post-buy block; plan 24-10 Task 5, AUD-BUY-020,
// OD-27, D-12, D-66):
//   1. resolve the V2 pair via the dex factory getPair(weth, token) (the
//      codebase pattern, e.g. alphaDrop.ts) — the pair the
//      LP baseline and registerAntiRugPosition need.
//   2. read the LP baseline and the buy gas (readBuyRecordInputs), then
//      recordDeliberateBuy writes the trades row with them in ONE transaction and
//      returns the inserted row id, the id every later link uses (never "the
//      latest pending row of this token", which a second buy of a held token, or
//      a clock stepped back, made the other row).
//   3. originalTokenAmount = post-buy balanceOf (token amount received) — the
//      partial-sell denominator the exit monitor needs (D-07).
//   4. arm via the shared helper (the exit monitor is armed FIRST so an anti-rug
//      baseline failure never costs it).
//
// The buyAmountNative passed to the monitor is ethers.formatEther(amountInWei)
// (the DELIBERATE buy size), mirroring the snipe's ctx.chain.snipeAmount.
// ---------------------------------------------------------------------------
export async function recordAndArmDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    dex: DexConfigV2,
    amountInWei: bigint,
    txHash: string,
    run: DeliberateRun,
    knownPair: string,
): Promise<number | null> {
    // The V2 pair (an ANTI-RUG input: the LP baseline + registerAntiRugPosition need it; the exit
    // monitor does NOT), read before the buy (plan 24-13 Task 1: the intent records it); read once more
    // here when that read failed. Still '' after that: the baseline read fails, the row is written without
    // a baseline, and armPositionMonitoring arms the exit monitor FIRST, then its snapshot fails inside
    // its try/catch → logs op:'antirug.baseline-snapshot-failed' and SKIPS the register, leaving the exit
    // monitor ARMED (T-21.3-05-05). A pair-resolve failure never costs the exit monitor of a held position.
    const pairAddress = knownPair || (await resolveDeliberatePair(ctx, dex, targetToken, txHash));

    const record = await readBuyRecordInputs(ctx, dex, pairAddress, null, txHash);
    const tradeId = recordDeliberateBuy(ctx, targetToken, dex, amountInWei, txHash, record, run.intentId);
    // Plan 24-13 Task 1 (D-12, AUD-BUY-002's rule): from here a failure is a bookkeeping error of a
    // recorded buy (kept open and armed), never a failed buy.
    run.tradeId = tradeId;
    run.landedHash = txHash;
    reportBuyRecordGaps(ctx, tradeId, txHash, pairAddress, record);

    // Post-buy token balance (D-07: original buy amount needed for partial sells).
    const originalTokenAmount = await readContract(ctx, {
        address: targetToken,
        abi: ERC20_ABI,
        fn: 'balanceOf',
        args: [ctx.wallet.address],
        runner: ctx.wallet,
        role: 'held',
    });

    await armPositionMonitoring(
        ctx,
        dex,
        targetToken,
        pairAddress,
        tradeId,
        originalTokenAmount,
        ethers.formatEther(amountInWei),
        null,
        record.baseline !== null,
    );
    return tradeId;
}
