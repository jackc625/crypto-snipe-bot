import { ethers, Contract } from 'ethers';
import { isKnownBadTokenForChain } from '../safety/tokenSafety.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { isTokenSniped, getPauseState } from '../infra/db/index.ts';
import { V3_SWAP_ROUTER_ABI } from '../infra/abis.ts';
import type { DexConfigV3, ChainContext } from '../chain/index.ts';
import { reserveRiskBudget, releaseRiskBudget } from '../risk/riskManager.ts';
import { enforceEntryExitAffordability } from './affordabilityGate.ts';
import { claimBuy, releaseBuyClaim, type BuyAttempt, type BuyHandlerOutcome } from './buyState.ts';
import { submitBuyTx, type BuyIntentHandle } from './submitBuy.ts';
import { skipIfNotWrappedNative, buyFinalityWatch, freshSnipeDeadline } from './buyFinality.ts';
import {
    type SnipeV3Run,
    liquidityGateV3,
    honeypotGateV3,
    safetyBankV3,
    snipeFloorV3,
    v3SwapCallData,
    recordAndArmSnipeV3,
    settleSnipeV3Error,
} from './snipeV3.steps.ts';

// ---------------------------------------------------------------------------
// V3 pool handler (parallel to handleNewPairForChain)
// ---------------------------------------------------------------------------

export async function handleNewV3PoolForChain(
    ctx: ChainContext,
    dex: DexConfigV3,
    token0: string,
    token1: string,
    feeTier: number,
    poolAddress: string,
    blockNumber: number,
    // Plan 24-11 Task 3 (AUD-BUY-017, OD-31, D-11): 'mint-wait' (a pool the factory just created:
    // wait for its first Mint, as before) or 'present' (an existing pool whose current liquidity the
    // caller already judged with v3LiquidityGate, the Telegram alpha path): no Mint wait.
    liquidity: 'mint-wait' | 'present' = 'mint-wait',
): Promise<BuyHandlerOutcome> {
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): the same chain:token claim as the V2 handler, so a
    // V2 pair and a V3 pool of one token are one buy.
    const claimed = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;
    const claim = claimBuy(ctx, claimed, 'v3:' + dex.name);
    if (claim === null) return 'skipped-transient';
    const attempt: BuyAttempt = { reservation: null };
    try {
        return (await snipeNewV3Pool(ctx, dex, token0, token1, feeTier, poolAddress, blockNumber, attempt, liquidity)) ?? 'evaluated';
    } finally {
        releaseRiskBudget(attempt.reservation);
        releaseBuyClaim(claim);
    }
}

async function snipeNewV3Pool(
    ctx: ChainContext,
    dex: DexConfigV3,
    token0: string,
    token1: string,
    feeTier: number,
    poolAddress: string,
    blockNumber: number,
    attempt: BuyAttempt,
    liquidity: 'mint-wait' | 'present',
): Promise<'skipped-transient' | undefined> {
    // Plan 24-11 Task 7 (AUD-BUY-027, OD-30, D-14): only a wrapped-native pool is judged and bought.
    if (skipIfNotWrappedNative(ctx, token0, token1, { pool: poolAddress, dex: dex.name, route: 'v3', feeTier })) return;

    const targetToken = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;

    // D-07: First pool wins dedup -- same isAlreadySniped check as V2, cross-DEX dedup
    if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {
        ctx.log.info({ token: targetToken, feeTier }, 'Already sniped token (cross-DEX dedup), skipping V3 pool');
        return;
    }

    ctx.log.info({ pool: poolAddress, dex: dex.name, feeTier }, 'New V3 pool detected');

    // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the risk gate checks and reserves here, before the
    // first await (was: after the liquidity wait and the known-bad lookup), as on the V2 path.
    const reserved = reserveRiskBudget(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital);
    if (!reserved.reservation) {
        const riskResult = reserved.result;
        ctx.log.warn({ token: targetToken, reason: riskResult.reason, details: riskResult.details }, 'Risk check failed, skipping V3 snipe');
        await sendCtxAlert(ctx, `*Risk: ${String(riskResult.details)}* -- skipping V3 \`${targetToken}\``);
        return 'skipped-transient';
    }
    attempt.reservation = reserved.reservation;

    if (!(await liquidityGateV3(ctx, dex, targetToken, feeTier, poolAddress, blockNumber, liquidity))) return;

    const isBad = await isKnownBadTokenForChain(ctx, targetToken);
    if (isBad) {
        ctx.log.info({ token: targetToken }, 'Known bad token or creator, skipping');
        await sendCtxAlert(ctx, `*Known bad token or creator* \`${targetToken}\``);
        return;
    }

    // Risk management gate (per D-13)
    // The V3 risk gate: checked and reserved above, before the first await (plan 24-10 Task 7).

    const honeypotResult = await honeypotGateV3(ctx, dex, targetToken, feeTier);
    if (honeypotResult === null) return;

    const passed = await safetyBankV3(ctx, targetToken, feeTier, poolAddress, honeypotResult);
    if (passed === null) return;
    const { symbol, safeEvidence } = passed;

    ctx.log.info({ token: targetToken, symbol, feeTier }, 'All V3 safety checks passed, buying');

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP1 (V3 path)
    {
        const pauseStateCp1 = getPauseState.get() as { paused: number };
        if (pauseStateCp1.paused === 1) {
            ctx.log.info(
                { op: 'killswitch.cp1', token: targetToken, feeTier, reason: 'global-pause' },
                'V3 CP1 pause-check: aborting before V3 bundle construction',
            );
            return;
        }
    }

    const amountIn = ethers.parseEther(ctx.chain.snipeAmount);

    const minOut = await snipeFloorV3(ctx, dex, targetToken, feeTier, amountIn);
    if (minOut === null) return;

    // AUD-TX-012: the reorg repair of this buy (its validity window ends at the swap deadline set
    // below, now + 60 s).
    const finality = buyFinalityWatch(ctx, targetToken, freshSnipeDeadline());
    // AUD-BUY-002 (OD-27, OD-6, D-12): what the catch needs to decide the outcome from chain truth.
    const run: SnipeV3Run = { targetToken, poolAddress, feeTier, symbol, safeEvidence, finality, intent: null, insertedTradeId: null, submittedHash: null };
    try {
        // V3-03: Buy via SwapRouter02 exactInputSingle with multicall deadline wrapper
        const v3Router = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI, ctx.wallet);
        // AUD-BUY-018 (OD-32, D-16): the first build's deadline; every build takes its own fresh one.
        const deadline = freshSnipeDeadline();
        const [swapData, refundData] = v3SwapCallData(ctx, v3Router, targetToken, feeTier, amountIn, minOut);

        // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP2 (V3 path)
        // WR-01 NOTE: TOCTOU window between this pause-read and the network
        // call inside sendTxWithRetry — pause flipped during that window will
        // NOT abort the in-flight submit. CP3 logs the after-the-fact case.
        {
            const pauseStateCp2 = getPauseState.get() as { paused: number };
            if (pauseStateCp2.paused === 1) {
                ctx.log.info(
                    { op: 'killswitch.cp2', token: targetToken, feeTier, reason: 'global-pause' },
                    'V3 CP2 pause-check: discarding V3 bundle before submit',
                );
                return;
            }
        }

        // Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE): buy-time
        // entry affordability gate on the V3 path — identical posture to V2. The
        // thin-wallet trap is the same on both paths, so the gate (single source of
        // truth in preflight.checkEntryExitAffordability) guards BOTH. Fails CLOSED
        // on RPC error; on a refuse it alerts (D-ALERTS) and SKIPS the buy.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): the V3 pair-event
        // snipe path is mode 'snipe' — identical posture to V2; reserves ZERO
        // public-buy gas (a snipe never auto-goes-public; D-BUY-INCLUSION-PRIVATE-FIRST).
        if (!(await enforceEntryExitAffordability(ctx, targetToken, 'snipe'))) {
            return;
        }

        // D-RECORD-REAL-HASH (V3): capture the real on-chain hash the strategy
        // returns so the V3 buy row records it instead of the 'mev_bundle'
        // placeholder (see the V2 analog above; CONTEXT names both bot.ts:429 V2
        // and :728 V3 for consistent landed-buy auditability).
        // WR-01 (21.2-13): the V3 buy submit routes through withNonceLock via
        // submitBuyTx (identical posture to V2) so it serializes with every other
        // same-wallet signing site.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-INCLUSION-PRIVATE-FIRST): mode 'snipe' —
        // private-only. A snipe NEVER reaches a public buy; on a not-landed/ceiling-hit
        // throw the catch fails clean (no trades row, zero spend) + the fail-clean alert.
        // D-12 (plan 24-10, AUD-DB-004): the buy's write-ahead intent (as on the V2 path).
        const v3Intent: BuyIntentHandle = {
            token: targetToken.toLowerCase(),
            source: 'snipe-v3',
            poolType: 'v3',
            dexName: dex.name,
            feeTier,
            pairOrPool: poolAddress,
            amountInWei: amountIn,
            deadlineTs: deadline,
            id: null,
            reservation: attempt.reservation,
        };
        run.intent = v3Intent;
        const realHash = await submitBuyTx(
            ctx,
            () => {
                // AUD-BUY-018 (OD-32, D-16): a fresh deadline for this build (attempt).
                const attemptDeadline = freshSnipeDeadline();
                v3Intent.deadlineTs = attemptDeadline;
                finality.setDeadline(attemptDeadline);
                return ctx.wallet.populateTransaction({
                    to: dex.swapRouterAddress,
                    data: v3Router.interface.encodeFunctionData('multicall', [attemptDeadline, [swapData, refundData]]),
                    value: amountIn, // Pitfall 5: send ETH value since tokenIn is WETH
                });
            },
            finality.broadcast,
            v3Intent,
        );
        run.submittedHash = realHash;
        await recordAndArmSnipeV3(ctx, dex, run, v3Intent, realHash);
    } catch (e) {
        await settleSnipeV3Error(ctx, run, e);
    }
}
