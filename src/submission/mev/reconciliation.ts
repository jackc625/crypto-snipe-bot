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
import type { JsonRpcProvider, Wallet, TransactionReceipt } from 'ethers';
import { EscalationUpgradedError, ReplacementBelowBumpError } from './types.ts';
import { NonceLockError, currentNonceLockScope } from '../../infra/concurrency/nonceAuthority.ts';
import { log, type ReconcileConfig, type ReconcileLogger, type ReconcileOutcome, type BroadcastHandle } from './reconcileConfig.ts';
import { computeAffordablePriorityFee } from './gasMath.ts';
import { type SubmitResult, type AttemptContext, type FeeBid, freshNonce } from './bids.ts';
import { startInclusionRecheck, reconcileInclusion, budgetExhaustedMessage, resolveOutcome } from './inclusion.ts';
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
export { classifyWaitError, attemptRequest, replacementBid, attemptBid, freshNonce, strategyHelperAlert } from './bids.ts';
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
    feeInputs: {
        walletBalanceWei: bigint;
        baseFeeWei: bigint;
        snipeValueWei: bigint;
        buyGasLimit: bigint;
        /** Live market priority rate (already multiplier-scaled by the strategy);
         *  folded into the desired fee BEFORE the clamp (CR-01). 0n if unknown. */
        chainPriorityWei: bigint;
        /** AUD-TX-021 (D-17): the eventual sell's L1 data fee (exitL1FeeWei: Base; 0n elsewhere). */
        l1ExitFeeWei: bigint;
    },
    logSink: ReconcileLogger = log,
    alert: (msg: string) => Promise<void> = async () => {},
    broadcast?: BroadcastHandle,
): Promise<string> {
    // The nonce the PREVIOUS attempt submitted (so we can detect advancement).
    let prevSubmittedNonce: number | null = null;
    let prevSignedTxHash: string | null = null;
    /** AUD-TX-018: the fee fields of the last attempt the strategy signed, and its nonce (kept across a step-aside). */
    let lastSignedBid: { nonce: number; bid: FeeBid } | null = null;
    let prevLastTargetBlock: number | null = null;
    // Plan 24-27 slice 6 (AUD-EXIT-047): the end of an escalation that missed (the tip ceiling or the affordability bound
    // reached, or the attempt budget run out). It is recorded on the handle (BroadcastHandle.missed) and alerted here,
    // unless the caller alerts it itself (missAlertByCaller: the exit's private sell, whose public fallback follows and
    // whose alert is sent once per failure streak).
    const missedEnd = async (cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string): Promise<void> => {
        if (broadcast) broadcast.missed = { cause, attempts };
        if (broadcast?.missAlertByCaller === true) return;
        await alert(msg);
    };
    // AUD-TX-012 (OD-54, D-04): every inclusion this helper reports is provisional; when the caller's
    // handle carries the chain's finality config (src/utils/txManager.ts), it is re-checked at depth
    // in the background and the caller's onFinality gets the outcome. Reporting is not delayed.
    const watchInclusion = (hash: string, submittedNonce: number, receipt: TransactionReceipt | null | undefined, lastTargetBlock: number | null): void => {
        if (!broadcast?.finality) return;
        startInclusionRecheck({
            hash,
            submittedNonce,
            receipt,
            lastTargetBlock,
            wallet,
            provider,
            finality: broadcast.finality,
            onFinality: broadcast.onFinality,
            logSink,
        });
    };

    // AUD-TX-003 (OD-17, D-02): a buy escalation yields the wallet to an anti-rug exit queued in the
    // lock's priority lane (yieldRequested), but only once its current attempt can no longer land:
    // it waits with the strategy's own bound (Flashbots: head past the attempt's last target block),
    // re-decides the attempt from chain truth (receipt and nonce), and then gives up with
    // NONCE_LOCK_PREEMPTED, releasing the lock with no further attempt signed. An attempt that landed
    // is reported as landed, never dropped. The lock scope reads the live queue on every call.
    const buyScope = broadcast?.leg === 'buy' ? currentNonceLockScope(cfg.chain, wallet.address) : null;
    // AUD-TX-010 (D-17): the leg also names the knob that bounds the bid in the operator texts.
    const feeLeg = broadcast?.leg ?? 'buy';
    let prevWaitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null = null;
    /** AUD-TX-050: the previous attempt's lender hashes (a takeover left unsettled), else null. */
    let prevLenderHashes: readonly string[] | null = null;
    /** AUD-TX-050: a lost takeover race re-signs on the next nonce once, outside the attempt budget. */
    let lostRaceResigned = false;
    /** null: no yield (none requested, or the attempt could still land); else the attempt's outcome, or a throw. */
    const preemptIfCannotLand = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null | undefined,
        attempt: number,
    ): Promise<ReconcileOutcome | null> => {
        if (buyScope === null || !waitUntilCannotLand || !buyScope.yieldRequested()) return null;
        const end = await waitUntilCannotLand();
        if (end !== 'passed') {
            logSink.warn(
                { op: 'mev.escalation.yield-deferred', attempt, signedTxHash: hash, submittedNonce },
                'An anti-rug exit waits for the wallet, but this buy attempt could still land (its last target block did not pass within the bound) — not yielding yet',
            );
            return null;
        }
        const last = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
        if (last.outcome !== 'not-landed') return last;
        const msg =
            `MEV buy escalation preempted after attempt ${attempt}: an anti-rug exit waits for the wallet, and this attempt ` +
            `can no longer land (head past its last target block, no receipt, nonce not advanced); no further attempt is signed.`;
        logSink.warn({ op: 'mev.escalation.preempted', attempt, signedTxHash: hash, submittedNonce }, msg);
        throw new NonceLockError('NONCE_LOCK_PREEMPTED', msg, {
            chain: cfg.chain,
            wallet: wallet.address.toLowerCase(),
            heldBy: 'buy escalation',
            requestedBy: 'priority lane (anti-rug exit)',
        });
    };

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
    const upgradeRequested = broadcast?.sellEscalation === true ? (broadcast.upgradeRequested ?? null) : null;
    const sellWantsBoundary = (): boolean =>
        (upgradeRequested?.() ?? false) || (sellScope !== null && sellScope.lane === 'routine' && sellScope.yieldRequested());
    /**
     * null: nothing to do (or the attempt could still land); 'stepped-aside'; 'decided-not-landed'
     * (no further attempt follows, see above); else the attempt's outcome, or a throw.
     */
    const sellBoundary = async (
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null | undefined,
        attempt: number,
        more: boolean,
    ): Promise<ReconcileOutcome | 'stepped-aside' | 'decided-not-landed' | null> => {
        if (broadcast?.sellEscalation !== true || !waitUntilCannotLand || !sellWantsBoundary()) return null;
        const end = await waitUntilCannotLand();
        if (end !== 'passed') {
            logSink.warn(
                { op: 'mev.escalation.boundary-deferred', attempt, signedTxHash: hash, submittedNonce },
                'This sell attempt could still land (its last target block did not pass within the bound) — not upgrading or stepping aside yet',
            );
            return null;
        }
        const last = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
        if (last.outcome !== 'not-landed') return last;
        if (upgradeRequested?.()) {
            const msg = `MEV sell escalation upgraded after attempt ${attempt}: an anti-rug exit of the same token took it over, and this attempt can no longer land; the exit continues with anti-rug settings.`;
            logSink.warn({ op: 'mev.escalation.upgraded', attempt, signedTxHash: hash, submittedNonce }, msg);
            throw new EscalationUpgradedError(msg);
        }
        if (sellScope === null || sellScope.lane !== 'routine' || !sellScope.yieldRequested()) return null;
        if (!more) {
            logSink.info(
                { op: 'mev.escalation.decided-not-landed', attempt, signedTxHash: hash, submittedNonce },
                'A priority (anti-rug) op waits for the wallet and this last sell attempt can no longer land — ending the escalation now instead of stepping aside',
            );
            if (broadcast && broadcast.signedTxHash === hash) {
                broadcast.signedTxHash = undefined;
                broadcast.submittedNonce = undefined;
                broadcast.lenderHashes = undefined;
                // Plan 24-31 (AUD-EXIT-050, D-625): the decided attempt's target block goes with it.
                broadcast.lastTargetBlock = undefined;
                broadcast.lastTargetPlannedAt = undefined;
            }
            return 'decided-not-landed';
        }
        logSink.info(
            { op: 'mev.escalation.step-aside', attempt, signedTxHash: hash, submittedNonce },
            'A priority (anti-rug) op waits for the wallet and this sell attempt can no longer land — stepping aside, then resuming with a re-read nonce',
        );
        await sellScope.stepAside();
        return 'stepped-aside';
    };
    /** The wallet's 'latest' nonce read past ethers' request cache (see the exported freshNonce). */
    const walletFreshNonce = (): Promise<number> => freshNonce(provider, wallet.address);
    /**
     * After a step-aside: re-read the nonce (uncached) and, when it advanced past the previous
     * attempt's, reconcile that attempt's hash once more without resubmitting. Returns its outcome
     * when a receipt is found (landed or reverted), else the re-read nonce the next attempt signs at.
     */
    const resumeAfterStepAside = async (hash: string, submittedNonce: number, attempt: number): Promise<{ decided: ReconcileOutcome } | { nonce: number }> => {
        const latest = await walletFreshNonce();
        if (latest > submittedNonce) {
            const again = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, cfg.pollMs);
            if (again.outcome === 'included' || again.outcome === 'reverted') return { decided: again };
        }
        logSink.info(
            { op: 'mev.escalation.resumed', attempt, signedTxHash: hash, submittedNonce, nonce: latest },
            'Resumed after stepping aside: the previous attempt has no receipt — continuing at the re-read nonce',
        );
        return { nonce: latest };
    };
    /** Set after a step-aside: the nonce the next attempt signs at (read uncached), used once. */
    let resumeNonce: number | null = null;

    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
        // (1) Re-fetch 'latest' as THIS attempt's nonce (D-NONCE-SAFE-RETRY).
        // Plan 24-12 Task 12 (D-57, D-04; the 24-05 step-aside rule widened to every attempt): read past ethers'
        // 250 ms identical-request cache. The settle helper returns at a transaction's first receipt, so the next
        // signing op can start within 250 ms of a nonce read taken just before that transaction mined (a
        // takeover consumed the lent nonce, or our own previous send landed); a cached read would give back the
        // consumed nonce and the attempt would be signed on it (a bundle that can never land, read as
        // landed-not-ours, so an anti-rug exit would fail safe without selling).
        let nonce = resumeNonce ?? (await walletFreshNonce());
        resumeNonce = null;

        // If the nonce advanced past what we last submitted, something landed →
        // STOP and reconcile the previous signed hash. NEVER submit a new tx here
        // (that is the double-spend the base+attempt scheme caused).
        if (prevSubmittedNonce !== null && prevSignedTxHash !== null && nonce > prevSubmittedNonce) {
            logSink.info(
                { op: 'mev.reconcile.nonce-advanced', nonce, prevSubmittedNonce, attempt },
                'Nonce advanced past the last submitted nonce — reconciling without resubmit',
            );
            const outcome = await reconcileInclusion(
                prevSignedTxHash,
                prevSubmittedNonce,
                wallet,
                provider,
                cfg.confirmWindowMs,
                cfg.pollMs,
                prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {},
            );
            if (outcome.outcome === 'lost-race') {
                // AUD-TX-050 (CR-14, D-57): the previous attempt was a takeover and its lender mined first. This
                // attempt signs on the re-read nonce (the strategy settles the grant lost-race and bids normally).
                logSink.warn(
                    {
                        op: 'mev.reconcile.lost-race',
                        attempt,
                        submittedNonce: prevSubmittedNonce,
                        signedTxHash: prevSignedTxHash,
                        minedPriorHash: outcome.hash,
                        nonce,
                    },
                    'The takeover lost the race: the settling transaction mined first; signing this attempt on the next nonce',
                );
                prevSubmittedNonce = null;
                prevSignedTxHash = null;
                prevLastTargetBlock = null;
                prevWaitUntilCannotLand = null;
                prevLenderHashes = null;
            } else {
                const landed = await resolveOutcome(outcome, prevSignedTxHash, logSink, alert, { attempt, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, outcome.receipt, prevLastTargetBlock);
                return landed;
            }
        }

        // AUD-TX-003 (D-02): before signing a further buy attempt, yield to a queued anti-rug exit once
        // the previous attempt can no longer land (a late landing found here is reported as landed).
        if (prevSubmittedNonce !== null && prevSignedTxHash !== null) {
            const decided = await preemptIfCannotLand(prevSignedTxHash, prevSubmittedNonce, prevWaitUntilCannotLand, attempt - 1);
            if (decided !== null) {
                const landed = await resolveOutcome(decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, decided.receipt, prevLastTargetBlock);
                return landed;
            }
            const atBoundary = await sellBoundary(prevSignedTxHash, prevSubmittedNonce, prevWaitUntilCannotLand, attempt - 1, true);
            if (atBoundary === 'stepped-aside') {
                // The previous attempt was decided not landed before the lock was handed over; reconcile it
                // once more, then (no receipt) this attempt signs at the re-read nonce.
                const again = await resumeAfterStepAside(prevSignedTxHash, prevSubmittedNonce, attempt - 1);
                if ('decided' in again) {
                    const landed = await resolveOutcome(again.decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                    watchInclusion(landed, prevSubmittedNonce, again.decided.receipt, prevLastTargetBlock);
                    return landed;
                }
                prevSubmittedNonce = null;
                prevSignedTxHash = null;
                nonce = again.nonce;
            } else if (atBoundary !== null && atBoundary !== 'decided-not-landed') {
                const landed = await resolveOutcome(atBoundary, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
                watchInclusion(landed, prevSubmittedNonce, atBoundary.receipt, prevLastTargetBlock);
                return landed;
            }
        }

        // (2) Escalate the priority fee for this attempt, then clamp by affordability.
        // AUD-TX-016 (OD-55, D-17): the chain's own schedule. Attempt 0 bids the chain's floor and each
        // retry adds the chain's step:
        //   escalated = floor + step × attempt   (ETH 1 / 1 gwei: step × (attempt + 1), unchanged).
        const escalatedPriorityFeeWei = cfg.priorityFeeFloorWei + cfg.priorityFeeStepWei * BigInt(attempt);

        // CR-01 fix: fold the live market priority rate (already multiplier-scaled by
        // the strategy) INTO the desired fee BEFORE the clamp, so the bid stays
        // competitive with the going rate without escaping the affordability/ceiling
        // clamp. The clamp below is then the FINAL authority on the submitted fee —
        // the strategies use aff.priorityFeeWei DIRECTLY (NO second max() against the
        // unclamped chain rate, which was the CR-01 bypass that defeated the ceiling
        // and the sell-gas reserve on the buy path).
        const desiredPriorityFeeWei = feeInputs.chainPriorityWei > escalatedPriorityFeeWei ? feeInputs.chainPriorityWei : escalatedPriorityFeeWei;

        const aff = computeAffordablePriorityFee({
            desiredPriorityFeeWei,
            ceilingWei: cfg.maxPriorityFeeCeilingWei,
            walletBalanceWei: feeInputs.walletBalanceWei,
            snipeValueWei: feeInputs.snipeValueWei,
            baseFeeWei: feeInputs.baseFeeWei,
            buyGasLimit: feeInputs.buyGasLimit,
            sellGasLimit: cfg.sellGasLimit,
            reserveSellGas: cfg.reserveSellGas,
            sellPriorityReserveWei: cfg.sellPriorityReserveWei,
            l1ExitFeeWei: feeInputs.l1ExitFeeWei,
        });

        if (!aff.affordable) {
            // Even the cheapest viable buy would strand the sell reserve (Pitfall 7).
            const msg = `MEV submit unaffordable: wallet balance cannot cover the buy and reserve sell gas (attempt ${attempt}). Top up the wallet or lower the snipe amount before retrying.`;
            logSink.error(
                {
                    op: 'mev.escalation.unaffordable',
                    attempt,
                    walletBalanceWei: feeInputs.walletBalanceWei.toString(),
                    snipeValueWei: feeInputs.snipeValueWei.toString(),
                    buyGasLimit: feeInputs.buyGasLimit.toString(),
                    sellGasLimit: cfg.sellGasLimit.toString(),
                    // AUD-TX-021 (D-17): what the exit reserve counted besides the buffered base fee.
                    sellPriorityReserveWei: cfg.sellPriorityReserveWei.toString(),
                    l1ExitFeeWei: feeInputs.l1ExitFeeWei.toString(),
                },
                'Affordability bound rejects submit — reserving sell gas would be impossible',
            );
            await alert(msg);
            throw new Error(msg);
        }

        // Detect whether we can bid no higher: the clamped fee we are about to submit
        // is already at the absolute ceiling OR at the affordability bound (CR-01: the
        // clamp is the final authority, so the fail-clean trigger must read the
        // CLAMPED submitted fee, not the raw pre-clamp escalation). Once the clamp is
        // binding, a further escalation step cannot raise the submitted fee, so a
        // not-landed outcome means we fail cleanly rather than spin pointless retries.
        const ceilingHit = aff.priorityFeeWei >= cfg.maxPriorityFeeCeilingWei || aff.priorityFeeWei >= aff.affordabilityBoundWei;

        // (3) Submit this attempt via the per-strategy closure.
        // AUD-TX-018 (OD-55, D-17): a retry at the nonce the last attempt signed at is a replacement; the
        // strategy prices it through replacementBid (at least 12.5% over that bid, capped by the leg's tip
        // ceiling or the affordability bound below it, and the total ceiling), or signs nothing.
        const tipCapBoundByWallet = aff.affordabilityBoundWei < cfg.maxPriorityFeeCeilingWei;
        const a: AttemptContext = {
            attempt,
            nonce,
            priorityFeeWei: aff.priorityFeeWei,
            previousBid: lastSignedBid !== null && lastSignedBid.nonce === nonce ? lastSignedBid.bid : undefined,
            tipCapWei: tipCapBoundByWallet ? aff.affordabilityBoundWei : cfg.maxPriorityFeeCeilingWei,
            tipCapKnob: tipCapBoundByWallet
                ? 'the affordability bound (wallet balance)'
                : feeLeg === 'buy'
                  ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI'
                  : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI',
        };
        let result: SubmitResult;
        try {
            result = await submit(a);
        } catch (err) {
            if (!(err instanceof ReplacementBelowBumpError)) throw err;
            const msg =
                `MEV retry NOT SENT on attempt ${attempt}: ${err.message}. The previous transaction at nonce ${err.nonce} stays pending and may still land; ` +
                `nothing else was signed. Raise ${err.blockedBy.knob} only if a higher bid is worth paying, or wait for it to settle.`;
            logSink.error(
                {
                    op: 'mev.replacement.below-bump',
                    attempt,
                    nonce: err.nonce,
                    leg: feeLeg,
                    field: err.blockedBy.field,
                    neededWei: err.blockedBy.neededWei.toString(),
                    capWei: err.blockedBy.capWei.toString(),
                    knob: err.blockedBy.knob,
                    previousHash: prevSignedTxHash,
                },
                msg,
            );
            // The operator alert goes through the send's own alert channel (the strategies pass no helper
            // alert; the caller's finality alert is the one that reaches the operator), as the fee-read and
            // ceiling refusals do.
            const sendAlert = broadcast?.finality?.alert ?? alert;
            try {
                await sendAlert(msg);
            } catch (alertErr) {
                logSink.error({ op: 'mev.replacement.below-bump', attempt, err: alertErr }, 'Below-bump alert could not be sent');
            }
            throw new Error(msg);
        }
        if (result.bid) lastSignedBid = { nonce: result.submittedNonce, bid: result.bid };
        prevSubmittedNonce = result.submittedNonce;
        prevSignedTxHash = result.signedTxHash;
        prevLastTargetBlock = result.lastTargetBlock ?? null;
        prevWaitUntilCannotLand = result.waitUntilCannotLand ?? null;
        prevLenderHashes = result.lenderHashes !== undefined && result.lenderHashes.length > 0 ? result.lenderHashes : null;
        // CR-02 (21.2-12): record the ACTUALLY-BROADCAST handle of this attempt into
        // the caller's side-channel so the no-double-sell guard reconciles the REAL
        // broadcast tx — even if a later attempt throws (ceiling-hit / not-landed),
        // the last broadcast attempt's hash + nonce remain available to the caller.
        if (broadcast) {
            broadcast.signedTxHash = result.signedTxHash;
            broadcast.submittedNonce = result.submittedNonce;
            // AUD-TX-051 (CR-14, D-57): this attempt's lender hashes (a takeover left unsettled), else none.
            broadcast.lenderHashes = prevLenderHashes ?? undefined;
        }

        if (result.revertedHash !== undefined) {
            // AUD-TX-011 (D-04): the strategy's classified wait error proved the attempt mined and
            // reverted (status 0). A genuine failure: never a same-nonce resubmit.
            const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt}; not resubmitting the same nonce.`;
            logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash, minedTxHash: result.revertedHash }, msg);
            await alert(msg);
            throw new Error(msg);
        }

        if (result.nativeConfirmed) {
            // The strategy's own native confirm succeeded; it preserves its own
            // included-path op log (e.g. flashbots.bundle.included).
            // AUD-TX-020 (OD-54, D-04): a native confirmation is not proof of success (the Flashbots
            // library decides BundleIncluded from the target block's transaction list alone), so the
            // receipt of the signed hash is read first: status 0 is a revert (never a same-nonce
            // resubmit); status 1 returns the hash; no receipt yet (or a failed read) is decided from
            // chain truth by the reconcile below, as any unconfirmed attempt is.
            let nativeReceipt: TransactionReceipt | null = null;
            try {
                nativeReceipt = await provider.getTransactionReceipt(result.signedTxHash);
            } catch (err) {
                logSink.warn(
                    { op: 'mev.native-confirm.receipt-error', attempt, signedTxHash: result.signedTxHash, err },
                    'Native confirm reported included, but its receipt read failed — deciding from chain state',
                );
            }
            if (nativeReceipt && nativeReceipt.status === 0) {
                const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt} (native confirm said included); not resubmitting the same nonce.`;
                logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash, nativeConfirmed: true }, msg);
                await alert(msg);
                throw new Error(msg);
            }
            if (nativeReceipt && nativeReceipt.status === 1) {
                watchInclusion(result.signedTxHash, result.submittedNonce, nativeReceipt, prevLastTargetBlock);
                return result.signedTxHash;
            }
            logSink.warn(
                { op: 'mev.native-confirm.no-receipt', attempt, signedTxHash: result.signedTxHash },
                'Native confirm reported included, but no receipt is visible yet — reconciling against chain state',
            );
        }

        // (4) Native confirm did NOT report success → reconcile against chain state. AUD-TX-003 (D-02):
        // for a buy that can yield, the confirm window ends early once an anti-rug exit waits; the
        // attempt is then decided only once it can no longer land (preemptIfCannotLand), and if the
        // exit left the queue meanwhile the full window runs after all.
        const yieldStop = { hit: false };
        let outcome = await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs, {
            // AUD-TX-050 (CR-14, D-57): a takeover left unsettled is reconciled against its lender's receipts too.
            ...(prevLenderHashes !== null ? { lenderHashes: prevLenderHashes } : {}),
            ...((buyScope !== null || broadcast?.sellEscalation === true) && result.waitUntilCannotLand
                ? {
                      stopWhen: () => {
                          yieldStop.hit = buyScope !== null ? buyScope.yieldRequested() : sellWantsBoundary();
                          return yieldStop.hit;
                      },
                  }
                : {}),
        });
        let steppedAside = false;
        if (yieldStop.hit && outcome.outcome === 'not-landed') {
            if (buyScope !== null) {
                const decided = await preemptIfCannotLand(result.signedTxHash, result.submittedNonce, result.waitUntilCannotLand, attempt);
                outcome = decided ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs));
            } else {
                const atBoundary = await sellBoundary(
                    result.signedTxHash,
                    result.submittedNonce,
                    result.waitUntilCannotLand,
                    attempt,
                    !ceilingHit && attempt < cfg.maxRetries,
                );
                if (atBoundary === 'stepped-aside') {
                    const again = await resumeAfterStepAside(result.signedTxHash, result.submittedNonce, attempt);
                    if ('decided' in again) {
                        outcome = again.decided;
                    } else {
                        steppedAside = true;
                        resumeNonce = again.nonce;
                        outcome = { outcome: 'not-landed' };
                    }
                } else if (atBoundary === 'decided-not-landed') {
                    outcome = { outcome: 'not-landed' };
                } else {
                    outcome =
                        atBoundary ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs));
                }
            }
        }
        if (steppedAside) {
            // Decided not landed before the hand-over and re-checked after it (see the boundary above): the
            // next attempt signs at a re-read nonce, never treating the waiter's consumed nonce as ours.
            prevSubmittedNonce = null;
            prevSignedTxHash = null;
        }

        if (outcome.outcome === 'lost-race') {
            // AUD-TX-050 (CR-14, D-57): the takeover's lender mined first, after the strategy's own race window:
            // a lost race, never landed-not-ours. The sell is re-signed on the next nonce at once, one attempt
            // outside the attempt budget (the strategy settles the grant lost-race and bids normally there).
            logSink.warn(
                {
                    op: 'mev.reconcile.lost-race',
                    attempt,
                    submittedNonce: result.submittedNonce,
                    signedTxHash: result.signedTxHash,
                    minedPriorHash: outcome.hash,
                },
                'The takeover lost the race: the settling transaction mined first; re-signing on the next nonce',
            );
            if (lostRaceResigned) {
                const msg = `MEV takeover at nonce ${result.submittedNonce} reported a second lost race on attempt ${attempt}; a takeover grant is settled once, failing loudly.`;
                logSink.error({ op: 'mev.reconcile.lost-race-repeated', attempt, submittedNonce: result.submittedNonce }, msg);
                await alert(msg);
                throw new Error(msg);
            }
            lostRaceResigned = true;
            prevSubmittedNonce = null;
            prevSignedTxHash = null;
            prevLastTargetBlock = null;
            prevWaitUntilCannotLand = null;
            prevLenderHashes = null;
            attempt--;
            continue;
        }

        if (outcome.outcome === 'included') {
            logSink.info(
                { op: 'mev.reconcile.included', minedTxHash: outcome.hash, attempt },
                'Reconciled late inclusion — native confirm lied "not included" but the tx landed',
            );
            watchInclusion(outcome.hash as string, result.submittedNonce, outcome.receipt, prevLastTargetBlock);
            return outcome.hash as string;
        }
        if (outcome.outcome === 'reverted') {
            const msg = `MEV tx mined but REVERTED (status 0) on attempt ${attempt}; not resubmitting the same nonce.`;
            logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt, signedTxHash: result.signedTxHash }, msg);
            await alert(msg);
            throw new Error(msg);
        }
        if (outcome.outcome === 'landed-not-ours') {
            const msg = `MEV nonce ${result.submittedNonce} was consumed by a different tx (no receipt for our hash) on attempt ${attempt}; failing loudly to avoid a double-action.`;
            logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt, submittedNonce: result.submittedNonce }, msg);
            await alert(msg);
            throw new Error(msg);
        }

        // outcome === 'not-landed' → genuinely not included this attempt.
        if (ceilingHit) {
            // AUD-TX-010 (OD-55, D-17): the text names the knob that bound the bid: the leg's tip ceiling,
            // or, when the wallet's balance stopped the bid below it, the affordability bound.
            const ceilingKnob = feeLeg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI';
            const boundByWallet = aff.priorityFeeWei < cfg.maxPriorityFeeCeilingWei;
            const msg = boundByWallet
                ? `MEV bundle not included after ${attempt + 1} attempt(s); the bid is at what the wallet can afford (a ${aff.priorityFeeWei.toString()} wei priority fee, the affordability bound, below the ${cfg.maxPriorityFeeCeilingWei.toString()} wei ${ceilingKnob} ceiling). Top up the wallet or resubmit manually.`
                : `MEV bundle not included after ${attempt + 1} attempt(s); priority-fee ceiling (${cfg.maxPriorityFeeCeilingWei.toString()} wei) reached. Raise ${ceilingKnob} (within affordability) or resubmit manually.`;
            logSink.error(
                {
                    op: 'mev.escalation.ceiling-hit',
                    attempt,
                    ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
                    leg: feeLeg,
                    boundBy: boundByWallet ? 'affordability' : ceilingKnob,
                },
                msg,
            );
            await missedEnd(boundByWallet ? 'affordability' : 'ceiling', attempt + 1, msg);
            throw new Error(msg);
        }
        if (attempt >= cfg.maxRetries) {
            // AUD-TX-029 (D-52): the attempt budget ran out while the bid was still below the ceiling, so
            // the knobs that bind are the attempt budget and the per-retry tip step, not the ceiling.
            const msg = budgetExhaustedMessage(attempt + 1, aff.priorityFeeWei, cfg.maxPriorityFeeCeilingWei, cfg.priorityFeeStepKey);
            logSink.error(
                {
                    op: 'mev.escalation.budget-exhausted',
                    attempt,
                    attemptsUsed: attempt + 1,
                    highestPriorityFeeWei: aff.priorityFeeWei.toString(),
                    ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
                },
                msg,
            );
            await missedEnd('budget', attempt + 1, msg);
            throw new Error(msg);
        }

        logSink.warn(
            { op: 'mev.reconcile.not-landed', attempt, nextPriorityFeeStepWei: cfg.priorityFeeStepWei.toString() },
            'Bundle genuinely not landed this attempt — escalating priority fee and retrying',
        );
        // Loop continues: next attempt re-fetches the nonce (same/advanced) and escalates.
    }

    // Loop exhausted without an included/error outcome (defensive — the ceiling/
    // maxRetries guard above normally throws first; a negative budget makes no attempt at all).
    // AUD-TX-029: this is the attempt budget, never the ceiling.
    const msg = `MEV submit exhausted ${Math.max(0, cfg.maxRetries + 1)} attempts without inclusion: attempt budget exhausted. Raise the attempt budget (MEV_SELL_FALLBACK_ATTEMPTS for routine sells) or resubmit manually.`;
    if (cfg.maxRetries < 0) {
        // A budget of 0 (MEV_SELL_FALLBACK_ATTEMPTS=0: straight to the public fallback) signs nothing here.
        // Nothing failed to land, so the operator is not alerted: with the helper's alerts reaching the
        // operator (AUD-TX-046), every exit poll would otherwise send "exhausted 0 attempts ... raise the
        // budget" for a budget the operator set. The caller still gets the throw and takes its fallback.
        logSink.info(
            { op: 'mev.escalation.no-private-attempts', maxRetries: cfg.maxRetries },
            'The private attempt budget is 0: no private attempt was signed; the caller takes its public fallback',
        );
        throw new Error(msg);
    }
    logSink.error(
        {
            op: 'mev.escalation.budget-exhausted',
            maxRetries: cfg.maxRetries,
            attemptsUsed: Math.max(0, cfg.maxRetries + 1),
            ceilingWei: cfg.maxPriorityFeeCeilingWei.toString(),
        },
        msg,
    );
    await missedEnd('budget', Math.max(0, cfg.maxRetries + 1), msg);
    throw new Error(msg);
}
