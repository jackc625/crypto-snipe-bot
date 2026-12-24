import { ethers, Contract } from 'ethers';
import { isKnownBadTokenForChain } from '../safety/tokenSafety.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { isTokenSniped, getPauseState } from '../infra/db/index.ts';
import { ROUTER_ABI } from '../infra/abis.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { reserveRiskBudget, releaseRiskBudget } from '../risk/riskManager.ts';
import { enforceEntryExitAffordability } from './affordabilityGate.ts';
import { claimBuy, releaseBuyClaim, type BuyAttempt, type BuyHandlerOutcome } from './buyState.ts';
import { submitBuyTx, type BuyIntentHandle } from './submitBuy.ts';
import { skipIfNotWrappedNative, buyFinalityWatch, freshSnipeDeadline } from './buyFinality.ts';
import { type SnipeV2Run, honeypotGateV2, safetyBankV2, snipeFloorV2, recordAndArmSnipeV2, settleSnipeV2Error } from './snipeV2.steps.ts';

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
): Promise<'skipped-transient' | undefined> {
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
        await sendCtxAlert(ctx, `*Risk: ${String(riskResult.details)}* -- skipping \`${targetToken}\``);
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

    const honeypotResult = await honeypotGateV2(ctx, dex, targetToken);
    if (honeypotResult === null) return;

    const passed = await safetyBankV2(ctx, dex, targetToken, pairAddress, honeypotResult);
    if (passed === null) return;
    const { symbol, safeEvidence } = passed;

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

    const minOut = await snipeFloorV2(ctx, dex.routerAddress, amountIn, path, targetToken);
    if (minOut === null) return;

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
    const run: SnipeV2Run = { targetToken, pairAddress, symbol, safeEvidence, intent, finality, insertedTradeId: null, submittedHash: null };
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
        run.submittedHash = realHash;
        await recordAndArmSnipeV2(ctx, dex, run, realHash);
    } catch (e) {
        await settleSnipeV2Error(ctx, run, e);
    }
}
