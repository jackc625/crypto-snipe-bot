import { ethers, Contract } from 'ethers';
import { ROUTINE_SLIPPAGE_PERCENT } from '../config/envNumber.ts';
import {
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` was dropped from the
    // V2 + V3 parallel banks because the on-chain `simulateHoneypotRoundtrip`
    // gate (Option D) is now the authoritative honeypot check. The import
    // was removed to satisfy tsc --noEmit strictness on unused imports.
    checkTokenMetadataForChain,
    // STOP-THE-LINE-01 + STOP-THE-LINE-03 (plan 21.1-03): the
    // hasHighTransferTaxForChain import was REMOVED — both the V2 (:303) and V3
    // (:610) call sites were deleted and the function itself was deleted from
    // tokenSafety.ts (zero callers, harmful dead code, D-ROLLBACK).
    hasMaxWalletOrTxLimitsForChain,
    // isBlacklistedTokenForChain REMOVED (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14): the anti-bot
    // selector scan could never match; the alerts and logs say "Antibot: not checked".
} from '../safety/tokenSafety.ts';
// HONEY-07 / HONEY-08 (plan 18-10): the in-place V2 + V3 gate replacements
// dispatch through simulateHoneypotRoundtrip in src/utils/honeypot/index.ts.
// V2 path: 3-arg call (ctx, dex, token); V3 path: 4-arg call passing the
// runtime feeTier through to simulateViaContractV3 (iter-2 Blocker #1).
import { simulateHoneypotRoundtrip } from '../safety/honeypot/index.ts';
import type { HoneypotResult } from '../safety/honeypot/types.ts';
// HONEY-12 (plan 18-10): 9th gate on V2 parallel bank (6th on V3 parallel bank).
// Detects mutable-tax / blacklist / pause / max-wallet setter selectors in the
// token bytecode — closes the owner-flips-tax-mid-position attack vector that
// the buy->sell roundtrip cannot catch.
import { isMutableTokenForChain } from '../safety/honeypot/bytecodeScan.ts';
// Plan 18-CR-03 fix-along: defense-in-depth sanitizer applied at alert sites
// for any reason/revert string that flows into Telegram markdown + dashboard WS.
import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { buildV3NewTokenAlert } from './newTokenAlert.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { getPauseState } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { ERC20_ABI, V3_QUOTER_V2_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { DexConfigV3, ChainContext } from '../chain/index.ts';
import { recordSnipe } from '../risk/riskManager.ts';
import { floorFromQuote, pctToBps } from '../submission/minOut.ts';
import { readBuyRecordInputs, writeLandedBuy, reportBuyRecordGaps } from './buyRecord.ts';
import { waitForLiquidity, v3LiquidityGate } from '../safety/liquidity.ts';
import { endInFlightBuy } from './buyState.ts';
import { armPositionMonitoring } from './armPosition.ts';
import type { BuyIntentHandle } from './submitBuy.ts';
import { skipBuyNoFloor, type buyFinalityWatch } from './buyFinality.ts';
import { settleSnipeAfterError } from './snipeOutcome.ts';

type SafeHoneypot = Extract<HoneypotResult, { verdict: 'safe' }>;

export interface SnipeV3Run {
    readonly targetToken: string;
    readonly poolAddress: string;
    readonly feeTier: number;
    readonly symbol: string;
    readonly safeEvidence: SafeHoneypot['evidence'];
    readonly finality: ReturnType<typeof buyFinalityWatch>;
    intent: BuyIntentHandle | null;
    insertedTradeId: number | null;
    submittedHash: string | null;
}

export async function liquidityGateV3(
    ctx: ChainContext,
    dex: DexConfigV3,
    targetToken: string,
    feeTier: number,
    poolAddress: string,
    blockNumber: number,
    liquidity: 'mint-wait' | 'present',
): Promise<boolean> {
    // V3-02: Wait for liquidity (D-01 subscribe+timeout, D-02 same-block check). Plan 24-11 Task 3
    // (AUD-BUY-017): only for a pool the factory just created; an existing pool routed from a
    // Telegram alpha drop was judged on its current liquidity by v3LiquidityGate before routing.
    const hasLiquidity = liquidity === 'present' ? true : await waitForLiquidity(ctx, poolAddress, blockNumber);
    if (!hasLiquidity) {
        ctx.log.info({ token: targetToken, pool: poolAddress }, 'No Mint event within timeout, dropping V3 opportunity');
        await sendCtxAlert(ctx, `*V3 pool no liquidity (30s timeout)* \`${targetToken}\``);
        return false;
    }

    // D-03: Minimum liquidity threshold check, through the one V3 liquidity gate (plan 24-11 Task 3).
    const liquidityVerdict = await v3LiquidityGate(ctx, { address: poolAddress, token: targetToken, dex }, feeTier);
    if (!liquidityVerdict.pass) {
        ctx.log.info(
            { token: targetToken, feeTier, threshold: ctx.chain.minLiquidityThreshold, measured: liquidityVerdict.measured, reason: liquidityVerdict.reason },
            'V3 pool below min liquidity threshold, skipping',
        );
        await sendCtxAlert(ctx, `*V3 pool below min liquidity* \`${targetToken}\``);
        return false;
    }
    return true;
}

export async function honeypotGateV3(ctx: ChainContext, dex: DexConfigV3, targetToken: string, feeTier: number): Promise<SafeHoneypot | null> {
    // HONEY-08 (plan 18-10 — iter-2 Blocker #1): in-place V3 honeypot gate —
    // dispatch via the HoneypotChecker on-chain V3 roundtrip, passing the
    // runtime feeTier through to simulateViaContractV3 (plan 18-09 V3 wrapper
    // calls checkV3 with the feeTier embedded in calldata). Replaces the
    // vacuous-pass simulateSellV3ForChain (V3 sell-sim early-returned `true`
    // on zero balance — the worst failure mode of all gates) DELETED in plan
    // 18-09 per D-ROLLBACK.
    const honeypotResult = await simulateHoneypotRoundtrip(ctx, dex, targetToken, feeTier);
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
                feeTier,
            },
            'Honeypot gate blocked V3 snipe',
        );
        // D-ALERTS tiered skip alert
        const evBuy = honeypotResult.evidence.buyTaxBps;
        const evSell = honeypotResult.evidence.sellTaxBps;
        const taxInfo = evBuy !== undefined && evSell !== undefined ? ` tax: buy ${evBuy}bps sell ${evSell}bps` : '';
        // Plan 18-CR-03 fix-along: sanitize at the alert site as defense-in-depth.
        // See V2 handler at the corresponding line for full rationale.
        const safeReason = sanitizeReason(honeypotResult.reason);
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- ${honeypotResult.verdict} (${safeReason})${taxInfo}\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return null;
    }

    // Plan 24-16 Task 3 (AUD-EXIT-006, OD-39, D-34): a token whose round trip reports a transfer tax
    // (buy or sell) is refused on V3. Uniswap documents that fee-on-transfer tokens do not work with its
    // V3 routers, so no V3 sell path could exit such a position; on V2 the supporting sell call handles it.
    if (honeypotResult.evidence.buyTaxBps > 0 || honeypotResult.evidence.sellTaxBps > 0) {
        const { buyTaxBps, sellTaxBps } = honeypotResult.evidence;
        ctx.log.warn(
            { token: targetToken, feeTier, buyTaxBps, sellTaxBps, reason: 'v3-taxed-token', op: 'buy.skip.v3-taxed-token' },
            'V3 snipe skipped: the token takes a transfer tax, which the V3 routers cannot sell (D-34)',
        );
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- v3-taxed-token (buy tax ${buyTaxBps}bps, sell tax ${sellTaxBps}bps): a fee-on-transfer token cannot be sold through the V3 routers\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return null;
    }
    return honeypotResult;
}

export async function safetyBankV3(
    ctx: ChainContext,
    targetToken: string,
    feeTier: number,
    poolAddress: string,
    honeypotResult: SafeHoneypot,
): Promise<{ symbol: string; safeEvidence: SafeHoneypot['evidence'] } | null> {
    // Parallel safety checks (reuse existing ForChain functions -- same checks apply to V3 tokens)
    // Note: V3 has no pair address for liquidity lock checks, so we skip isLiquidityLockedForChain
    // and isLiquiditySufficientForChain (those are V2-pair-specific). V3 liquidity is checked above.
    // HONEY-12 (plan 18-10): 6th gate `isMutableTokenForChain` extends bytecode
    // mutability detection to the V3 path — protects V3 buys from
    // owner-flips-tax-mid-position attacks that the V3 roundtrip cannot catch.
    //
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` (third-party
    // honeypot.is / GoPlus HTTP API) is intentionally NOT in this V3 bank —
    // the on-chain `simulateHoneypotRoundtrip` gate above (line 459) is the
    // authoritative honeypot gate (Option D). See the V2 handler comment for
    // the full rationale. The New-Token alert and the skip log below report this
    // roundtrip's verdict and method (plan 25-19, CLEAN-05, OD-76, D-04/D-05).
    // STOP-THE-LINE-01 (plan 21.1-03, D-V3-TAX-REMOVE): the V2-only
    // hasHighTransferTaxForChain call was REMOVED from this V3 bank. It passed
    // the V3 SwapRouter into a V2-router ABI (getAmountsOut / swapExactETHForTokens),
    // which reverts on the SwapRouter -> the function's catch fail-closed
    // hasTax=true -> EVERY V3 buy aborted. The on-chain simulateHoneypotRoundtrip
    // gate above (bot.ts ~566, fail-closed, HONEY-09 maxBuyTaxBps/maxSellTaxBps)
    // already enforces V3 buy+sell tax BEFORE this bank, so the removed check was
    // redundant AND broken. The whole hasHighTransferTaxForChain function was
    // deleted (zero callers after the V2 removal too) so it can never be miscalled
    // again (D-ROLLBACK).
    // Plan 24-11 (AUD-BUY-013, OD-30, D-14): no anti-bot selector scan (it could never match).
    const [validMetadata, hasLimits, mutableResult] = await Promise.all([
        checkTokenMetadataForChain(ctx, targetToken),
        hasMaxWalletOrTxLimitsForChain(ctx, targetToken),
        isMutableTokenForChain(ctx, targetToken),
    ]);

    // Plan 28-06 (QUAL-03): the candidate's metadata through readContract (role candidate). name and
    // decimals feed no field here; the reads stay so the requests do not change.
    const meta = { address: targetToken, abi: ERC20_ABI, args: [], runner: ctx.httpProvider, role: 'candidate' } as const;
    let symbol = '?',
        name = '?',
        decimals: number | bigint = 18;
    try {
        [symbol, name, decimals] = await Promise.all([
            readContract(ctx, { ...meta, fn: 'symbol' }),
            readContract(ctx, { ...meta, fn: 'name' }),
            readContract(ctx, { ...meta, fn: 'decimals' }),
        ]);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken }, 'Failed to fetch token metadata, using defaults');
    }

    // D-ALERTS (plan 18-10): the safe-path "New V3 Token Detected" alert
    // carries BuyTax / SellTax bps from the V3 honeypot roundtrip evidence.
    // The discriminated-union HoneypotResult requires numeric buyTaxBps /
    // sellTaxBps on the 'safe' variant (HONEY-06), and the verdict !== 'safe'
    // early-return above means only a safe result reaches here.
    // Plan 25-19 (CLEAN-05, OD-76, D-04): the honeypot line reports this gating
    // result: Honeypot check: `passed (<evidence.method>)` (src/newTokenAlert.ts).
    // 25-REVIEW IN-08: the verdict !== 'safe' early return above narrows honeypotResult to the safe
    // variant, so its evidence carries the tax bps; no null arm is reachable.
    const safeEvidence = honeypotResult.evidence;

    if (!validMetadata || hasLimits || mutableResult.isMutable) {
        ctx.log.info(
            {
                token: targetToken,
                checks: {
                    // Plan 25-19 (CLEAN-05, D-05): the gating roundtrip's verdict and method, in place of the old constant.
                    honeypot: { verdict: honeypotResult.verdict, method: honeypotResult.evidence.method },
                    antibot: 'not checked',
                    blocklist: 'not checked',
                    validMetadata,
                    hasLimits,
                    mutable: mutableResult.isMutable,
                    mutableHits: mutableResult.hits,
                },
            },
            'Safety checks failed, skipping V3 snipe',
        );
        return null;
    }

    // 25-REVIEW PRE-A2 (OD-78, D-14): as on V2, the New V3 Token alert goes out only once the safety
    // bank has passed.
    await sendCtxAlert(
        ctx,
        buildV3NewTokenAlert({
            symbol,
            feeTier,
            hasLimits,
            targetToken,
            poolAddress,
            explorerUrl: ctx.chain.explorerUrl,
            honeypot: honeypotResult,
        }),
    );
    return { symbol, safeEvidence };
}

export async function snipeFloorV3(ctx: ChainContext, dex: DexConfigV3, targetToken: string, feeTier: number, amountIn: bigint): Promise<bigint | null> {
    // Calculate minOut via QuoterV2 with slippage (V3-03). Plan 24-11 Task 4 (AUD-BUY-003, OD-15,
    // D-09): fail closed exactly as the V2 path; no default of 0.
    let minOut: bigint;
    try {
        const quoteParams = {
            tokenIn: ctx.chain.wethAddress,
            tokenOut: targetToken,
            amountIn: amountIn,
            fee: feeTier,
            sqrtPriceLimitX96: 0n,
        };
        // Plan 28-06 (QUAL-03): the quoter through readContract (role shared).
        const [expectedOut] = await readContract(ctx, {
            address: dex.quoterAddress,
            abi: V3_QUOTER_V2_ABI,
            fn: 'quoteExactInputSingle',
            args: [quoteParams],
            runner: ctx.httpProvider,
            role: 'shared',
        });
        minOut = floorFromQuote(expectedOut, pctToBps(ROUTINE_SLIPPAGE_PERCENT));
    } catch (err) {
        await skipBuyNoFloor(ctx, targetToken, 'v3', err);
        return null;
    }
    return minOut;
}

export function v3SwapCallData(ctx: ChainContext, v3Router: Contract, targetToken: string, feeTier: number, amountIn: bigint, minOut: bigint): string[] {
    const swapParams = {
        tokenIn: ctx.chain.wethAddress,
        tokenOut: targetToken,
        fee: feeTier,
        recipient: ctx.wallet.address,
        amountIn: amountIn,
        amountOutMinimum: minOut,
        sqrtPriceLimitX96: 0n, // D-05: pass 0, rely on amountOutMinimum for slippage protection
    };

    // Use multicall for deadline enforcement on SwapRouter02 (Pitfall 1: no deadline in struct)
    const swapData = v3Router.interface.encodeFunctionData('exactInputSingle', [swapParams]);
    // Plan 24-11 Task 5 (AUD-BUY-033, D-52; UFV-08 agrees): refundETH() in the SAME multicall,
    // after the swap, so ETH a partial fill leaves in the router comes back to the wallet in this
    // transaction instead of waiting there for anyone to call refundETH (Uniswap's standard
    // pattern; the fork showed 0.0398 ETH of a 0.05 ETH buy left behind without it).
    const refundData = v3Router.interface.encodeFunctionData('refundETH', []);
    return [swapData, refundData];
}

export async function recordAndArmSnipeV3(ctx: ChainContext, dex: DexConfigV3, run: SnipeV3Run, v3Intent: BuyIntentHandle, realHash: string): Promise<void> {
    const { targetToken, poolAddress, feeTier, symbol, safeEvidence, finality } = run;
    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP3 (V3 path) — audit log only
    {
        const pauseStateCp3 = getPauseState.get() as { paused: number };
        if (pauseStateCp3.paused === 1) {
            ctx.log.info(
                { op: 'killswitch.cp3', token: targetToken, feeTier, reason: 'global-pause-after-submit' },
                'V3 CP3 pause-check: bundle already submitted',
            );
            // intentionally fall through — do NOT return; pause never panic-sells
        }
    }

    recordSnipe(ctx.chain.name);

    const buyRow: InsertTradeParams = {
        token: targetToken.toLowerCase(),
        chain: ctx.chain.name,
        action: 'buy',
        // D-RECORD-REAL-HASH (V3): persist the real reconciled hash atomically
        // at insert time (no schema change, no extra UPDATE). The
        // `?? 'mev_bundle'` null-guard is belt-and-suspenders; with the
        // Promise<string> return from 21.1-05 this is always the real hash.
        txHash: realHash ?? 'mev_bundle',
        block: null,
        timestamp: Math.floor(Date.now() / 1000),
        // Plan 24-09 Task 8 (AUD-DB-002, D-21): a buy row stores its native cost in wei.
        amountIn: ethers.parseEther(ctx.chain.snipeAmount).toString(),
        amountOut: null,
        gasCost: null,
        priceAtAction: null,
        status: 'pending',
        poolType: 'v3',
        feeTier: feeTier,
        dexName: dex.name,
    };
    // D-12 (plan 24-10, AUD-DB-004): the trades row and the intent link in one transaction.
    // Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): with the buy gas and the
    // pool's LP baseline in the same transaction (as on the V2 path).
    const record = await readBuyRecordInputs(ctx, dex, poolAddress, feeTier, realHash);
    const insertedTradeId = writeLandedBuy(v3Intent.id, buyRow, record);
    run.insertedTradeId = insertedTradeId;
    finality.bind(insertedTradeId);
    reportBuyRecordGaps(ctx, insertedTradeId, realHash, poolAddress, record);

    await sendCtxAlert(ctx, `*V3 Buy TX sent via ${ctx.chain.mevStrategy}* for \`${symbol}\` (fee: ${feeTier}bps)`);
    ctx.log.info({ token: targetToken, symbol, strategy: ctx.chain.mevStrategy, feeTier }, 'V3 MEV bundle submitted');
    // Plan 18-WR-07 fix-along: dropped the misleading "V3 TX confirmed"
    // log + alert (same rationale as V2 handler — see comment there).

    // Capture token balance for exit engine (D-07)
    const originalTokenAmount = await readContract(ctx, {
        address: targetToken,
        abi: ERC20_ABI,
        fn: 'balanceOf',
        args: [ctx.wallet.address],
        runner: ctx.wallet,
        role: 'held',
    });

    // Phase 19 / Plan 19-05 — parallel anti-rug attach (V3) through the shared
    // helper, which threads poolAddress + feeTier into registerAntiRugPosition
    // (and into its snapshot when the pre-row read failed). Baseline failure →
    // log + skip register; position is UNMONITORED but the standard exit
    // monitor remains active. Plan 24-10 Task 5 (AUD-BUY-020): the inserted row id.
    await armPositionMonitoring(
        ctx,
        dex,
        targetToken,
        poolAddress,
        insertedTradeId,
        originalTokenAmount,
        ctx.chain.snipeAmount,
        feeTier,
        record.baseline !== null,
        safeEvidence.sellTaxBps,
    );
    // D-12 (AUD-DB-004): in flight until recorded AND armed (as on the V2 path).
    endInFlightBuy(v3Intent.id);
}

export async function settleSnipeV3Error(ctx: ChainContext, run: SnipeV3Run, e: unknown): Promise<void> {
    const { targetToken, feeTier, symbol, finality, intent, insertedTradeId, submittedHash } = run;
    // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): as the V2 handler, the outcome
    // is decided from chain truth, no row is set 'failed' here, and the buy stays in flight until the
    // outcome routine has recorded it and made its first arming attempt.
    if (insertedTradeId !== null) finality.bind(insertedTradeId);
    else finality.unbind();
    await settleSnipeAfterError(ctx, {
        intent,
        err: e,
        poolType: 'v3',
        feeTier,
        token: targetToken,
        symbol,
        tradeId: insertedTradeId,
        realHash: submittedHash,
        sendStarted: finality.broadcast.sendStarted === true,
    });
    endInFlightBuy(intent?.id ?? null);
}
