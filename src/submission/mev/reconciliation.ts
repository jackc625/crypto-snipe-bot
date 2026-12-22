// src/utils/mevStrategies/reconciliation.ts
// Phase 21.1 / STOP-THE-LINE-02 — the single shared nonce-safe-retry +
// inclusion-reconciliation helper (D-SHARED-HELPER). The three MEV strategies
// (flashbots / bloXroute / passthrough — wired in plan 21.1-04) become thin
// wrappers that supply a per-strategy `submit` closure and call into
// `submitWithReconciliation`; this module owns:
//   - D-NONCE-SAFE-RETRY: re-fetch getTransactionCount('latest') each attempt;
//     STOP-and-reconcile when it advances past the submitted nonce (the
//     double-spend guard) — never base+attempt.
//   - D-RECONCILE-RECEIPT: receipt-primary, nonce-corroborating reconciliation.
//     status===1 → included, status===0 → mined-but-reverted (genuine failure,
//     NO same-nonce resubmit), receipt null + nonce check → not-landed /
//     landed-not-ours.
//   - D-CONFIRM-WINDOW: a bounded `while (Date.now() < deadline)` poll over
//     confirmWindowMs with its OWN pollMs sleep (NOT the provider's internal
//     pollingInterval).
//   - D-FEE-ESCALATION: per-retry maxPriorityFeePerGas bump, clamped to
//     min(the leg's tip ceiling, affordabilityBound) where the affordability
//     bound reserves the eventual sell on a buy so the exit leg can submit. If
//     even attempt-0 cannot afford the reserve → alert + throw before submitting
//     (Pitfall 7 — never strand the exit). The clamp is the FINAL authority on
//     the actually-submitted fee (CR-01 fix): the live market priority rate is
//     folded INTO the desired fee BEFORE the clamp (so the bid stays competitive)
//     and the strategies use AttemptContext.priorityFeeWei DIRECTLY with NO
//     second max() against the unclamped chain rate — that second max() is the
//     CR-01 bypass that defeated the ceiling on the buy path.
//   - D-ALERTS: every genuine-failure outcome logs a dotted `op:` + sendCtxAlert.
//
// The `MevStrategy` interface (types.ts) is UNCHANGED — this helper is an
// implementation detail behind it. Fee math reuses `applyGasMultiplier` from
// types.ts (do NOT reimplement). ethers v6 spellings ONLY — the v5 patterns
// banned by test/unit/ethersV5PatternsAbsent.test.ts (the v5 call-static
// accessor, the v5 big-number class, the v5 providers namespace, and the
// @ ethersproject scoped imports) are NOT used here; v6 uses
// contract.method.staticCall(...), native bigint, and top-level ethers exports.
import type { JsonRpcProvider, Wallet } from 'ethers';
import { ReplacementBelowBumpError } from './types.ts';
import { currentNonceLockScope } from '../../infra/concurrency/nonceAuthority.ts';
import { log, type ReconcileConfig, type ReconcileLogger, type ReconcileOutcome, type BroadcastHandle } from './reconcileConfig.ts';
import { type SubmitResult, type AttemptContext, freshNonce } from './bids.ts';
import {
    nonceAdvancedOutcome,
    previousAttemptBoundary,
    reportMissedEnd,
    resumeAt,
    sellBoundaryStep,
    sellWantsBoundary,
    yieldIfCannotLand,
    type AttemptTurns,
    type CannotLandWait,
    type ReconcileFeeInputs,
    type ReconcileRun,
} from './reconciliation.steps.ts';
import {
    belowBumpError,
    exhaustedError,
    landedOutcome,
    lostRace,
    notLanded,
    prepareAttempt,
    reconcileAttempt,
    recordAttempt,
    revertedOrNative,
} from './reconciliation.steps.attempt.ts';
export { MEV_RECONCILE_DEFAULTS, buildReconcileConfig } from './reconcileConfig.ts';
export type { ReconcileConfig, ReconcileLogger, ReconcileOutcome, BroadcastHandle } from './reconcileConfig.ts';
export {
    FeeMarketUnavailableError,
    GasPriceCeilingError,
    gasPriceCeiling,
    enforceGasPriceCeiling,
    capFeeToCeiling,
    publicFeeOverrides,
    feeMarketBaseWei,
    latestFeeMarket,
    L1_FEE_ORACLES,
    exitL1FeeWei,
    SELL_GAS_BASEFEE_BUFFER,
    computePublicExitReserveWei,
    computeAffordablePriorityFee,
} from './gasMath.ts';
export type { FeeMarket, AffordabilityInputs, AffordabilityResult, PublicExitReserveInputs } from './gasMath.ts';
export { classifyWaitError, attemptRequest, replacementBid, attemptBid, freshNonce, strategyHelperAlert, textOr } from './bids.ts';
export type { SubmitResult, WaitErrorClass, AttemptContext, FeeBid, BidCeilings, ReplacementBidResult } from './bids.ts';
export { startInclusionRecheck, reconcileInclusionBoundMs, reconcileInclusion } from './inclusion.ts';

/**
 * Shared nonce-safe-retry + inclusion-reconciliation loop for all MEV strategies
 * (D-NONCE-SAFE-RETRY + D-RECONCILE-RECEIPT + D-CONFIRM-WINDOW + D-FEE-ESCALATION).
 * Replaces the base+attempt loop entirely.
 *
 * Per attempt:
 *   1. Re-fetch getTransactionCount('latest') as THIS attempt's nonce. If it has
 *      advanced past the PREVIOUS attempt's submitted nonce → STOP and reconcile
 *      the previous signedTxHash (do NOT submit again — the double-spend guard).
 *   2. Compute the desired priorityFee = max(step × (attempt+1), the live
 *      market priority rate `feeInputs.chainPriorityWei`) and CLAMP it to
 *      min(ceiling, affordabilityBound) which always reserves sellGasLimit × fee.
 *      The clamped value is the FINAL submitted fee (CR-01 — strategies use it
 *      directly, no second max() vs the unclamped chain rate). If attempt-0
 *      cannot afford the reserve → alert + throw before submitting.
 *   3. Build the AttemptContext and call the per-strategy `submit`. If
 *      result.nativeConfirmed → return the signed hash (strategy keeps its own
 *      included-path op log).
 *   4. Else reconcile over the confirm-window:
 *        included      → op:'mev.reconcile.included' + return the real hash
 *        reverted      → alert + op:'mev.reconcile.mined-but-reverted' + throw
 *        landed-not-ours → alert + op:'mev.reconcile.landed-not-ours' + throw
 *        not-landed    → escalate (next attempt, refetched/same nonce) unless the
 *                        ceiling is already hit → alert + op:'mev.escalation.ceiling-hit' + throw
 *
 * @param submit   per-strategy: simulate (staticCall/eth_callBundle), then submit
 *                 at AttemptContext.nonce + priorityFee, returning the signed-tx
 *                 hash + nativeConfirmed. MUST NOT itself retry.
 * @param feeInputs supplies the affordability inputs that are constant across
 *                 attempts (wallet balance, baseFee, snipe value, buy gas limit)
 *                 PLUS `chainPriorityWei` — the live market priority rate
 *                 (already multiplier-scaled by the strategy). The helper folds
 *                 it into the desired fee BEFORE the affordability/ceiling clamp
 *                 so the bid stays competitive without escaping the clamp
 *                 (CR-01 fix — the clamp is the final authority on the submitted
 *                 fee; the strategies must NOT re-introduce the unclamped chain
 *                 rate via a second max()).
 * @returns the REAL on-chain tx hash once reconciled-included.
 * @throws  on mined-but-reverted, ceiling-hit-not-included, landed-not-ours, or
 *          attempt-0-unaffordable — each with a structured op + alert.
 */
export async function submitWithReconciliation(
    submit: (a: AttemptContext) => Promise<SubmitResult>,
    wallet: Wallet,
    provider: JsonRpcProvider,
    cfg: ReconcileConfig,
    feeInputs: ReconcileFeeInputs,
    logSink: ReconcileLogger = log,
    alert: (msg: string) => Promise<void> = async () => {},
    broadcast?: BroadcastHandle,
): Promise<string> {
    // AUD-TX-003 (OD-17, D-02): a buy escalation yields the wallet to an anti-rug exit queued in the
    // lock's priority lane (yieldRequested), but only once its current attempt can no longer land:
    // it waits with the strategy's own bound (Flashbots: head past the attempt's last target block),
    // re-decides the attempt from chain truth (receipt and nonce), and then gives up with
    // NONCE_LOCK_PREEMPTED, releasing the lock with no further attempt signed. An attempt that landed
    // is reported as landed, never dropped. The lock scope reads the live queue on every call.
    const buyScope = broadcast?.leg === 'buy' ? currentNonceLockScope(cfg.chain, wallet.address) : null;
    // AUD-EXIT-014 (OD-45, D-03): a private SELL escalation acts at an attempt boundary, once its
    // current attempt can no longer land (Flashbots: head past its last target block, then no receipt
    // and nonce not advanced, decided through reconcileInclusion), in one of two ways. Upgraded by an
    // anti-rug exit of the same token (broadcast.upgradeRequested), it ends with
    // EscalationUpgradedError so the exit continues with anti-rug settings under the same lock hold. A
    // routine one with a priority waiter queued behind it steps aside (the waiter runs), then resumes
    // with its remaining budget and a re-read nonce (D-03). A public-route attempt has no "can no longer
    // land" wait, so it never acts mid-flight (Pitfall 12: it settles first). A landed attempt is
    // reported as landed.
    //
    // The nonce after a step-aside (D-03 "then the routine sell continues with a re-read nonce"): the
    // previous attempt was decided not landed BEFORE the hand-over (head past its last target block,
    // no receipt, nonce not advanced), so it can never land, and the priority op is expected to
    // consume that nonce. On resuming, the previous hash is reconciled once more without resubmitting
    // (a receipt found now, against every expectation, is reported for what it is: landed or reverted);
    // with no receipt the advanced nonce is the priority op's, and the escalation goes on at the
    // re-read nonce. Taking that advanced nonce as a lost race (the plain nonce-advanced branch) would
    // end the sell with a false "landed-not-ours" alarm and skip its public fallback every time.
    // After its LAST attempt (no further attempt follows) a routine sell does not step aside: its
    // escalation ends at once, and the decided attempt is cleared from the caller's handle, so the
    // no-double-sell guard does not read the nonce the priority op is about to consume as a sale of ours
    // (that would skip the public fallback). Since plan 24-27 (AUD-EXIT-034) that guard runs inside the
    // private sell's lock hold (src/exitEngine.ts submitPrivateSell's afterMiss), so the lock is released
    // once the guard decided. Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625; replaces D-466): the
    // guard does not run a second confirm window. It waits only until the head is past the last
    // attempt's Flashbots lastTargetBlock (a bounded wait), reconciles that attempt once with window 0
    // and releases the lock, so a queued priority op waits at most that residual wait. Basis: under the
    // lock the public fallback signs at the same nonce, so a late private landing and the fallback
    // cannot both mine.
    // The AUD-EXIT-014 attempt-boundary rules apply to the private sell escalation (escalatePrivateSell
    // sets sellEscalation), not to every send on a sell leg (plan 24-12: the leg is the fee leg).
    const sellScope = broadcast?.sellEscalation === true ? currentNonceLockScope(cfg.chain, wallet.address) : null;
    const run: ReconcileRun = {
        wallet,
        provider,
        cfg,
        feeInputs,
        logSink,
        alert,
        broadcast,
        buyScope,
        // AUD-TX-010 (D-17): the leg also names the knob that bounds the bid in the operator texts.
        feeLeg: broadcast?.leg ?? 'buy',
        sellScope,
        upgradeRequested: broadcast?.sellEscalation === true ? (broadcast.upgradeRequested ?? null) : null,
        prevSubmittedNonce: null,
        prevSignedTxHash: null,
        lastSignedBid: null,
        prevLastTargetBlock: null,
        prevWaitUntilCannotLand: null,
        prevLenderHashes: null,
        lostRaceResigned: false,
        resumeNonce: null,
    };
    const missedEnd = (cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string): Promise<void> =>
        reportMissedEnd(run, cause, attempts, msg);
    /** null: no yield (none requested, or the attempt could still land); else the attempt's outcome, or a throw. */
    const preemptIfCannotLand = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: CannotLandWait,
        attempt: number,
    ): Promise<ReconcileOutcome | null> => {
        if (buyScope === null || !waitUntilCannotLand || !buyScope.yieldRequested()) return null;
        return yieldIfCannotLand(run, buyScope.held, hash, submittedNonce, waitUntilCannotLand, attempt);
    };
    /**
     * null: nothing to do (or the attempt could still land); 'stepped-aside'; 'decided-not-landed'
     * (no further attempt follows, see above); else the attempt's outcome, or a throw.
     */
    const sellBoundary = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: CannotLandWait,
        attempt: number,
        more: boolean,
    ): Promise<ReconcileOutcome | 'stepped-aside' | 'decided-not-landed' | null> => {
        if (broadcast?.sellEscalation !== true || !waitUntilCannotLand || !sellWantsBoundary(run)) return null;
        return sellBoundaryStep(run, hash, submittedNonce, waitUntilCannotLand, attempt, more);
    };
    /** The wallet's 'latest' nonce read past ethers' request cache (see the exported freshNonce). */
    const walletFreshNonce = (): Promise<number> => freshNonce(provider, wallet.address);
    const resumeAfterStepAside = (hash: string, submittedNonce: number, attempt: number): Promise<{ decided: ReconcileOutcome } | { nonce: number }> =>
        resumeAt(run, hash, submittedNonce, attempt);
    const turns: AttemptTurns = { preemptIfCannotLand, sellBoundary, resumeAfterStepAside };

    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
        // (1) Re-fetch 'latest' as THIS attempt's nonce (D-NONCE-SAFE-RETRY).
        // Plan 24-12 Task 12 (D-57, D-04; the 24-05 step-aside rule widened to every attempt): read past ethers'
        // 250 ms identical-request cache. The settle helper returns at a transaction's first receipt, so the next
        // signing op can start within 250 ms of a nonce read taken just before that transaction mined (a
        // takeover consumed the lent nonce, or our own previous send landed); a cached read would give back the
        // consumed nonce and the attempt would be signed on it (a bundle that can never land, read as
        // landed-not-ours, so an anti-rug exit would fail safe without selling).
        let nonce = run.resumeNonce ?? (await walletFreshNonce());
        run.resumeNonce = null;

        // If the nonce advanced past what we last submitted, something landed →
        // STOP and reconcile the previous signed hash. NEVER submit a new tx here
        // (that is the double-spend the base+attempt scheme caused).
        if (run.prevSubmittedNonce !== null && run.prevSignedTxHash !== null && nonce > run.prevSubmittedNonce) {
            const landed = await nonceAdvancedOutcome(run, run.prevSignedTxHash, run.prevSubmittedNonce, nonce, attempt);
            if (landed !== null) return landed;
        }

        // AUD-TX-003 (D-02): before signing a further buy attempt, yield to a queued anti-rug exit once
        // the previous attempt can no longer land (a late landing found here is reported as landed).
        if (run.prevSubmittedNonce !== null && run.prevSignedTxHash !== null) {
            const prev = await previousAttemptBoundary(run, turns, run.prevSignedTxHash, run.prevSubmittedNonce, attempt);
            if (prev !== null && 'landed' in prev) return prev.landed;
            if (prev !== null) nonce = prev.nonce;
        }

        const { a, aff, ceilingHit } = await prepareAttempt(run, attempt, nonce);
        // (3) Submit this attempt via the per-strategy closure.
        let result: SubmitResult;
        try {
            result = await submit(a);
        } catch (err) {
            if (!(err instanceof ReplacementBelowBumpError)) throw err;
            throw await belowBumpError(run, err, attempt);
        }
        recordAttempt(run, result);
        const confirmed = await revertedOrNative(run, result, attempt);
        if (confirmed !== undefined) return confirmed;

        // (4) Native confirm did NOT report success → reconcile against chain state. AUD-TX-003 (D-02):
        // for a buy that can yield, the confirm window ends early once an anti-rug exit waits; the
        // attempt is then decided only once it can no longer land (preemptIfCannotLand), and if the
        // exit left the queue meanwhile the full window runs after all.
        const outcome = await reconcileAttempt(run, turns, result, attempt, !ceilingHit && attempt < cfg.maxRetries);

        if (outcome.outcome === 'lost-race') {
            await lostRace(run, result, outcome.hash, attempt);
            attempt--;
            continue;
        }

        const landed = await landedOutcome(run, result, outcome, attempt);
        if (landed !== undefined) return landed;
        await notLanded(run, missedEnd, aff, ceilingHit, attempt);
    }

    throw await exhaustedError(run, missedEnd);
}
