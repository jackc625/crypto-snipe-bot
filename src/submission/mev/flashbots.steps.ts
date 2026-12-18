import { type JsonRpcProvider, type Wallet, type TransactionRequest, isError, keccak256 } from 'ethers';
import type { FlashbotsBundleProvider, FlashbotsTransaction, FlashbotsTransactionResponse } from '@flashbots/ethers-provider-bundle';
import type { BroadcastHandle, StrategyChainConfig, TakeoverInput } from './types.ts';
import {
    reconcileInclusion,
    capFeeToCeiling,
    attemptRequest,
    type AttemptContext,
    type FeeBid,
    type FeeMarket,
    type ReconcileConfig,
    type ReconcileOutcome,
    type SubmitResult,
} from './reconciliation.ts';
import { takeoverBidOrThrow } from './takeoverBid.ts';
import { log, waitForHead, parseBuilders, bundleTargetBlocks, rawSendBundle } from './flashbotsBundle.ts';
import { readEnvText } from '../../config/envNumber.ts';

interface FlashbotsRun {
    readonly txRequest: TransactionRequest;
    readonly provider: JsonRpcProvider;
    readonly broadcast: BroadcastHandle | undefined;
    readonly chain: StrategyChainConfig;
    readonly relayUrl: string;
    readonly authSigner: Wallet;
    readonly flashbotsProvider: FlashbotsBundleProvider;
    readonly chainId: bigint;
    readonly market: FeeMarket;
    readonly gasCeilingWei: bigint;
    readonly baseFeeWei: bigint;
    readonly maxFeeBaseWei: bigint;
    readonly cfg: ReconcileConfig;
}

interface BundleTarget {
    readonly targetBlock: number;
    readonly lastTargetBlock: number;
    readonly lastTargetPlannedAt: number;
    readonly waitUntilCannotLand: () => Promise<'passed' | 'bound'>;
}

/** D-57: the takeover bid over the settling transaction, or nothing signed (tx.takeover.below-bump). */
const takeoverBid = (tk: TakeoverInput, market: FeeBid, feeMarket: 'eip1559' | 'legacy'): FeeBid => takeoverBidOrThrow(log, tk, market, feeMarket);

export async function attemptBundleTx(run: FlashbotsRun, a: AttemptContext, tk: TakeoverInput | null): Promise<TransactionRequest> {
    const { txRequest, broadcast, market } = run;
    // CR-02: ETH chain template declares `gas: { type: 'eip1559', ... }`, so the
    // multiplier MUST flow into maxFeePerGas / maxPriorityFeePerGas — applying it
    // only to legacy `gasPrice` silently fails to outbid on EIP-1559 chains.
    // AUD-BUY-018 (OD-32, D-16): a later attempt of a buy signs a fresh build (its own deadline).
    const attemptTx = await attemptRequest(a, txRequest, broadcast);
    const populatedTx: TransactionRequest = {
        ...attemptTx,
        gasLimit: txRequest.gasLimit || run.chain.gas.maxGasLimit,
        nonce: a.nonce, // helper-supplied re-fetched 'latest' (D-NONCE-SAFE-RETRY)
        chainId: run.chainId,
    };

    if (market.kind === 'eip1559') {
        // CR-01: a.priorityFeeWei is the helper's affordability/ceiling-clamped
        // fee, with the multiplier-scaled chain priority ALREADY folded in as the
        // competitive floor BEFORE the clamp (chainPriorityWei in feeInputs). It is
        // the FINAL authority on the submitted priority fee — use it DIRECTLY. We
        // must NOT take a second max() against the unclamped chain rate here: that
        // was the CR-01 bypass that let the buy bid above the 5-gwei ceiling and
        // consume the reserved sell gas (stranding the exit). maxFeePerGas is set
        // consistently to baseFee + the clamped priority (the same effective price
        // the affordability reserve models — also closes WR-03's modeling gap); it
        // is never max()'d against an unclamped chainMaxFee that would re-introduce
        // overspend. priority <= maxFee holds by construction (baseFee >= 0).
        // AUD-TX-019: clamped to the leg's total gas-price ceiling (unchanged below it).
        const capped = capFeeToCeiling(
            { maxFeePerGas: run.maxFeeBaseWei + a.priorityFeeWei, maxPriorityFeePerGas: a.priorityFeeWei },
            tk !== null ? tk.ceilings.totalWei : run.gasCeilingWei,
        );
        // D-57: a takeover bids at least the replacement bump over the settling transaction on both
        // fields, under the anti-rug ceilings (re-evaluated at every attempt at the lent nonce).
        const b = (tk !== null ? takeoverBid(tk, capped, 'eip1559') : capped) as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
        populatedTx.maxPriorityFeePerGas = b.maxPriorityFeePerGas;
        populatedTx.maxFeePerGas = b.maxFeePerGas;
        populatedTx.type = 2;
    } else {
        // AUD-TX-030 (D-52): clamp-is-final on the legacy path too. The submitted gasPrice is the market
        // gas price + a.priorityFeeWei, the helper's escalated (per attempt), tip-ceiling- and
        // affordability-clamped fee (the multiplier-scaled gas price is folded into chainPriorityWei as
        // the competitive floor BEFORE that clamp), held under the leg's total gas-price ceiling
        // (AUD-TX-019). It is never the raw applyGasMultiplier(gasPrice), which escaped the escalation,
        // the tip ceiling and the affordability clamp (the CR-01 bypass the other legacy branches removed).
        const capped = capFeeToCeiling({ gasPrice: run.baseFeeWei + a.priorityFeeWei }, tk !== null ? tk.ceilings.totalWei : run.gasCeilingWei);
        // D-57: on a legacy market the one gas price rises at least the replacement bump for a takeover.
        populatedTx.gasPrice = (tk !== null ? (takeoverBid(tk, capped, 'legacy') as { gasPrice: bigint }) : capped).gasPrice;
    }
    return populatedTx;
}

export async function signAttemptBundle(
    run: FlashbotsRun,
    wallet: Wallet,
    a: AttemptContext,
    tk: TakeoverInput | null,
    populatedTx: TransactionRequest,
    lastTargetBlock: number,
): Promise<string[]> {
    const { broadcast, flashbotsProvider } = run;
    // D-SIMULATE-BEFORE-SUBMIT: simulate the bundle before submitting so a
    // reverting tx is never escalated-and-resubmitted. flashbotsProvider.simulate
    // (eth_callBundle) is the relay-level simulate; a revert here signals failure
    // so the helper fails cleanly rather than broadcasting a doomed tx.
    //
    // Pitfall 2: signBundle is called ONCE per attempt — the SAME `signedBundle`
    // bytes are reused for the simulate, the raw multi-block fanout, AND the
    // library sendBundle. Re-signing per block would re-fetch the nonce and break
    // the deterministic reconcile hash. signedBundle is hoisted out of the
    // try so the multi-builder loop below can reuse the identical bytes.
    let signedBundle: string[];
    try {
        signedBundle = await flashbotsProvider.signBundle([{ signer: wallet, transaction: populatedTx }]);
    } catch (signErr) {
        log.error({ op: 'flashbots.simulate.revert', attempt: a.attempt, err: signErr }, 'Pre-submit bundle simulation failed — not submitting a reverting tx');
        throw signErr;
    }
    // D-12 (plan 24-10, AUD-DB-004): the signed transaction's hash is reported to the caller BEFORE
    // the bundle reaches the relay (simulate, sendBundle and the fanout below), so a write-ahead
    // record holds it before any send. The signature is deterministic, so sendBundle's own signing
    // of the same transaction yields this same hash. A throw from the hook sends nothing.
    if (broadcast?.onSigned) broadcast.onSigned({ hash: keccak256(signedBundle[0]), nonce: a.nonce, lastTargetBlock });
    if (tk !== null) {
        // D-57: the takeover transaction's hash reaches the lender's write-ahead record before the
        // bundle reaches the relay; a throw sends nothing and leaves the grant unsettled.
        const takeoverHash = keccak256(signedBundle[0]);
        // AUD-TX-040 (WR-25): with its last target block, so the lender's ladder is not stopped by it once it can no longer land.
        tk.recordSigned(takeoverHash, a.nonce, { token: tk.token, lastTargetBlock });
        log.warn(
            {
                op: 'tx.takeover.signed',
                route: 'flashbots',
                nonce: a.nonce,
                hash: takeoverHash,
                cancelled: tk.priorHashes.map((hash) => ({ hash })),
                maxFeePerGas: populatedTx.maxFeePerGas?.toString() ?? null,
                maxPriorityFeePerGas: populatedTx.maxPriorityFeePerGas?.toString() ?? null,
                gasPrice: populatedTx.gasPrice?.toString() ?? null,
            },
            'Anti-rug takeover: bundle transaction signed on the settling nonce at the replacement bump, before any relay send',
        );
    }
    return signedBundle;
}

export async function simulateAttemptBundle(
    run: FlashbotsRun,
    a: AttemptContext,
    tk: TakeoverInput | null,
    signedBundle: string[],
    targetBlock: number,
): Promise<void> {
    try {
        const sim = await run.flashbotsProvider.simulate(signedBundle, targetBlock);
        if ('error' in sim) {
            // RelayResponseError — the relay refused to simulate the bundle.
            throw new Error(`Flashbots simulate rejected: ${sim.error.message}`);
        }
        // SimulationResponseSuccess: firstRevert is set if ANY tx in the bundle
        // reverted; a per-tx TransactionSimulationRevert carries error/revert.
        if (sim.firstRevert && 'error' in sim.firstRevert) {
            throw new Error(`Flashbots simulate: tx would revert (${sim.firstRevert.error || sim.firstRevert.revert})`);
        }
    } catch (simErr) {
        log.error({ op: 'flashbots.simulate.revert', attempt: a.attempt, err: simErr }, 'Pre-submit bundle simulation failed — not submitting a reverting tx');
        // Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05, D-57): a simulation refusal (or a failed
        // simulate call) comes before sendBundle, so the takeover never reached the relay: its hash no longer
        // holds back the lender's own replacement ladder.
        if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));
        throw simErr;
    }
}

export async function sendAttemptBundle(
    run: FlashbotsRun,
    wallet: Wallet,
    a: AttemptContext,
    tk: TakeoverInput | null,
    populatedTx: TransactionRequest,
    signedBundle: string[],
    target: BundleTarget,
): Promise<{ sent: FlashbotsTransaction } | { unconfirmed: SubmitResult }> {
    const { broadcast, flashbotsProvider } = run;
    const { targetBlock, lastTargetBlock, lastTargetPlannedAt, waitUntilCannotLand } = target;
    // The library sendBundle on block+1 is the deterministic real-hash / nonce
    // source (bundleHash + bundleTransactions; since AUD-TX-009 the strategy
    // waits with its own poll, see below). WR-01 (21.3-06): this MUST run BEFORE the raw
    // multi-builder fanout so the deterministic reconcile hash is obtained and the
    // BroadcastHandle is written FIRST. Pre-WR-01 the raw fanout ran first and the
    // hash was produced only after it; a mid-fanout relay error (e.g. a transient
    // 5xx on block+2) threw BEFORE the hash was ever written, orphaning a bundle
    // that may have landed at block+1 → the LADYS false-negative this phase kills.
    // This single library call does NOT carry `builders` (it can't); it only
    // obtains the FlashbotsTransactionResponse the reconcile machinery needs.
    let bundle: Awaited<ReturnType<typeof flashbotsProvider.sendBundle>>;
    try {
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): from here the bundle may reach the relay.
        if (broadcast) broadcast.sendStarted = true;
        bundle = await flashbotsProvider.sendBundle([{ signer: wallet, transaction: populatedTx }], targetBlock);
    } catch (sendErr) {
        if (!isError(sendErr, 'TIMEOUT')) throw sendErr;
        // AUD-TX-008 (D-04): the relay did not answer within RPC_TIMEOUT_MS, so the bundle may or may
        // not have reached it. The signed bytes are the same ones simulated above (deterministic
        // signature), so this attempt's outcome is decided from chain truth on that hash: return it
        // unconfirmed and let the shared reconciliation read its receipt and the wallet nonce.
        const signedTxHash = keccak256(signedBundle[0]);
        log.warn(
            { op: 'flashbots.send.relay-timeout', attempt: a.attempt, signedTxHash, targetBlock, err: sendErr },
            'Flashbots sendBundle timed out (RPC_TIMEOUT_MS) — deferring to chain-state reconciliation of the signed hash',
        );
        if (broadcast) {
            broadcast.signedTxHash = signedTxHash;
            broadcast.submittedNonce = a.nonce;
            // Plan 24-31 (AUD-TX-056, CR-24; D-57): a takeover's lender hashes go with its hash and nonce.
            broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;
            // Plan 24-31 (AUD-EXIT-050, D-625): the attempt's last target block and when its targets were planned.
            broadcast.lastTargetBlock = lastTargetBlock;
            broadcast.lastTargetPlannedAt = lastTargetPlannedAt;
        }
        return { unconfirmed: { signedTxHash, submittedNonce: a.nonce, nativeConfirmed: false, lastTargetBlock, waitUntilCannotLand } };
    }
    return { sent: bundle };
}

export function acceptSentBundle(
    run: FlashbotsRun,
    a: AttemptContext,
    tk: TakeoverInput | null,
    signedBundle: string[],
    bundle: FlashbotsTransaction,
    target: BundleTarget,
): { response: FlashbotsTransactionResponse; realHash: string; submittedNonce: number } {
    const { broadcast } = run;
    const { targetBlock, lastTargetBlock, lastTargetPlannedAt } = target;
    if ('error' in bundle) {
        // Plan 24-31 Task 1 (AUD-TX-053, WR-73; D-05): the relay answered sendBundle with an explicit refusal, so the
        // bundle is not live: a takeover's hash is taken back from its lender. Never after the non-timeout sendBundle
        // throw above, the missing-hash guard or a fan-out throw below: the bundle may be live for its target block,
        // and a withdrawn live hash would re-open the lender's replacement ladder against a live anti-rug bundle.
        if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));
        throw new Error(`Flashbots error: ${bundle.error.message}`);
    }

    // Phase 14: the REAL signed-tx hash is deterministic regardless of inclusion;
    // the reconciler probes its receipt. Defensive guard throws loudly if the
    // library response shape is malformed (missing hash) rather than silently
    // casting undefined to string.
    const realHash = bundle.bundleTransactions?.[0]?.hash;
    if (!realHash) {
        throw new Error(`Flashbots bundle response missing bundleTransactions[0].hash for block ${targetBlock}`);
    }
    const submittedNonce = bundle.bundleTransactions[0].nonce ?? a.nonce;

    // WR-01 (21.3-06): write the reconcile hash + submitted nonce into the caller's
    // BroadcastHandle NOW — BEFORE the raw fanout below can throw. submitWithReconciliation
    // also writes it from this attempt's SubmitResult on the normal path, but on a
    // mid-fanout throw the closure never returns a SubmitResult, so writing here is
    // what guarantees the no-double-buy / reconcile machinery still has a hash to
    // probe a landed bundle. (CR-02 side-channel — never a pre-signed phantom.)
    if (broadcast) {
        broadcast.signedTxHash = realHash;
        broadcast.submittedNonce = submittedNonce;
        // Plan 24-31 (AUD-TX-056, 24-REVIEW.md CR-24; D-57, D-411): a takeover attempt's lender hashes are written
        // with its hash and nonce, before the fan-out can throw: the no-double-sell guard then reconciles the
        // takeover hash with them, so a lender that mines there is a lost race (the public fallback sells on the
        // next nonce), never landed-not-ours. A non-takeover attempt clears them. The helper writes the same
        // value again from the SubmitResult on the normal path (lenderHashes when the grant stays unsettled).
        broadcast.lenderHashes = tk !== null ? tk.priorHashes : undefined;
        // Plan 24-31 (AUD-EXIT-050, D-625): written before the fan-out too, so a fan-out that throws mid-way
        // still leaves them (a planned block the fan-out never reached only lengthens the guard's bounded wait).
        broadcast.lastTargetBlock = lastTargetBlock;
        broadcast.lastTargetPlannedAt = lastTargetPlannedAt;
    }
    return { response: bundle, realHash, submittedNonce };
}

export async function fanOutAttemptBundle(run: FlashbotsRun, a: AttemptContext, signedBundle: string[], targetBlock: number): Promise<void> {
    // D-PRIVATE-INCLUSION-HARDEN mech 1 + 2: MULTI-BUILDER fanout via a RAW
    // eth_sendBundle (the library drops `builders` — Pitfall 1) + MULTI-BLOCK
    // targeting (the SAME signed bytes to block+1 .. block+MEV_BUY_TARGET_BLOCKS).
    // This widens private builder coverage so a calm-gas bundle is eligible in
    // each of N consecutive slots regardless of which builder wins. Still PRIVATE
    // builder-to-builder routing — never the public mempool (Pitfall 3).
    // Runs AFTER the reconcile hash is captured (WR-01): a mid-fanout relay error
    // now throws with the BroadcastHandle already populated.
    const builders = parseBuilders(readEnvText('MEV_BUILDERS'));
    const targetBlocks = bundleTargetBlocks();
    for (let i = 0; i < targetBlocks; i++) {
        const tb = targetBlock + i; // targetBlock is already head+1
        let res: Awaited<ReturnType<typeof rawSendBundle>>;
        try {
            res = await rawSendBundle(run.relayUrl, run.authSigner, signedBundle, tb, builders);
        } catch (fanoutErr) {
            if (!isError(fanoutErr, 'TIMEOUT')) throw fanoutErr;
            // AUD-TX-008 (D-04): the bundle already went to the relay for its first target above; a
            // fanout call that timed out only narrows the builders that saw it. The attempt goes on and
            // is reconciled from chain truth.
            log.warn(
                { op: 'flashbots.fanout.relay-timeout', attempt: a.attempt, targetBlock: tb, err: fanoutErr },
                'Flashbots eth_sendBundle fanout call timed out (RPC_TIMEOUT_MS) — continuing; the attempt is reconciled from chain state',
            );
            continue;
        }
        if (res.error) {
            throw new Error(`Flashbots eth_sendBundle error (block ${tb}): ${res.error.message}`);
        }
    }
}

export async function decideAttemptBundle(
    run: FlashbotsRun,
    wallet: Wallet,
    a: AttemptContext,
    bundle: FlashbotsTransactionResponse,
    realHash: string,
    submittedNonce: number,
    targetBlock: number,
): Promise<boolean> {
    const { provider, cfg } = run;
    // AUD-TX-009 (OD-6, D-01, D-04; operator ruling BUNDLE-WAIT-REVIEW-01): the bot's own
    // bounded wait, never the library's listener-based bundle wait (see waitForHead). As the
    // library's wait did, it ends once this attempt's FIRST target block exists (bounded by the
    // confirm window), so an attempt's timing is unchanged. The attempt is then decided from chain
    // truth, the signed hash's receipt and the wallet nonce, with reconcileInclusion. The native
    // signal keeps the library's BundleIncluded meaning, "the signed transaction is in a block":
    // a receipt of either status. Its status is the shared loop's to judge (AUD-TX-020: a status-0
    // receipt is reported mined-but-reverted there, never a success). No receipt (not landed, or
    // the nonce taken by another transaction) and a failed read go to the shared loop's reconcile
    // window, as the library's "block passed" and "nonce too high" verdicts did. The signed bytes,
    // the targets and the receipt-primary rule are unchanged.
    const headWait = await waitForHead(provider, targetBlock, cfg.confirmWindowMs, cfg.pollMs);
    if (headWait === 'bound') {
        log.warn(
            { op: 'flashbots.wait.head-bound', attempt: a.attempt, signedTxHash: realHash, targetBlock, boundMs: cfg.confirmWindowMs },
            'Bundle wait: the first target block did not appear within the confirm window; deciding from chain state',
        );
    }
    let decided: ReconcileOutcome | null = null;
    try {
        decided = await reconcileInclusion(realHash, submittedNonce, wallet, provider, 0, cfg.pollMs);
    } catch (err) {
        log.warn(
            { op: 'flashbots.wait.decide-error', attempt: a.attempt, signedTxHash: realHash, targetBlock, err },
            'Bundle wait ended, but its chain-state read failed; deciding in the shared reconcile window',
        );
    }
    const inBlock = decided?.outcome === 'included' || decided?.outcome === 'reverted';

    if (inBlock) {
        // EXIT-LIVE-04 capture mechanism: surface BOTH the bundle hash and the
        // mined tx hash from the same FlashbotsTransactionResponse so the live
        // capture can map bundleHash -> minedTxHash. T-21-01-03: log ONLY public,
        // on-chain-resolvable values (bundleHash, minedTxHash, block) — never the
        // signed raw tx or FLASHBOTS_AUTH_KEY.
        log.info(
            {
                op: 'flashbots.bundle.included',
                bundleHash: bundle.bundleHash,
                minedTxHash: realHash,
                block: decided?.receipt?.blockNumber ?? targetBlock,
            },
            'Flashbots bundle mapping',
        );
    }
    return inBlock;
}

export async function logBundleStats(run: FlashbotsRun, bundle: FlashbotsTransactionResponse, targetBlock: number): Promise<void> {
    // D-PRIVATE-INCLUSION-HARDEN mech (telemetry) + STOP-THE-LINE-05-D /
    // D-EVIDENCE-BUY-INCLUSION: per-builder inclusion telemetry. Always query
    // getBundleStatsV2 (RESEARCH OQ#2 "always log stats") to PROVE the root cause
    // and confirm multi-builder inclusion live:
    //   consideredByBuildersAt empty (or only BuilderNet) while the winning block
    //     came from beaverbuild/Titan → "never seen by the winner" = builder coverage.
    //   consideredByBuildersAt populated but sealedByBuildersAt empty → "seen, not
    //     sealed" = pricing/timing.
    // T-21.3-01-03 (Information disclosure): log ONLY public, on-chain-resolvable
    // values (pubkeys + booleans) — NEVER the auth key or the signed raw tx
    // (mirrors the flashbots.bundle.included T-21-01-03 discipline above). Best-
    // effort: a stats-query failure must not fail the submit/reconcile path.
    if (bundle.bundleHash) {
        try {
            const stats = await run.flashbotsProvider.getBundleStatsV2(bundle.bundleHash, targetBlock);
            if (stats && !('error' in stats)) {
                log.info(
                    {
                        op: 'flashbots.bundle.stats',
                        bundleHash: bundle.bundleHash,
                        targetBlock,
                        isSimulated: stats.isSimulated,
                        isHighPriority: stats.isHighPriority,
                        consideredByBuilders: stats.consideredByBuildersAt.map((p) => p.pubkey),
                        sealedByBuilders: stats.sealedByBuildersAt.map((p) => p.pubkey),
                    },
                    'Per-builder bundle inclusion telemetry',
                );
            }
        } catch (statsErr) {
            log.warn(
                { op: 'flashbots.bundle.stats.error', bundleHash: bundle.bundleHash, targetBlock, err: statsErr },
                'getBundleStatsV2 query failed — telemetry only, submit/reconcile unaffected',
            );
        }
    }
}
