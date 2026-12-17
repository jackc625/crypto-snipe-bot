import { ethers, Contract } from 'ethers';
import { ROUTINE_SLIPPAGE_PERCENT } from '../config/envNumber.ts';
import {
    isLiquidityLockedForChain,
    simulateSwapForChain,
    isLiquiditySufficientForChain,
    isKnownBadTokenForChain,
    checkTokenMetadataForChain,
    hasMaxWalletOrTxLimitsForChain,
} from '../safety/tokenSafety.ts';
import { simulateHoneypotRoundtrip } from '../safety/honeypot/index.ts';
import { isMutableTokenForChain } from '../safety/honeypot/bytecodeScan.ts';
import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { buildV2NewTokenAlert } from './newTokenAlert.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { isTokenSniped, getPauseState } from '../infra/db/index.ts';
import type { InsertTradeParams } from '../infra/db/index.ts';
import { ROUTER_ABI, ERC20_ABI, PAIR_ABI } from '../infra/abis.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { recordSnipe, reserveRiskBudget, releaseRiskBudget } from '../risk/riskManager.ts';
import { floorFromQuote, pctToBps } from '../submission/minOut.ts';
import { enforceEntryExitAffordability } from './affordabilityGate.ts';
import { readBuyRecordInputs, writeLandedBuy, reportBuyRecordGaps } from './buyRecord.ts';
import { endInFlightBuy, claimBuy, releaseBuyClaim, type BuyAttempt, type BuyHandlerOutcome } from './buyState.ts';
import { armPositionMonitoring } from './armPosition.ts';
import { submitBuyTx, type BuyIntentHandle } from './submitBuy.ts';
import { skipIfNotWrappedNative, skipBuyNoFloor, buyFinalityWatch, freshSnipeDeadline } from './buyFinality.ts';
import { settleSnipeAfterError } from './snipeOutcome.ts';

// ---------------------------------------------------------------------------
// Chain-aware pair handler
// ---------------------------------------------------------------------------

export async function handleNewPairForChain(
    ctx: ChainContext,
    dex: DexConfigV2,
    token0: string,
    token1: string,
    pairAddress: string,
): Promise<BuyHandlerOutcome> {
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): claim chain:token before the first await; the
    // claim is released when the handler returns (see claimBuy).
    const claimed = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;
    const claim = claimBuy(ctx, claimed, 'v2:' + dex.name);
    if (claim === null) return 'skipped-transient';
    const attempt: BuyAttempt = { reservation: null };
    try {
        return (await snipeNewPair(ctx, dex, token0, token1, pairAddress, attempt)) ?? 'evaluated';
    } finally {
        // Plan 24-10 Task 7 (D-13): a reservation not handed to an intent row is released on every
        // path (a skip, a gate, a failure, NONCE_LOCK_PREEMPTED, a lock wait that gave up).
        releaseRiskBudget(attempt.reservation);
        releaseBuyClaim(claim);
    }
}

async function snipeNewPair(
    ctx: ChainContext,
    dex: DexConfigV2,
    token0: string,
    token1: string,
    pairAddress: string,
    attempt: BuyAttempt,
): Promise<'skipped-transient' | void> {
    // Plan 24-11 Task 7 (AUD-BUY-027, OD-30, D-14): only a wrapped-native pair is judged and bought.
    if (skipIfNotWrappedNative(ctx, token0, token1, { pair: pairAddress, dex: dex.name, route: 'v2' })) return;

    const targetToken = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;

    if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {
        ctx.log.info({ token: targetToken }, 'Already sniped token, skipping');
        await sendCtxAlert(ctx, `*Already sniped token:* \`${targetToken}\``);
        return;
    }

    ctx.log.info({ pair: pairAddress, dex: dex.name }, 'New pair detected');

    // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the risk gate checks and reserves this buy's slot
    // and exposure here, before the handler's first await, so concurrent handlers for different tokens
    // cannot all pass it (was: canSnipe after the known-bad lookup, nothing reserved until the trades
    // row, many awaits later). Per D-13 the known-bad lookup now runs after it.
    const reserved = reserveRiskBudget(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital);
    if (!reserved.reservation) {
        const riskResult = reserved.result;
        ctx.log.warn({ token: targetToken, reason: riskResult.reason, details: riskResult.details }, 'Risk check failed, skipping snipe');
        await sendCtxAlert(ctx, `*Risk: ${riskResult.details}* -- skipping \`${targetToken}\``);
        return 'skipped-transient';
    }
    attempt.reservation = reserved.reservation;

    const isBad = await isKnownBadTokenForChain(ctx, targetToken);
    if (isBad) {
        ctx.log.info({ token: targetToken }, 'Known bad token or creator, skipping');
        await sendCtxAlert(ctx, `*Known bad token or creator* \`${targetToken}\``);
        return;
    }

    // Risk management gate (per D-13 -- all risk rules checked before safety pipeline): checked and
    // reserved above, before the first await (plan 24-10 Task 7).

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
        return;
    }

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

    const tokenContract = new Contract(targetToken, ERC20_ABI, ctx.httpProvider);

    let symbol = '?',
        name = '?',
        decimals = 18;
    try {
        [symbol, name, decimals] = await Promise.all([tokenContract.symbol(), tokenContract.name(), tokenContract.decimals()]);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken }, 'Failed to fetch token metadata, using defaults');
    }

    const lp = new Contract(pairAddress, PAIR_ABI, ctx.httpProvider);

    let nativeLiquidity = '?';
    try {
        const [token0Addr, reserves] = await Promise.all([lp.token0(), lp.getReserves()]);

        const wethReserve = token0Addr.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? reserves.reserve0 : reserves.reserve1;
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
        return;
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

    ctx.log.info({ token: targetToken, symbol }, 'All safety checks passed, buying');

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP1 — post-safety-bank pause check.
    // Pause flag set → return BEFORE bundle construction. No expensive RPC/MEV work.
    {
        const pauseStateCp1 = getPauseState.get() as { paused: number };
        if (pauseStateCp1.paused === 1) {
            ctx.log.info({ op: 'killswitch.cp1', token: targetToken, reason: 'global-pause' }, 'CP1 pause-check: aborting before bundle construction');
            return;
        }
    }

    const path = [ctx.chain.wethAddress, targetToken];
    // AUD-BUY-018 (OD-32, D-16): the first build's deadline; every build (each escalation attempt)
    // takes its own fresh one, recorded on the intent and the reorg repair before it is signed.
    const deadline = freshSnipeDeadline();
    // AUD-TX-012: the reorg repair of this buy (its validity window ends at the swap deadline).
    const finality = buyFinalityWatch(ctx, targetToken, deadline);
    const amountIn = ethers.parseEther(ctx.chain.snipeAmount);

    const dexRouter = new Contract(dex.routerAddress, ROUTER_ABI, ctx.wallet);

    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): fail closed. A quote that fails or is 0, or a
    // slippage setting that leaves no floor, skips the buy at once with an alert; there is no retry and
    // no default of 0 (was: minOut 0n on any failure, an unbounded swap). The floor is integer basis
    // points through the one helper (floorFromQuote: rounded down, never above the quote, never 0).
    let minOut: bigint;
    try {
        const amountsOut = await dexRouter.getAmountsOut(amountIn, path);
        minOut = floorFromQuote(amountsOut[1], pctToBps(ROUTINE_SLIPPAGE_PERCENT));
    } catch (err) {
        await skipBuyNoFloor(ctx, targetToken, 'v2', err);
        return;
    }

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP2 — post-bundle-build, pre-submit.
    // Pause flag set → discard built bundle, do NOT submit.
    // WR-01 NOTE: there is a TOCTOU window between the pause-read here and the
    // network call inside sendTxWithRetry (microseconds to seconds depending on
    // event-loop saturation and MEV strategy). A pause flipped DURING that
    // window will NOT abort the in-flight submit — there is no abort signal
    // threaded into sendTxWithRetry. CP3 below logs (audit only) the
    // after-the-fact case; pause never panic-sells per D-PAUSE-SHAPE.
    {
        const pauseStateCp2 = getPauseState.get() as { paused: number };
        if (pauseStateCp2.paused === 1) {
            ctx.log.info({ op: 'killswitch.cp2', token: targetToken, reason: 'global-pause' }, 'CP2 pause-check: discarding bundle before submit');
            return;
        }
    }

    // Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE): buy-time
    // entry affordability gate — JUST BEFORE the buy submit. NEVER enter a position
    // the wallet cannot guarantee an exit from (worst-case normal-priced public
    // sell + buffer). Fails CLOSED on RPC error inside the gate; on a refuse it
    // alerts (D-ALERTS) and we SKIP the buy. This is the thin-wallet trap (Finding
    // A) made impossible to ENTER.
    // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): the pair-event snipe
    // path is mode 'snipe' — it reserves ZERO public-buy gas it will never use (a
    // genuine snipe NEVER auto-goes-public; D-BUY-INCLUSION-PRIVATE-FIRST).
    if (!(await enforceEntryExitAffordability(ctx, targetToken, 'snipe'))) {
        return;
    }

    // D-12 (plan 24-10, AUD-DB-004): the buy's write-ahead intent; submitBuyTx writes it inside the
    // nonce lock before the strategy runs and records every signed hash before its send.
    const intent: BuyIntentHandle = {
        token: targetToken.toLowerCase(),
        source: 'snipe-v2',
        poolType: 'v2',
        dexName: dex.name,
        feeTier: null,
        pairOrPool: pairAddress,
        amountInWei: amountIn,
        deadlineTs: deadline,
        id: null,
        reservation: attempt.reservation,
    };
    // AUD-BUY-002 (OD-27, OD-6, D-12): what the catch needs to decide the outcome from chain truth.
    let insertedTradeId: number | null = null;
    let submittedHash: string | null = null;
    try {
        // D-RECORD-REAL-HASH: capture the REAL on-chain tx hash the strategy now
        // returns (post-21.1-04 it reconciles late inclusion to the real hash;
        // post-21.1-05 sendTxWithRetry's type is Promise<string>) so the buy row
        // records it instead of the 'mev_bundle' placeholder — restoring the
        // position-tracking auditability the LADYS false-negative destroyed.
        // WR-01 (21.2-13): the buy submit routes through withNonceLock via
        // submitBuyTx so it serializes with every other same-wallet signing site.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-INCLUSION-PRIVATE-FIRST): mode 'snipe' —
        // private-only. The hardened multi-builder private inclusion (plan 01) is the
        // ONLY lever; a snipe NEVER reaches a public buy. On a genuine not-landed /
        // ceiling-hit the strategy THROWS → the catch below fails clean (no trades
        // row, zero spend) + a structured op:'buy.snipe.fail-clean' alert.
        const realHash = await submitBuyTx(
            ctx,
            () => {
                // AUD-BUY-018 (OD-32, D-16): a fresh deadline for this build (attempt), on the intent
                // (each signed hash's validity window) and the reorg repair.
                const attemptDeadline = freshSnipeDeadline();
                intent.deadlineTs = attemptDeadline;
                finality.setDeadline(attemptDeadline);
                return ctx.wallet.populateTransaction({
                    to: dex.routerAddress,
                    data: dexRouter.interface.encodeFunctionData('swapExactETHForTokens', [minOut, path, ctx.wallet.address, attemptDeadline]),
                    value: amountIn,
                });
            },
            finality.broadcast,
            intent,
        );
        submittedHash = realHash;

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
            txHash: realHash ?? 'mev_bundle',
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
        insertedTradeId = writeLandedBuy(intent.id, buyRow, record);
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
        const exitTokenContract = new Contract(targetToken, ERC20_ABI, ctx.wallet);
        const originalTokenAmount: bigint = await exitTokenContract.balanceOf(ctx.wallet.address);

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
    } catch (e) {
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
}
