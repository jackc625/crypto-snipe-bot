import type { JsonRpcProvider, Wallet, TransactionReceipt } from 'ethers';
import { mayBeMissing } from '../../infra/guardReads.ts';
import type { FinalityConfig, FinalityHandler, InclusionInfo } from './types.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { log, type ReconcileLogger, type ReconcileOutcome, sleep } from './reconcileConfig.ts';

/** The longest the re-check follows a relanded inclusion before it stops (rounds of depth blocks). */
const MAX_RECHECK_ROUNDS = 3;

/**
 * AUD-TX-012 (OD-54, D-04): re-check a reported inclusion at the chain's confirmation depth. The
 * inclusion was reported as provisional (the caller already has the hash); this task records the
 * inclusion block hash, polls the head through the bounded provider once per block time until it
 * reaches inclusion + depth - 1, then re-reads the receipt with reconcileInclusion:
 *   - same block hash -> final;
 *   - a status-1 receipt in another block -> relanded (logged mev.inclusion.reorged and alerted,
 *     then followed again at depth, at most MAX_RECHECK_ROUNDS rounds);
 *   - no receipt, or a status-0 one -> reorged-out (logged mev.inclusion.reorged; alerted here only
 *     when the caller supplied no onFinality, which then owns the one alert with its own context).
 * The caller's onFinality gets the outcome. The task has its own runner and contains its own
 * failures (D-01 at the source; no global handler is relied on): it gives up after
 * depth x block time x 3 with an alert that the re-check could not complete, and every error ends in
 * the .catch below (op mev.inclusion.recheck-failed, alerted), so it never becomes an unhandled
 * rejection. It never takes the nonce lock (it signs nothing).
 */
export function startInclusionRecheck(args: {
    hash: string;
    submittedNonce: number;
    /** The inclusion receipt when the reconcile read it; otherwise the task reads it first. */
    receipt?: TransactionReceipt | null;
    lastTargetBlock: number | null;
    wallet: Wallet;
    provider: JsonRpcProvider;
    finality: FinalityConfig;
    onFinality?: FinalityHandler;
    logSink?: ReconcileLogger;
}): void {
    const { hash, submittedNonce, wallet, provider, finality, onFinality } = args;
    const sink = args.logSink ?? log;
    const depth = Math.max(1, Math.floor(finality.depth));
    const blockTimeMs = Math.max(1, Math.floor(finality.blockTimeMs));
    const run = async (): Promise<void> => {
        let base: { blockNumber: number; blockHash: string } | null =
            args.receipt && args.receipt.status === 1 ? { blockNumber: args.receipt.blockNumber, blockHash: args.receipt.blockHash } : null;
        for (let round = 0; round < MAX_RECHECK_ROUNDS; round++) {
            const giveUpAt = Date.now() + depth * blockTimeMs * 3;
            for (;;) {
                if (!base) {
                    const r = await provider.getTransactionReceipt(hash);
                    if (r && r.status === 1) base = { blockNumber: r.blockNumber, blockHash: r.blockHash };
                }
                if (base && (await provider.getBlockNumber()) >= base.blockNumber + depth - 1) break;
                if (Date.now() >= giveUpAt) {
                    const msg = `Inclusion re-check could not complete for ${hash}: the chain did not reach the confirmation depth (${depth}) within ${Math.round((depth * blockTimeMs * 3) / 1000)} s. The transaction stays recorded as included; check it on the explorer.`;
                    sink.error({ op: 'mev.inclusion.recheck-timeout', hash, submittedNonce, depth, inclusionBlock: base?.blockNumber ?? null }, msg);
                    await finality.alert(msg);
                    return;
                }
                await sleep(blockTimeMs);
            }
            if (!mayBeMissing(base)) return;
            const info: InclusionInfo = {
                hash,
                submittedNonce,
                blockNumber: base.blockNumber,
                blockHash: base.blockHash,
                lastTargetBlock: args.lastTargetBlock,
            };
            const outcome = await reconcileInclusion(hash, submittedNonce, wallet, provider, 0, blockTimeMs);
            if (outcome.outcome === 'included' && outcome.receipt && outcome.receipt.blockHash === base.blockHash) {
                if (onFinality) await onFinality({ kind: 'final' }, info);
                return;
            }
            if (outcome.outcome === 'included' && outcome.receipt) {
                const r = outcome.receipt;
                const msg = `*[REORG]* transaction ${hash} was reorged out of block ${base.blockNumber} and landed again in block ${r.blockNumber}; the bot follows it to the confirmation depth again.`;
                sink.warn(
                    {
                        op: 'mev.inclusion.reorged',
                        outcome: 'relanded',
                        hash,
                        fromBlock: base.blockNumber,
                        fromBlockHash: base.blockHash,
                        toBlock: r.blockNumber,
                        toBlockHash: r.blockHash,
                    },
                    msg,
                );
                await finality.alert(msg);
                if (onFinality) await onFinality({ kind: 'relanded', blockNumber: r.blockNumber, blockHash: r.blockHash }, info);
                base = { blockNumber: r.blockNumber, blockHash: r.blockHash };
                continue;
            }
            const nonceConsumedByOther = outcome.outcome === 'landed-not-ours' || outcome.outcome === 'reverted';
            const msg = `*[REORG]* transaction ${hash} was reorged out of block ${base.blockNumber} and has no receipt now${nonceConsumedByOther ? ' (its nonce was used by another transaction)' : ''}.`;
            sink.warn(
                {
                    op: 'mev.inclusion.reorged',
                    outcome: 'reorged-out',
                    hash,
                    fromBlock: base.blockNumber,
                    fromBlockHash: base.blockHash,
                    nonceConsumedByOther,
                    reconcile: outcome.outcome,
                },
                msg,
            );
            if (onFinality) await onFinality({ kind: 'reorged-out', nonceConsumedByOther }, info);
            else await finality.alert(msg);
            return;
        }
    };
    void run().catch(async (err: unknown) => {
        try {
            const msg = `Inclusion re-check failed for ${hash}: ${err instanceof Error ? err.message : String(err)}. The transaction stays recorded as included; check it on the explorer.`;
            sink.error({ op: 'mev.inclusion.recheck-failed', hash, submittedNonce, err }, msg);
            await finality.alert(msg);
        } catch (alertErr) {
            log.error({ op: 'mev.inclusion.recheck-failed', hash, err: alertErr }, 'Inclusion re-check failure alert could not be sent');
        }
    });
}

/**
 * The longest {@link reconcileInclusion} can run with a confirm window of `windowMs` (plan 24-18, the dashboard
 * sell budget in src/utils/exitBudget.ts). The window itself; then, because the deadline is checked only between
 * polls, the last poll started inside the window (its receipt read and its nonce read), the final receipt read
 * after the window and the one extra nonce read when the window's last nonce read failed: four sequential reads,
 * each bounded by RPC_TIMEOUT_MS (src/utils/provider.ts). The poll sleep never crosses the deadline.
 */
export function reconcileInclusionBoundMs(windowMs: number): number {
    return Math.max(0, windowMs) + 4 * rpcTimeoutMs();
}

/**
 * Pure reconciliation probe — receipt-primary, nonce-corroborating
 * (D-RECONCILE-RECEIPT, RESEARCH §Q3/Q4/Q5). Probes the deterministic signed-tx
 * hash receipt first; on a null receipt it corroborates with the on-chain nonce
 * ('latest' — NEVER 'pending') and polls a bounded window.
 *
 *   receipt.status===1                         → 'included' (return real hash)
 *   receipt.status===0                         → 'reverted' (genuine failure)
 *   receipt null, latest === submittedNonce    → not-yet-mined; keep polling,
 *                                                 then 'not-landed' at deadline
 *   receipt null, latest  >  submittedNonce     → nonce consumed but our hash has
 *                                                 no receipt → 'landed-not-ours'
 *   (AUD-TX-050) receipt null, latest > submittedNonce, a receipt for one of
 *   opts.lenderHashes                           → 'lost-race' (the takeover's lender
 *                                                 mined first; `hash` is its hash)
 *
 * Both receipt AND nonce are required signals; this is NOT `waitForTransaction`
 * keyed on receipt alone. Uses a manual bounded `while (Date.now() < deadline)`
 * poll with its own pollMs sleep.
 */
export async function reconcileInclusion(
    signedTxHash: string,
    submittedNonce: number,
    wallet: Wallet,
    provider: JsonRpcProvider,
    windowMs: number,
    pollMs: number,
    opts: { stopWhen?: () => boolean; lenderHashes?: readonly string[] } = {},
): Promise<ReconcileOutcome> {
    const deadline = Date.now() + windowMs;
    const lenderHashes = opts.lenderHashes ?? [];

    // AUD-TX-008 (OD-54, D-04): every provider call is bounded by RPC_TIMEOUT_MS (src/utils/provider.ts),
    // so a read inside the window can fail with a TIMEOUT (or any RPC error). A failed read gives no
    // information for that poll: it is logged and the window goes on, so one hung or failed call can
    // neither stretch the window nor end the attempt with its outcome unknown. The reads after the
    // window (the final receipt, and a nonce read when the last one in the window failed) are not
    // caught: an outcome is never decided on reads that all failed.
    const readOrNull = async <T>(read: string, call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
        try {
            return { ok: true, value: await call() };
        } catch (err) {
            log.warn(
                { op: 'mev.reconcile.rpc-error', read, signedTxHash, submittedNonce, err },
                'reconcileInclusion: a chain read failed inside the confirm window — no information this poll, polling on',
            );
            return { ok: false };
        }
    };

    // Probe at least once even if windowMs is ~0 (do/while).
    let sawAdvancedNonce = false;
    let lastNonceReadFailed = false;
    do {
        const receiptRead = await readOrNull('getTransactionReceipt', () => provider.getTransactionReceipt(signedTxHash));
        const receipt = receiptRead.ok ? receiptRead.value : null;
        if (receipt) {
            if (receipt.status === 1) {
                return { outcome: 'included', hash: signedTxHash, receipt };
            }
            if (receipt.status === 0) {
                return { outcome: 'reverted', receipt };
            }
            // status null (pre-Byzantium / unknown) — treat as not-yet-determined; keep polling.
        }

        // Receipt not yet visible — corroborate with the on-chain nonce.
        const nonceRead = await readOrNull('getTransactionCount', () => provider.getTransactionCount(wallet.address, 'latest'));
        lastNonceReadFailed = !nonceRead.ok;
        if (nonceRead.ok) {
            const latest = nonceRead.value;
            if (latest > submittedNonce) {
                // Nonce consumed but our hash has no receipt yet. Keep polling within the
                // window for the receipt to propagate; if it never appears, the nonce was
                // consumed by some OTHER tx (manual/competing) → 'landed-not-ours'.
                sawAdvancedNonce = true;
                // AUD-TX-050 (CR-14, D-57): a takeover attempt's lender (the settling transaction it races) that
                // mined is what consumed the nonce: a lost race, never landed-not-ours (one nonce, one transaction).
                for (const h of lenderHashes) {
                    const lenderRead = await readOrNull('getTransactionReceipt', () => provider.getTransactionReceipt(h));
                    if (lenderRead.ok && lenderRead.value) return { outcome: 'lost-race', hash: h, receipt: lenderRead.value };
                }
            } else if (latest < submittedNonce) {
                // Should be impossible under the re-fetch scheme. Surface the anomaly
                // (project memory: don't dismiss anomalies) but treat as not-landed.
                log.warn(
                    { op: 'mev.reconcile.nonce-anomaly', latest, submittedNonce, signedTxHash },
                    'reconcileInclusion: on-chain nonce is BELOW the submitted nonce (unexpected)',
                );
            }
        }

        if (Date.now() >= deadline) break;
        // AUD-TX-003 (D-02): the caller may end the window early (a buy whose attempt an anti-rug exit
        // now waits behind); never while the nonce has advanced (the receipt may still be propagating).
        if (!sawAdvancedNonce && opts.stopWhen?.()) break;
        await sleep(pollMs);
    } while (Date.now() < deadline);

    // Final receipt check after the loop (covers the propagation-lag tail where the
    // nonce advanced mid-window and the receipt lands on the very last poll).
    const finalReceipt = await provider.getTransactionReceipt(signedTxHash);
    if (finalReceipt) {
        if (finalReceipt.status === 1) return { outcome: 'included', hash: signedTxHash, receipt: finalReceipt };
        if (finalReceipt.status === 0) return { outcome: 'reverted', receipt: finalReceipt };
    }

    // The window's last nonce read failed: read it once more (not caught), so 'not-landed' is never
    // reported for a nonce another transaction consumed.
    if (!sawAdvancedNonce && lastNonceReadFailed) {
        const latest = await provider.getTransactionCount(wallet.address, 'latest');
        if (latest > submittedNonce) sawAdvancedNonce = true;
    }

    // AUD-TX-050: the lender's receipts once more after the window (not caught, as the reads above).
    if (sawAdvancedNonce) {
        for (const h of lenderHashes) {
            const lenderReceipt = await provider.getTransactionReceipt(h);
            if (lenderReceipt) return { outcome: 'lost-race', hash: h, receipt: lenderReceipt };
        }
    }

    return { outcome: sawAdvancedNonce ? 'landed-not-ours' : 'not-landed' };
}

/** AUD-TX-029 (D-52): the operator text of an escalation that ran out of attempts below the ceiling. */
export function budgetExhaustedMessage(attemptsUsed: number, highestFeeWei: bigint, ceilingWei: bigint, stepKey: string): string {
    return (
        `MEV bundle not included after ${attemptsUsed} attempt(s): attempt budget exhausted at a ${highestFeeWei.toString()} wei priority fee, ` +
        `below the ${ceilingWei.toString()} wei ceiling. Raise the attempt budget (MEV_SELL_FALLBACK_ATTEMPTS for routine sells) ` +
        `or the per-retry tip step (${stepKey}), or resubmit manually.`
    );
}

/**
 * Resolve a reconciliation outcome reached via the nonce-advanced short-circuit
 * (step 1) into a returned hash or a thrown genuine failure. Shares the exact
 * op:/alert vocabulary with the main loop.
 */
export async function resolveOutcome(
    outcome: ReconcileOutcome,
    signedTxHash: string,
    logSink: ReconcileLogger,
    alert: (msg: string) => Promise<void>,
    meta: { attempt: number; ceilingHit: boolean },
): Promise<string> {
    if (outcome.outcome === 'included') {
        logSink.info(
            { op: 'mev.reconcile.included', minedTxHash: outcome.hash, attempt: meta.attempt },
            'Reconciled inclusion after nonce advanced — the prior attempt landed',
        );
        return outcome.hash as string;
    }
    if (outcome.outcome === 'reverted') {
        const msg = `MEV tx mined but REVERTED (status 0) (nonce-advanced reconcile, attempt ${meta.attempt}).`;
        logSink.error({ op: 'mev.reconcile.mined-but-reverted', attempt: meta.attempt, signedTxHash }, msg);
        await alert(msg);
        throw new Error(msg);
    }
    if (outcome.outcome === 'landed-not-ours') {
        const msg = `MEV nonce advanced but our hash has no receipt (landed-not-ours, attempt ${meta.attempt}); failing loudly.`;
        logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt: meta.attempt, signedTxHash }, msg);
        await alert(msg);
        throw new Error(msg);
    }
    // not-landed despite an advanced nonce: the nonce moved but neither our receipt
    // nor a competing consumer is visible. Treat as landed-not-ours (loud failure)
    // rather than silently resubmitting (which would risk a double-action).
    const msg = `MEV nonce advanced but reconciliation found no receipt within the window (attempt ${meta.attempt}); failing loudly to avoid a double-action.`;
    logSink.error({ op: 'mev.reconcile.landed-not-ours', attempt: meta.attempt, signedTxHash }, msg);
    await alert(msg);
    throw new Error(msg);
}
