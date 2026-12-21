import type { JsonRpcProvider, Wallet, TransactionReceipt } from 'ethers';
import { EscalationUpgradedError } from './types.ts';
import { NonceLockError, type NonceLockHeld, type NonceLockScope } from '../../infra/concurrency/nonceAuthority.ts';
import type { ReconcileConfig, ReconcileLogger, ReconcileOutcome, BroadcastHandle } from './reconcileConfig.ts';
import { type FeeBid, freshNonce } from './bids.ts';
import { startInclusionRecheck, reconcileInclusion, resolveOutcome } from './inclusion.ts';

export interface ReconcileFeeInputs {
    walletBalanceWei: bigint;
    baseFeeWei: bigint;
    snipeValueWei: bigint;
    buyGasLimit: bigint;
    /** Live market priority rate (already multiplier-scaled by the strategy);
     *  folded into the desired fee BEFORE the clamp (CR-01). 0n if unknown. */
    chainPriorityWei: bigint;
    /** AUD-TX-021 (D-17): the eventual sell's L1 data fee (exitL1FeeWei: Base; 0n elsewhere). */
    l1ExitFeeWei: bigint;
}

export interface ReconcileRun {
    readonly wallet: Wallet;
    readonly provider: JsonRpcProvider;
    readonly cfg: ReconcileConfig;
    readonly feeInputs: ReconcileFeeInputs;
    readonly logSink: ReconcileLogger;
    readonly alert: (msg: string) => Promise<void>;
    readonly broadcast: BroadcastHandle | undefined;
    readonly buyScope: NonceLockScope | null;
    readonly feeLeg: NonNullable<BroadcastHandle['leg']> | 'buy';
    readonly sellScope: NonceLockScope | null;
    readonly upgradeRequested: NonNullable<BroadcastHandle['upgradeRequested']> | null;
    // The nonce the PREVIOUS attempt submitted (so we can detect advancement).
    prevSubmittedNonce: number | null;
    prevSignedTxHash: string | null;
    /** AUD-TX-018: the fee fields of the last attempt the strategy signed, and its nonce (kept across a step-aside). */
    lastSignedBid: { nonce: number; bid: FeeBid } | null;
    prevLastTargetBlock: number | null;
    prevWaitUntilCannotLand: (() => Promise<'passed' | 'bound'>) | null;
    /** AUD-TX-050: the previous attempt's lender hashes (a takeover left unsettled), else null. */
    prevLenderHashes: readonly string[] | null;
    /** AUD-TX-050: a lost takeover race re-signs on the next nonce once, outside the attempt budget. */
    lostRaceResigned: boolean;
    /** Set after a step-aside: the nonce the next attempt signs at (read uncached), used once. */
    resumeNonce: number | null;
}

export type CannotLandWait = (() => Promise<'passed' | 'bound'>) | null | undefined;

export interface AttemptTurns {
    preemptIfCannotLand(hash: string, submittedNonce: number, waitUntilCannotLand: CannotLandWait, attempt: number): Promise<ReconcileOutcome | null>;
    sellBoundary(
        hash: string,
        submittedNonce: number,
        waitUntilCannotLand: CannotLandWait,
        attempt: number,
        more: boolean,
    ): Promise<ReconcileOutcome | 'stepped-aside' | 'decided-not-landed' | null>;
    resumeAfterStepAside(hash: string, submittedNonce: number, attempt: number): Promise<{ decided: ReconcileOutcome } | { nonce: number }>;
}

// Plan 24-27 slice 6 (AUD-EXIT-047): the end of an escalation that missed (the tip ceiling or the affordability bound
// reached, or the attempt budget run out). It is recorded on the handle (BroadcastHandle.missed) and alerted here,
// unless the caller alerts it itself (missAlertByCaller: the exit's private sell, whose public fallback follows and
// whose alert is sent once per failure streak).
export const reportMissedEnd = async (run: ReconcileRun, cause: 'ceiling' | 'affordability' | 'budget', attempts: number, msg: string): Promise<void> => {
    const { broadcast, alert } = run;
    if (broadcast) broadcast.missed = { cause, attempts };
    if (broadcast?.missAlertByCaller === true) return;
    await alert(msg);
};

// AUD-TX-012 (OD-54, D-04): every inclusion this helper reports is provisional; when the caller's
// handle carries the chain's finality config (src/utils/txManager.ts), it is re-checked at depth
// in the background and the caller's onFinality gets the outcome. Reporting is not delayed.
export const watchInclusion = (
    run: ReconcileRun,
    hash: string,
    submittedNonce: number,
    receipt: TransactionReceipt | null | undefined,
    lastTargetBlock: number | null,
): void => {
    const { wallet, provider, logSink, broadcast } = run;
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

export const yieldIfCannotLand = async (
    run: ReconcileRun,
    held: NonceLockHeld,
    hash: string,
    submittedNonce: number,
    waitUntilCannotLand: () => Promise<'passed' | 'bound'>,
    attempt: number,
): Promise<ReconcileOutcome | null> => {
    const { wallet, provider, cfg, logSink } = run;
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

export const sellWantsBoundary = (run: ReconcileRun): boolean =>
    (run.upgradeRequested?.() ?? false) || (run.sellScope !== null && run.sellScope.lane === 'routine' && run.sellScope.yieldRequested());

export const sellBoundaryStep = async (
    run: ReconcileRun,
    hash: string,
    submittedNonce: number,
    waitUntilCannotLand: () => Promise<'passed' | 'bound'>,
    attempt: number,
    more: boolean,
): Promise<ReconcileOutcome | 'stepped-aside' | 'decided-not-landed' | null> => {
    const { wallet, provider, cfg, logSink, upgradeRequested, sellScope } = run;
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
    return stepAsideOrEnd(run, sellScope.held, sellScope, hash, submittedNonce, attempt, more);
};

const stepAsideOrEnd = async (
    run: ReconcileRun,
    held: NonceLockHeld,
    sellScope: NonceLockScope,
    hash: string,
    submittedNonce: number,
    attempt: number,
    more: boolean,
): Promise<'stepped-aside' | 'decided-not-landed'> => {
    const { logSink, broadcast } = run;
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

/**
 * After a step-aside: re-read the nonce (uncached) and, when it advanced past the previous
 * attempt's, reconcile that attempt's hash once more without resubmitting. Returns its outcome
 * when a receipt is found (landed or reverted), else the re-read nonce the next attempt signs at.
 */
export const resumeAt = async (
    run: ReconcileRun,
    hash: string,
    submittedNonce: number,
    attempt: number,
): Promise<{ decided: ReconcileOutcome } | { nonce: number }> => {
    const { wallet, provider, cfg, logSink } = run;
    const latest = await freshNonce(provider, wallet.address);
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

export async function nonceAdvancedOutcome(
    run: ReconcileRun,
    prevSignedTxHash: string,
    prevSubmittedNonce: number,
    nonce: number,
    attempt: number,
): Promise<string | null> {
    const { wallet, provider, cfg, logSink, alert } = run;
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
        run.prevLenderHashes !== null ? { lenderHashes: run.prevLenderHashes } : {},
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
        run.prevSubmittedNonce = null;
        run.prevSignedTxHash = null;
        run.prevLastTargetBlock = null;
        run.prevWaitUntilCannotLand = null;
        run.prevLenderHashes = null;
        return null;
    } else {
        const landed = await resolveOutcome(outcome, prevSignedTxHash, logSink, alert, { attempt, ceilingHit: false });
        watchInclusion(run, landed, prevSubmittedNonce, outcome.receipt, run.prevLastTargetBlock);
        return landed;
    }
}

export async function previousAttemptBoundary(
    run: ReconcileRun,
    turns: AttemptTurns,
    prevSignedTxHash: string,
    prevSubmittedNonce: number,
    attempt: number,
): Promise<{ landed: string } | { nonce: number } | null> {
    const { logSink, alert } = run;
    const decided = await turns.preemptIfCannotLand(prevSignedTxHash, prevSubmittedNonce, run.prevWaitUntilCannotLand, attempt - 1);
    if (decided !== null) {
        const landed = await resolveOutcome(decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
        watchInclusion(run, landed, prevSubmittedNonce, decided.receipt, run.prevLastTargetBlock);
        return { landed };
    }
    const atBoundary = await turns.sellBoundary(prevSignedTxHash, prevSubmittedNonce, run.prevWaitUntilCannotLand, attempt - 1, true);
    if (atBoundary === 'stepped-aside') {
        // The previous attempt was decided not landed before the lock was handed over; reconcile it
        // once more, then (no receipt) this attempt signs at the re-read nonce.
        const again = await turns.resumeAfterStepAside(prevSignedTxHash, prevSubmittedNonce, attempt - 1);
        if ('decided' in again) {
            const landed = await resolveOutcome(again.decided, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
            watchInclusion(run, landed, prevSubmittedNonce, again.decided.receipt, run.prevLastTargetBlock);
            return { landed };
        }
        run.prevSubmittedNonce = null;
        run.prevSignedTxHash = null;
        return { nonce: again.nonce };
    } else if (atBoundary !== null && atBoundary !== 'decided-not-landed') {
        const landed = await resolveOutcome(atBoundary, prevSignedTxHash, logSink, alert, { attempt: attempt - 1, ceilingHit: false });
        watchInclusion(run, landed, prevSubmittedNonce, atBoundary.receipt, run.prevLastTargetBlock);
        return { landed };
    }
    return null;
}
