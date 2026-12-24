import { ethers } from 'ethers';
import { mayBeMissing } from '../infra/guardReads.ts';
import { ROUTINE_SLIPPAGE_PERCENT } from '../config/envNumber.ts';
import {
    isLiquidityLockedForChain,
    simulateSwapForChain,
    isLiquiditySufficientForChain,
    checkTokenMetadataForChain,
    hasMaxWalletOrTxLimitsForChain,
} from '../safety/tokenSafety.ts';
import { simulateHoneypotRoundtrip } from '../safety/honeypot/index.ts';
import type { HoneypotResult } from '../safety/honeypot/types.ts';
import { isMutableTokenForChain } from '../safety/honeypot/bytecodeScan.ts';
import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { buildV2NewTokenAlert } from './newTokenAlert.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { getPauseState } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { ERC20_ABI, PAIR_ABI, ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { recordSnipe } from '../risk/riskManager.ts';
import { floorFromQuote, pctToBps, v2QuoteOut } from '../submission/minOut.ts';
import { readBuyRecordInputs, writeLandedBuy, reportBuyRecordGaps } from './buyRecord.ts';
import { endInFlightBuy } from './buyState.ts';
import { armPositionMonitoring } from './armPosition.ts';
import type { BuyIntentHandle } from './submitBuy.ts';
import { skipBuyNoFloor, type buyFinalityWatch } from './buyFinality.ts';
import { settleSnipeAfterError } from './snipeOutcome.ts';

type SafeHoneypot = Extract<HoneypotResult, { verdict: 'safe' }>;

export interface SnipeV2Run {
    readonly targetToken: string;
    readonly pairAddress: string;
    readonly symbol: string;
    readonly safeEvidence: SafeHoneypot['evidence'];
    readonly intent: BuyIntentHandle;
    readonly finality: ReturnType<typeof buyFinalityWatch>;
    insertedTradeId: number | null;
    submittedHash: string | null;
}

export async function honeypotGateV2(ctx: ChainContext, dex: DexConfigV2, targetToken: string): Promise<SafeHoneypot | null> {
    // HONEY-07 (plan 18-10): in-place V2 honeypot gate — dispatch via the
    // HoneypotChecker on-chain roundtrip (Option D) and skip the buy on any
    // verdict !== 'safe'. Replaces the broken simulateSellForChain (V2 sell-sim
    // balance=0 hard-block) DELETED in plan 18-09 per D-ROLLBACK.
    const honeypotResult = await simulateHoneypotRoundtrip(ctx, dex, targetToken);
    if (honeypotResult.verdict !== 'safe') {
        ctx.log.warn(
            {
                token: targetToken,
                verdict: honeypotResult.verdict,
                reason: honeypotResult.reason,
                buyTaxBps: honeypotResult.evidence.buyTaxBps,
                sellTaxBps: honeypotResult.evidence.sellTaxBps,
                method: honeypotResult.evidence.method,
                dexType: honeypotResult.evidence.dexType,
            },
            'Honeypot gate blocked V2 snipe',
        );
        // D-ALERTS tiered skip alert
        const evBuy = honeypotResult.evidence.buyTaxBps;
        const evSell = honeypotResult.evidence.sellTaxBps;
        const taxInfo = evBuy !== undefined && evSell !== undefined ? ` tax: buy ${evBuy}bps sell ${evSell}bps` : '';
        // Plan 18-CR-03 fix-along: sanitize at the alert site as defense-in-depth.
        // The wrapper already sanitizes (checkerContract.ts catches), but a future
        // caller into this code path that constructs a HoneypotResult by hand
        // should not be able to inject markdown via reason.
        const safeReason = sanitizeReason(honeypotResult.reason);
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- ${honeypotResult.verdict} (${safeReason})${taxInfo}\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return null;
    }
    return honeypotResult;
}

export async function safetyBankV2(
    ctx: ChainContext,
    dex: DexConfigV2,
    targetToken: string,
    pairAddress: string,
    honeypotResult: SafeHoneypot,
): Promise<{ symbol: string; safeEvidence: SafeHoneypot['evidence'] } | null> {
    // Parallel safety checks using chain-aware versions.
    // HONEY-12 (plan 18-10): 9th gate `isMutableTokenForChain` blocks tokens
    // whose bytecode contains setTax / setBlacklist / pauseTrading / etc.
    // selectors — closes the owner-flips-tax-mid-position attack the roundtrip
    // cannot catch.
    //
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` (third-party
    // honeypot.is / GoPlus HTTP API) is intentionally NOT in this bank — the
    // on-chain `simulateHoneypotRoundtrip` gate above (line 232) is the
    // authoritative honeypot gate (Option D). The third-party API has known
    // false-positive issues that would block legitimate snipes the on-chain
    // probe says are safe; running both gates doubled cost without improving
    // safety, and a config drift could mask divergence. The New-Token alert and
    // the skip log below report this roundtrip's verdict and method (plan 25-19,
    // CLEAN-05, OD-76, D-04/D-05; the old hard-coded honeypot constant is gone).
    // STOP-THE-LINE-03 (plan 21.1-03, D-V2-TAX-REMOVE): the
    // hasHighTransferTaxForChain call was REMOVED from this V2 bank — the exact
    // mirror of the V3 removal above. It was redundant (the simulateHoneypotRoundtrip
    // gate at bot.ts:253, HONEY-07, already enforces V2 buy+sell tax fail-closed
    // BEFORE this bank) AND actively HARMFUL: tokenSafety.ts fired a signer-connected
    // swapExactETHForTokens(amountOutMin=0, {value: snipeAmount}) with NO .staticCall
    // — i.e. a REAL on-chain buy at zero slippage on EVERY V2 snipe — then misread the
    // TransactionResponse as a bigint[] so taxPercent=NaN -> returned false (a silent
    // false-negative). This fired on the 21-07 capture path (a V2 token), spending a
    // second snipeAmount with uncapped slippage. canSwap (simulateSwapForChain) is
    // KEPT — it is a clean read-only .staticCall (audited 21.1-03, no real tx).
    // Plan 24-11 (AUD-BUY-013, OD-30, D-14): no anti-bot selector scan (it could never match).
    const [locked, sufficientLiquidity, validMetadata, canSwap, hasLimits, mutableResult] = await Promise.all([
        // Plan 24-11 (AUD-BUY-016, OD-30, D-14): the token goes with the pair, because GoPlus answers
        // lock data for the token (base, Arbitrum, BSC's Mudra fallback).
        isLiquidityLockedForChain(ctx, targetToken, pairAddress),
        isLiquiditySufficientForChain(ctx, pairAddress),
        checkTokenMetadataForChain(ctx, targetToken),
        simulateSwapForChain(ctx, dex.routerAddress, targetToken),
        hasMaxWalletOrTxLimitsForChain(ctx, targetToken),
        isMutableTokenForChain(ctx, targetToken),
    ]);

    // Plan 28-06 (QUAL-03): the candidate's metadata through readContract (role candidate). decimals is
    // a bigint from the chain or the alert-text default 18 (it feeds only buildV2NewTokenAlert).
    const meta = { address: targetToken, abi: ERC20_ABI, args: [], runner: ctx.httpProvider, role: 'candidate' } as const;
    let symbol = '?',
        decimals: number | bigint = 18;
    try {
        [symbol, , decimals] = await Promise.all([
            readContract(ctx, { ...meta, fn: 'symbol' }),
            readContract(ctx, { ...meta, fn: 'name' }),
            readContract(ctx, { ...meta, fn: 'decimals' }),
        ]);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken }, 'Failed to fetch token metadata, using defaults');
    }

    const lp = { address: pairAddress, abi: PAIR_ABI, args: [], runner: ctx.httpProvider, role: 'candidate' } as const;

    let nativeLiquidity = '?';
    try {
        const [token0Addr, reserves] = await Promise.all([readContract(ctx, { ...lp, fn: 'token0' }), readContract(ctx, { ...lp, fn: 'getReserves' })]);

        // reserves[0] and reserves[1] are the Result's reserve0 and reserve1.
        const wethReserve = token0Addr.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? reserves[0] : reserves[1];
        nativeLiquidity = ethers.formatEther(wethReserve);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken, pair: pairAddress }, 'Failed to fetch LP reserve data');
    }

    // D-ALERTS (plan 18-10): the safe-path "New Token Detected" alert carries
    // BuyTax / SellTax bps from the honeypot roundtrip evidence. The early-
    // return at the SKIP branch above guarantees that reaching this point means
    // honeypotResult.verdict === 'safe' — the discriminated-union HoneypotResult
    // requires numeric buyTaxBps / sellTaxBps on the 'safe' variant (HONEY-06),
    // so these accesses are type-safe.
    // Plan 25-19 (CLEAN-05, OD-76, D-04): the honeypot line reports this gating
    // result: Honeypot check: `passed (<evidence.method>)` (src/newTokenAlert.ts).
    // 25-REVIEW IN-08: the verdict !== 'safe' early return above narrows honeypotResult to the safe
    // variant, so its evidence carries the tax bps; no null arm is reachable.
    const safeEvidence = honeypotResult.evidence;

    if (!locked || !sufficientLiquidity || !validMetadata || !canSwap || hasLimits || mutableResult.isMutable) {
        ctx.log.info(
            {
                token: targetToken,
                checks: {
                    // Plan 25-19 (CLEAN-05, D-05): the gating roundtrip's verdict and method, in place of the old constant.
                    honeypot: { verdict: honeypotResult.verdict, method: honeypotResult.evidence.method },
                    antibot: 'not checked',
                    blocklist: 'not checked',
                    locked,
                    sufficientLiquidity,
                    validMetadata,
                    canSwap,
                    hasLimits,
                    mutable: mutableResult.isMutable,
                    mutableHits: mutableResult.hits,
                },
            },
            'Safety checks failed, skipping',
        );
        return null;
    }

    // 25-REVIEW PRE-A2 (OD-78, D-14): the New-Token alert goes out only once the safety bank has
    // passed, so a launch the bank refuses never produces a "New Token Detected" alert.
    await sendCtxAlert(
        ctx,
        buildV2NewTokenAlert({
            symbol,
            decimals,
            nativeCurrency: ctx.chain.nativeCurrency,
            nativeLiquidity,
            locked,
            hasLimits,
            targetToken,
            pairAddress,
            explorerUrl: ctx.chain.explorerUrl,
            honeypot: honeypotResult,
        }),
    );
    return { symbol, safeEvidence };
}

export async function snipeFloorV2(ctx: ChainContext, routerAddress: string, amountIn: bigint, path: string[], targetToken: string): Promise<bigint | null> {
    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): fail closed. A quote that fails or is 0, or a
    // slippage setting that leaves no floor, skips the buy at once with an alert; there is no retry and
    // no default of 0 (was: minOut 0n on any failure, an unbounded swap). The floor is integer basis
    // points through the one helper (floorFromQuote: rounded down, never above the quote, never 0).
    let minOut: bigint;
    try {
        // Plan 28-06 (QUAL-03): through readContract (role shared), from the wallet as the router Contract did.
        const amountsOut = await readContract(ctx, {
            address: routerAddress,
            abi: ROUTER_ABI,
            fn: 'getAmountsOut',
            args: [amountIn, path],
            runner: ctx.wallet,
            role: 'shared',
        });
        minOut = floorFromQuote(v2QuoteOut(amountsOut), pctToBps(ROUTINE_SLIPPAGE_PERCENT));
    } catch (err) {
        await skipBuyNoFloor(ctx, targetToken, 'v2', err);
        return null;
    }
    return minOut;
}

export async function recordAndArmSnipeV2(ctx: ChainContext, dex: DexConfigV2, run: SnipeV2Run, realHash: string): Promise<void> {
    const { targetToken, pairAddress, symbol, safeEvidence, intent, finality } = run;
    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP3 — post-MEV-submit audit log.
    // Bundle is in flight; pause flipped between submit and record-trade.
    // Trade IS recorded, exit monitor IS started. Pause never panic-sells.
    {
        const pauseStateCp3 = getPauseState.get() as { paused: number };
        if (pauseStateCp3.paused === 1) {
            ctx.log.info(
                { op: 'killswitch.cp3', token: targetToken, reason: 'global-pause-after-submit' },
                'CP3 pause-check: bundle already submitted, recording trade and arming exit monitor',
            );
            // intentionally fall through — do NOT return; pause never panic-sells
        }
    }

    recordSnipe(ctx.chain.name);

    const buyRow: InsertTradeParams = {
        token: targetToken.toLowerCase(),
        chain: ctx.chain.name,
        action: 'buy',
        // D-RECORD-REAL-HASH: persist the real reconciled hash at insert time
        // (single atomic write, no schema change, no extra UPDATE). The
        // `?? 'mev_bundle'` is a belt-and-suspenders null-guard; with the
        // Promise<string> return from 21.1-05 this is always the real hash.
        txHash: mayBeMissing(realHash) ?? 'mev_bundle',
        block: null,
        timestamp: Math.floor(Date.now() / 1000),
        // Plan 24-09 Task 8 (AUD-DB-002, D-21): a buy row stores its native cost in wei.
        amountIn: ethers.parseEther(ctx.chain.snipeAmount).toString(),
        amountOut: null,
        gasCost: null,
        priceAtAction: null,
        status: 'pending',
        poolType: 'v2',
        feeTier: null,
        dexName: dex.name,
    };
    // D-12 (plan 24-10, AUD-DB-004): the trades row and the intent link in one transaction.
    // Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the same transaction also
    // stores the buy gas and the LP baseline, read from the chain first, so a hard kill can no longer
    // leave the recorded position without its anti-rug baseline; every later link uses this row id.
    const record = await readBuyRecordInputs(ctx, dex, pairAddress, null, realHash);
    const insertedTradeId = writeLandedBuy(intent.id, buyRow, record);
    run.insertedTradeId = insertedTradeId;
    finality.bind(insertedTradeId);
    reportBuyRecordGaps(ctx, insertedTradeId, realHash, pairAddress, record);
    await sendCtxAlert(ctx, `*Buy TX sent via ${ctx.chain.mevStrategy}* for \`${symbol}\``);
    ctx.log.info({ token: targetToken, symbol, strategy: ctx.chain.mevStrategy }, 'MEV bundle submitted');
    // Plan 18-WR-07 fix-along: dropped the misleading "TX confirmed" log +
    // alert. sendTxWithRetry returns the tx hash on success but does NOT
    // wait for the transaction to be mined / confirmed (depends on MEV
    // strategy). Actual settlement status arrives later via the receipt
    // decoder, which updates the trades row from status='pending' to
    // status='sold' (or 'failed'). Emitting "TX confirmed" here would
    // mislead the operator into believing the trade settled.

    // Capture token balance for exit engine (D-07: original buy amount needed for partial sells)
    const originalTokenAmount = await readContract(ctx, {
        address: targetToken,
        abi: ERC20_ABI,
        fn: 'balanceOf',
        args: [ctx.wallet.address],
        runner: ctx.wallet,
        role: 'held',
    });

    // Phase 21.3 / Plan 21.3-05 (STOP-THE-LINE-06): the register->monitor
    // wiring lives in the SINGLE shared armPositionMonitoring helper (this
    // handler, the V3 handler and executeDeliberateBuy): startExitMonitor FIRST,
    // then the (CR-03 awaited) registerAntiRugPosition under the
    // op:'antirug.baseline-snapshot-failed' try/catch — the exit monitor stays
    // armed even if the anti-rug baseline fails. Plan 24-10 Task 5 (AUD-BUY-020):
    // for the row id this handler's own insert returned.
    await armPositionMonitoring(
        ctx,
        dex,
        targetToken,
        pairAddress,
        insertedTradeId,
        originalTokenAmount,
        ctx.chain.snipeAmount,
        null,
        record.baseline !== null,
        safeEvidence.sellTaxBps,
    );
    // D-12 (AUD-DB-004): the buy stops counting as in flight once it is recorded AND armed, so the
    // shutdown drain never closes the database between the trades row and the arming writes
    // (exit_state, lp_baseline).
    endInFlightBuy(intent.id);
}

export async function settleSnipeV2Error(ctx: ChainContext, run: SnipeV2Run, e: unknown): Promise<void> {
    const { targetToken, symbol, intent, finality, insertedTradeId, submittedHash } = run;
    // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the outcome of a throw is
    // decided from chain truth, never assumed. Before, this one catch called every error after
    // the submit a clean zero-spend failure and flipped the token's pending rows to 'failed'
    // (a landed buy with a balanceOf error, a refused trades write, a fan-out error after a send,
    // an earlier attempt that landed). Now: nothing signed, or every recorded window passed with
    // the nonce unused, is still a fail-clean (zero spend, truthfully); a landed buy is recorded
    // (from chain truth when the row is missing) and armed, under its intent identity when the
    // trades table refuses the write; a buy that could still land is re-checked each block. No
    // trades row is ever set 'failed' here (D-23: 'failed' is a buy that never landed, and only
    // its own row by id). The snipe never goes public (D-SNIPE-FAIL-CLEAN). The buy stays in flight
    // until the outcome routine has recorded it and made its first arming attempt, so the shutdown
    // drain never closes the database between its trades row and its arming writes (D-12).
    if (insertedTradeId !== null) finality.bind(insertedTradeId);
    else finality.unbind();
    await settleSnipeAfterError(ctx, {
        intent,
        err: e,
        poolType: 'v2',
        feeTier: null,
        token: targetToken,
        symbol,
        tradeId: insertedTradeId,
        realHash: submittedHash,
        sendStarted: finality.broadcast.sendStarted === true,
    });
    endInFlightBuy(intent.id);
}
