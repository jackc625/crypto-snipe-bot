import type { TransactionReceipt } from 'ethers';
import type { ReplacementBelowBumpError } from './types.ts';
import type { ReconcileOutcome } from './reconcileConfig.ts';
import { computeAffordablePriorityFee, type AffordabilityResult } from './gasMath.ts';
import type { SubmitResult, AttemptContext } from './bids.ts';
import { reconcileInclusion, budgetExhaustedMessage } from './inclusion.ts';
import { sellWantsBoundary, watchInclusion, type AttemptTurns, type ReconcileRun } from './reconciliation.steps.ts';
export async function prepareAttempt(
    run: ReconcileRun,
    attempt: number,
    nonce: number,
): Promise<{ a: AttemptContext; aff: AffordabilityResult; ceilingHit: boolean }> {
    const { cfg, feeInputs, logSink, alert, feeLeg, lastSignedBid } = run;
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
    return { a, aff, ceilingHit };
}

export async function belowBumpError(run: ReconcileRun, err: ReplacementBelowBumpError, attempt: number): Promise<Error> {
    const { logSink, alert, broadcast, feeLeg, prevSignedTxHash } = run;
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
    return new Error(msg);
}

export function recordAttempt(run: ReconcileRun, result: SubmitResult): void {
    const { broadcast } = run;
    if (result.bid) run.lastSignedBid = { nonce: result.submittedNonce, bid: result.bid };
    run.prevSubmittedNonce = result.submittedNonce;
    run.prevSignedTxHash = result.signedTxHash;
    run.prevLastTargetBlock = result.lastTargetBlock ?? null;
    run.prevWaitUntilCannotLand = result.waitUntilCannotLand ?? null;
    run.prevLenderHashes = result.lenderHashes !== undefined && result.lenderHashes.length > 0 ? result.lenderHashes : null;
    // CR-02 (21.2-12): record the ACTUALLY-BROADCAST handle of this attempt into
    // the caller's side-channel so the no-double-sell guard reconciles the REAL
    // broadcast tx — even if a later attempt throws (ceiling-hit / not-landed),
    // the last broadcast attempt's hash + nonce remain available to the caller.
    if (broadcast) {
        broadcast.signedTxHash = result.signedTxHash;
        broadcast.submittedNonce = result.submittedNonce;
        // AUD-TX-051 (CR-14, D-57): this attempt's lender hashes (a takeover left unsettled), else none.
        broadcast.lenderHashes = run.prevLenderHashes ?? undefined;
    }
}

export async function revertedOrNative(run: ReconcileRun, result: SubmitResult, attempt: number): Promise<string | undefined> {
    const { provider, logSink, alert } = run;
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
            watchInclusion(run, result.signedTxHash, result.submittedNonce, nativeReceipt, run.prevLastTargetBlock);
            return result.signedTxHash;
        }
        logSink.warn(
            { op: 'mev.native-confirm.no-receipt', attempt, signedTxHash: result.signedTxHash },
            'Native confirm reported included, but no receipt is visible yet — reconciling against chain state',
        );
    }
    return undefined;
}

export async function reconcileAttempt(
    run: ReconcileRun,
    turns: AttemptTurns,
    result: SubmitResult,
    attempt: number,
    more: boolean,
): Promise<ReconcileOutcome> {
    const { wallet, provider, cfg, broadcast, buyScope } = run;
    const yieldStop = { hit: false };
    let outcome = await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs, {
        // AUD-TX-050 (CR-14, D-57): a takeover left unsettled is reconciled against its lender's receipts too.
        ...(run.prevLenderHashes !== null ? { lenderHashes: run.prevLenderHashes } : {}),
        ...((buyScope !== null || broadcast?.sellEscalation === true) && result.waitUntilCannotLand
            ? {
                  stopWhen: () => {
                      yieldStop.hit = buyScope !== null ? buyScope.yieldRequested() : sellWantsBoundary(run);
                      return yieldStop.hit;
                  },
              }
            : {}),
    });
    let steppedAside = false;
    if (yieldStop.hit && outcome.outcome === 'not-landed') {
        if (buyScope !== null) {
            const decided = await turns.preemptIfCannotLand(result.signedTxHash, result.submittedNonce, result.waitUntilCannotLand, attempt);
            outcome = decided ?? (await reconcileInclusion(result.signedTxHash, result.submittedNonce, wallet, provider, cfg.confirmWindowMs, cfg.pollMs));
        } else {
            const atBoundary = await turns.sellBoundary(result.signedTxHash, result.submittedNonce, result.waitUntilCannotLand, attempt, more);
            if (atBoundary === 'stepped-aside') {
                const again = await turns.resumeAfterStepAside(result.signedTxHash, result.submittedNonce, attempt);
                if ('decided' in again) {
                    outcome = again.decided;
                } else {
                    steppedAside = true;
                    run.resumeNonce = again.nonce;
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
        run.prevSubmittedNonce = null;
        run.prevSignedTxHash = null;
    }
    return outcome;
}

export async function lostRace(run: ReconcileRun, result: SubmitResult, minedPriorHash: string | null | undefined, attempt: number): Promise<void> {
    const { logSink, alert } = run;
    // AUD-TX-050 (CR-14, D-57): the takeover's lender mined first, after the strategy's own race window:
    // a lost race, never landed-not-ours. The sell is re-signed on the next nonce at once, one attempt
    // outside the attempt budget (the strategy settles the grant lost-race and bids normally there).
    logSink.warn(
        {
            op: 'mev.reconcile.lost-race',
            attempt,
            submittedNonce: result.submittedNonce,
            signedTxHash: result.signedTxHash,
            minedPriorHash,
        },
        'The takeover lost the race: the settling transaction mined first; re-signing on the next nonce',
    );
    if (run.lostRaceResigned) {
        const msg = `MEV takeover at nonce ${result.submittedNonce} reported a second lost race on attempt ${attempt}; a takeover grant is settled once, failing loudly.`;
        logSink.error({ op: 'mev.reconcile.lost-race-repeated', attempt, submittedNonce: result.submittedNonce }, msg);
        await alert(msg);
        throw new Error(msg);
    }
    run.lostRaceResigned = true;
    run.prevSubmittedNonce = null;
    run.prevSignedTxHash = null;
    run.prevLastTargetBlock = null;
    run.prevWaitUntilCannotLand = null;
    run.prevLenderHashes = null;
}

export async function landedOutcome(run: ReconcileRun, result: SubmitResult, outcome: ReconcileOutcome, attempt: number): Promise<string | undefined> {
    const { logSink, alert } = run;
    if (outcome.outcome === 'included') {
        logSink.info(
            { op: 'mev.reconcile.included', minedTxHash: outcome.hash, attempt },
            'Reconciled late inclusion — native confirm lied "not included" but the tx landed',
        );
        watchInclusion(run, outcome.hash as string, result.submittedNonce, outcome.receipt, run.prevLastTargetBlock);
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
    return undefined;
}

export async function notLanded(
    run: ReconcileRun,
    missedEnd: (cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string) => Promise<void>,
    aff: AffordabilityResult,
    ceilingHit: boolean,
    attempt: number,
): Promise<void> {
    const { cfg, logSink, feeLeg } = run;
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

export async function exhaustedError(
    run: ReconcileRun,
    missedEnd: (cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string) => Promise<void>,
): Promise<Error> {
    const { cfg, logSink } = run;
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
        return new Error(msg);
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
    return new Error(msg);
}
