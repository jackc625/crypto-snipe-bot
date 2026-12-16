// src/utils/mevStrategies/passthrough.ts
// Passthrough MEV strategy for chains with natively private mempools.
// Base sequencer mempool is private; Arbitrum uses FCFS ordering.
// No external MEV service needed -- direct transaction submission.
//
// Phase 21.1 / STOP-THE-LINE-02 (D-SHARED-HELPER): now a THIN WRAPPER around the
// shared `submitWithReconciliation` helper. The old fetch-once-then-increment
// nonce loop and the `tx.wait(3)` timeout → `throw 'TX failed'` path are GONE — under RPC
// lag a buy/sell that actually landed could be reported failed (the LADYS class
// on Base/Arb) and the incrementing nonce permitted a double-spend. The helper
// owns nonce-safe retry + receipt/nonce reconciliation + bounded confirm-window +
// capped fee escalation; this wrapper only builds the per-attempt `submit`
// closure (simulate-before-submit + wallet.sendTransaction). The fork test
// (21.1-03) and fork rehearsal (21.1-06) exercise THIS strategy's reconciliation
// path (a local fork has no Flashbots relay). The `MevStrategy.sendTransaction`
// signature is UNCHANGED.
import { JsonRpcProvider, Wallet, type TransactionRequest, Transaction, keccak256, isError } from 'ethers';
import type { MevStrategy, BroadcastHandle, StrategyChainConfig, TakeoverInput } from './types.ts';
import { applyGasMultiplier, TakeoverLostRaceError } from './types.ts';
import {
    submitWithReconciliation,
    buildReconcileConfig,
    latestFeeMarket,
    feeMarketBaseWei,
    enforceGasPriceCeiling,
    capFeeToCeiling,
    exitL1FeeWei,
    gasPriceCeiling,
    attemptBid,
    attemptRequest,
    replacementBid,
    type AttemptContext,
    type FeeBid,
    type SubmitResult,
    freshNonce,
    strategyHelperAlert,
} from './reconciliation.ts';
import { logger } from '../../infra/logger.ts';
import { settleUnderLock, type SentTransaction } from '../../utils/txSettle.ts';
import { NonceLockError } from '../../infra/concurrency/nonceAuthority.ts';

const log = logger.child({ module: 'mev-passthrough' });

/**
 * AUD-TX-039 (WR-24, D-04): a broadcast error after which the node may still hold the transaction: a
 * timeout (RPC_TIMEOUT_MS), a transport or server failure, or the node already knowing it. Every other
 * error is the node's own refusal of the transaction, which then never reached its pool.
 */
function broadcastMayHaveLanded(err: unknown): boolean {
    if (isError(err, 'TIMEOUT') || isError(err, 'NETWORK_ERROR') || isError(err, 'SERVER_ERROR')) return true;
    const text = String(
        (err as { info?: { error?: { message?: unknown } } } | null)?.info?.error?.message ?? (err as { message?: unknown } | null)?.message ?? '',
    );
    return /already known/i.test(text);
}

export class PassthroughMevStrategy implements MevStrategy {
    readonly name: string;
    private chain: StrategyChainConfig;

    constructor(chain: StrategyChainConfig) {
        this.chain = chain;
        this.name = `passthrough-${chain.name}`;
    }

    async healthCheck(): Promise<boolean> {
        // Passthrough chains (Base, Arbitrum) have natively private mempools.
        // No external MEV service to check -- always healthy.
        log.info({ strategy: this.name }, 'Passthrough MEV: always healthy (native private mempool)');
        return true;
    }

    async sendTransaction(
        txRequest: TransactionRequest,
        wallet: Wallet,
        provider: JsonRpcProvider,
        maxRetries = 3,
        gasMultiplier?: number,
        broadcast?: BroadcastHandle,
    ): Promise<string> {
        const chainId = (await provider.getNetwork()).chainId;
        // AUD-TX-007 (OD-55, D-17; review L288@0b6e6a0): the chain's CONFIGURED fee market, read first;
        // a failed read refuses this send before anything is priced or signed (fail closed).
        const market = await latestFeeMarket({ chain: this.chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });
        // AUD-TX-019 (OD-55, D-17): a base fee (legacy: gas price) above this leg's total gas-price ceiling
        // refuses the send before anything is priced (logged and alerted); every fee field below is clamped
        // to the ceiling, so no attempt bids above it.
        const gasCeilingWei = await enforceGasPriceCeiling({ chain: this.chain }, market, broadcast?.leg ?? 'buy', {
            alert: broadcast?.finality?.alert,
            logSink: log,
        });
        // AUD-TX-021 (OD-55, D-17): the eventual sell's L1 data fee (Base: the GasPriceOracle; 0 on other
        // chains, read nothing); a failed read refuses this send as unaffordable (fail closed).
        const l1ExitFeeWei = await exitL1FeeWei({ chain: this.chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });
        const feeData = market.kind === 'eip1559' ? await provider.getFeeData() : null;

        // Buy gas limit; the sell leg reserves the same chain gas budget so the exit
        // can always submit (D-FEE-ESCALATION affordability bound).
        // AUD-TX-027 (OD-72, D-18): one gas basis, the chain maxGasLimit. The sell leg is reserved at
        // the chain's maxGasLimit, the basis the entry gate (preflight.ts checkEntryExitAffordability)
        // prices the exit at, never at this transaction's own estimate; a transaction with no gas limit
        // is sent at maxGasLimit. (A buy's estimate above maxGasLimit is skipped before this strategy runs,
        // src/bot.ts capBuyGasLimit.)
        const buyGasLimit = (txRequest.gasLimit as bigint | undefined) ?? this.chain.gas.maxGasLimit;
        const sellGasLimit = this.chain.gas.maxGasLimit;

        // Affordability inputs constant across attempts (D-FEE-ESCALATION).
        const walletBalanceWei = await provider.getBalance(wallet.address);
        const snipeValueWei = (txRequest.value as bigint | undefined) ?? 0n;
        // AUD-TX-007: the affordability and reserve math prices at the REAL latest base fee (legacy: the
        // gas price), never maxFeePerGas - maxPriorityFeePerGas (2 x base). The submitted maxFeePerGas
        // keeps ethers' 2 x base headroom as its cap: 2 x base + the clamped priority fee, as before.
        const baseFeeWei = feeMarketBaseWei(market);
        const maxFeeBaseWei = market.kind === 'eip1559' ? 2n * market.baseFeeWei : baseFeeWei;
        // CR-01: the live market priority rate (Phase 19 gasMultiplier-scaled) is the
        // COMPETITIVE FLOOR, folded into the desired fee BEFORE the helper's
        // affordability/ceiling clamp so the submit closure uses a.priorityFeeWei
        // DIRECTLY (no second max() that would defeat the ceiling / sell-gas reserve).
        // On a legacy fee market (no EIP-1559 priority field) the competitive
        // floor is the scaled gasPrice ABOVE base (scaledGasPrice - baseFee), clamped
        // to >= 0 so a scaledGasPrice <= baseFee contributes no negative floor.
        let chainPriorityWei: bigint;
        if (feeData !== null) {
            chainPriorityWei = (applyGasMultiplier(feeData.maxPriorityFeePerGas, gasMultiplier) ?? 0n) as bigint;
        } else {
            const scaledGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;
            const legacyFloor = scaledGasPrice - baseFeeWei;
            chainPriorityWei = legacyFloor > 0n ? legacyFloor : 0n;
        }

        // AUD-TX-010 (OD-55, D-17): priced by this send's leg (unset means a buy): the leg's tip ceiling,
        // and the eventual sell reserved only on a buy.
        // AUD-TX-016 (OD-55, D-17): and by this chain's own tip floor and step.
        const cfg = buildReconcileConfig(process.env, sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain);

        // AUD-TX-018: the key of the leg's total ceiling, named if it blocks a same-nonce replacement.
        const gasCeilingKnob = gasPriceCeiling(this.chain, broadcast?.leg ?? 'buy').knob;
        // Plan 24-12 Task 10 (D-57, D-58): an exit acquisition handed a takeover grant signs its first
        // attempt on the settling nonce (used once; see BroadcastHandle.takeover).
        let takeoverOpen: TakeoverInput | null = broadcast?.takeover ?? null;
        const submit = async (a: AttemptContext): Promise<SubmitResult> => {
            let tk = takeoverOpen;
            takeoverOpen = null;
            if (tk !== null && a.nonce !== tk.nonce) {
                // The settling nonce was consumed before this attempt signed (the stuck transaction mined).
                if (a.nonce > tk.nonce) {
                    tk.settle({ status: 'lost-race' });
                    log.warn(
                        { op: 'tx.takeover.lost-race', nonce: tk.nonce, latest: a.nonce, prior: tk.priorHashes.map((hash) => ({ hash })) },
                        'The nonce this exit was lent was consumed before it signed: selling on the next nonce at its normal bid',
                    );
                    // Plan 24-12 Task 12 (D-57, AC-40): an upgraded exit's own stuck transaction mined first: stop.
                    if (tk.stopOnLostRace) throw new TakeoverLostRaceError(tk.nonce, null);
                }
                tk = null;
            }
            return signAndSettle(a, tk);
        };
        const signAndSettle = async (a: AttemptContext, tk: TakeoverInput | null): Promise<SubmitResult> => {
            let signedBid: FeeBid;
            // AUD-BUY-018 (OD-32, D-16): a later attempt of a buy signs a fresh build (its own deadline).
            const attemptTx = await attemptRequest(a, txRequest, broadcast);
            const populatedTx: TransactionRequest = {
                ...attemptTx,
                gasLimit: txRequest.gasLimit || this.chain.gas.maxGasLimit,
                nonce: a.nonce, // helper-supplied re-fetched 'latest' (D-NONCE-SAFE-RETRY)
                chainId,
            };

            // Use EIP-1559 if available, fallback to legacy.
            // Phase 19 / D-RACE-TELEMETRY: optional gasMultiplier elevates the anti-rug
            // exit's gas to improve race odds against the rug-puller.
            if (market.kind === 'eip1559') {
                // CR-01: a.priorityFeeWei is the helper's affordability/ceiling-clamped fee
                // (the multiplier-scaled chain priority is ALREADY folded in as the
                // competitive floor BEFORE the clamp via chainPriorityWei). Use it DIRECTLY
                // — NO second max() against the unclamped chain rate (the CR-01 bypass).
                // maxFeePerGas = baseFee + the clamped priority (consistent with the
                // affordability reserve model; closes WR-03). priority <= maxFee by
                // construction (baseFee >= 0).
                // AUD-TX-019: clamped to the leg's total gas-price ceiling (unchanged below it).
                const capped = capFeeToCeiling(
                    { maxFeePerGas: maxFeeBaseWei + a.priorityFeeWei, maxPriorityFeePerGas: a.priorityFeeWei },
                    tk !== null ? tk.ceilings.totalWei : gasCeilingWei,
                );
                // AUD-TX-018 (OD-55, D-17): a retry at the nonce the last attempt signed at bids at least 12.5%
                // above that bid on both fields (replacementBid), capped by the leg's ceilings, or signs nothing.
                // D-57: a takeover bids the same bump over the settling transaction, under the anti-rug ceilings.
                const b = (
                    tk !== null ? takeoverBid(tk, capped, 'eip1559') : attemptBid(a, capped, { wei: gasCeilingWei, knob: gasCeilingKnob }, 'eip1559')
                ) as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
                populatedTx.maxPriorityFeePerGas = b.maxPriorityFeePerGas;
                populatedTx.maxFeePerGas = b.maxFeePerGas;
                signedBid = b;
            } else {
                // Legacy fallback (no EIP-1559 field): clamp-is-final here too — the
                // submitted gasPrice is baseFee + the clamped priority (the scaled chain
                // gasPrice was folded into chainPriorityWei as the competitive floor before
                // the clamp). NOT an unclamped applyGasMultiplier(gasPrice) that would
                // escape the affordability/ceiling bound.
                // AUD-TX-019: clamped to the leg's total gas-price ceiling (unchanged below it).
                const capped = capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, tk !== null ? tk.ceilings.totalWei : gasCeilingWei);
                // AUD-TX-018: on a legacy market the one gas price rises at least 12.5% at a same-nonce retry.
                const b = (tk !== null ? takeoverBid(tk, capped, 'legacy') : attemptBid(a, capped, { wei: gasCeilingWei, knob: gasCeilingKnob }, 'legacy')) as {
                    gasPrice: bigint;
                };
                populatedTx.gasPrice = b.gasPrice;
                signedBid = b;
            }

            // D-SIMULATE-BEFORE-SUBMIT: simulate the exact populated tx before broadcast
            // so a reverting tx is never escalated-and-resubmitted. For an opaque
            // (already-encoded) TransactionRequest the v6 read-only equivalent of a
            // Contract `.staticCall` (mirror of bot.ts:659-667) is `provider.call(tx)` —
            // it executes the same calldata against current state and THROWS on revert.
            try {
                await provider.call({ ...populatedTx, from: wallet.address });
            } catch (simErr) {
                log.error(
                    { op: 'passthrough.simulate.revert', attempt: a.attempt, err: simErr },
                    'Pre-submit simulation (provider.call) reverted — not submitting a reverting tx',
                );
                throw simErr;
            }

            // D-12 (plan 24-10, AUD-DB-004): a caller with a write-ahead record (BroadcastHandle.onSigned,
            // the buy handlers) gets the signed hash BEFORE the transaction can reach any node: sign, report
            // the hash, then broadcast. These are the steps the wallet's own sendTransaction runs (populate,
            // drop `from`, sign, broadcast through the wallet's provider), so the signed bytes and the RPC
            // calls are the same; a throw from the hook broadcasts nothing. Since AUD-TX-039 every caller's
            // send takes these steps (see below).
            // D-57: a takeover transaction's hash reaches the lender's write-ahead record (recordSigned) the
            // same way, before any send; a throw sends nothing and leaves the grant unsettled.
            // AUD-TX-039 (WR-24, D-04): every send signs first and then broadcasts (the steps the wallet's own
            // sendTransaction runs, so the signed bytes and the RPC calls are the same), so the hash and the nonce
            // are known before the transaction can reach the node. A broadcast that times out (RPC_TIMEOUT_MS) or
            // fails in transport may still have been accepted: the attempt then settles that signed transaction
            // inside the lock like any other, and the lock is never released while it can land. A refusal the
            // node answered (funds, nonce, underpriced, a revert) is not ambiguous and still fails the attempt.
            const sendProvider = wallet.provider;
            if (!sendProvider) throw new Error('passthrough: the wallet has no provider to broadcast through');
            const pop = await wallet.populateTransaction(populatedTx);
            delete pop.from;
            const signedRaw = await wallet.signTransaction(Transaction.from(pop));
            const signedHash = keccak256(signedRaw);
            if (broadcast?.onSigned || (broadcast && tk !== null)) {
                broadcast.onSigned?.({ hash: signedHash, nonce: a.nonce });
                if (tk !== null) {
                    tk.recordSigned(signedHash, a.nonce, { token: tk.token });
                    log.warn(
                        { op: 'tx.takeover.signed', nonce: a.nonce, hash: signedHash, cancelled: tk.priorHashes.map((hash) => ({ hash })), bid: signedBid },
                        'Anti-rug takeover: signed on the settling nonce at the replacement bump, before any send',
                    );
                }
                // Plan 24-10 Task 4 (AUD-BUY-002, D-12): from here the transaction may reach the node.
                broadcast.sendStarted = true;
            }
            let tx: SentTransaction;
            try {
                tx = await sendProvider.broadcastTransaction(signedRaw);
            } catch (sendErr) {
                if (!broadcastMayHaveLanded(sendErr)) {
                    // Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05, D-57): the node refused the takeover outright, so
                    // it never reached the pool: its hash no longer holds back the lender's own replacement ladder.
                    if (tk !== null) tk.withdrawSigned(signedHash);
                    throw sendErr;
                }
                const signed = Transaction.from(signedRaw);
                tx = {
                    hash: signedHash,
                    nonce: signed.nonce,
                    to: signed.to,
                    data: signed.data,
                    value: signed.value,
                    gasLimit: signed.gasLimit,
                    chainId: signed.chainId,
                    type: signed.type,
                    maxFeePerGas: signed.maxFeePerGas,
                    maxPriorityFeePerGas: signed.maxPriorityFeePerGas,
                    gasPrice: signed.gasPrice,
                };
                log.warn(
                    { op: 'passthrough.send.unconfirmed', attempt: a.attempt, signedTxHash: signedHash, nonce: signed.nonce, err: sendErr },
                    'The broadcast did not answer (timeout or transport failure) and may have been accepted — settling the signed transaction with the wallet lock held',
                );
            }
            log.info({ txHash: tx.hash, attempt: a.attempt + 1 }, 'TX sent (passthrough)');

            // AUD-TX-002 (OD-54, OD-17, D-04, D-05): the public transaction settles inside the caller's wallet
            // lock through the one settle helper (src/utils/txSettle.ts), never through an unbounded
            // tx.wait(3): bounded by PUBLIC_TX_WAIT_MS per send, decided from chain truth (receipts of every
            // hash at the nonce, the latest nonce, our own repriced copy found by a block scan: the AUD-TX-011
            // classification, without relying on ethers' wait errors), resent on the same nonce at a valid
            // bump while still pending (each replacement hash through the buy's onSigned hook before it is
            // broadcast), and quarantined, with the lock kept, when the ceiling blocks a valid replacement.
            // The settled outcome is reported to the shared reconciliation: mined (status 1) as confirmed
            // under the hash that mined (its depth re-check follows, AUD-TX-012), reverted as reverted, and a
            // nonce consumed by another transaction as unconfirmed, decided by the reconcile.
            const leg = broadcast?.leg ?? 'buy';
            const settled = await settleUnderLock(
                tx,
                wallet,
                { chain: { ...this.chain, blockTimeMs: broadcast?.finality?.blockTimeMs }, httpProvider: provider, log },
                leg,
                {
                    onSigned: broadcast?.onSigned
                        ? (hash, nonce, validity) => broadcast.onSigned!(validity.takeover ? { hash, nonce, takeover: validity.takeover } : { hash, nonce })
                        : undefined,
                    alert: broadcast?.finality?.alert,
                    what: leg === 'buy' ? 'buy' : 'sell',
                    kind: leg === 'buy' ? 'buy' : 'sell',
                    token: broadcast?.token,
                    priorHashes: tk?.priorHashes,
                },
            );
            // D-57: this buy's nonce was taken over by an anti-rug sell (the settle sent the one alert): the
            // buy gives up with NONCE_LOCK_PREEMPTED (cause via nonce-takeover); nothing of it executed.
            if (settled.kind === 'preempted-by-antirug') {
                throw new NonceLockError(
                    'NONCE_LOCK_PREEMPTED',
                    `The ${leg} at nonce ${settled.nonce} was taken over by ${settled.takenBy} (${settled.takeoverHash}); nothing of it executed`,
                    {
                        chain: this.chain.name,
                        wallet: wallet.address.toLowerCase(),
                        heldBy: settled.takenBy,
                        requestedBy: leg === 'buy' ? 'buy.snipe' : 'sell',
                    },
                    { via: 'nonce-takeover', nonce: settled.nonce, cancelledHashes: settled.cancelledHashes, takeoverHash: settled.takeoverHash },
                );
            }
            if (settled.kind === 'lost-race') {
                // D-57: the stuck transaction mined before this takeover; the exit must still sell, on the next nonce.
                tk?.settle({ status: 'lost-race' });
                log.warn(
                    { op: 'tx.takeover.lost-race', nonce: settled.nonce, hash: tx.hash, minedPriorHash: settled.hash },
                    'Takeover lost the race: the settling transaction mined first; re-signing on the next nonce at the normal bid',
                );
                // Plan 24-12 Task 12 (D-57, AC-40): an upgraded exit's own stuck transaction mined first: stop.
                if (tk?.stopOnLostRace) throw new TakeoverLostRaceError(settled.nonce, settled.hash);
                // AUD-TX-038 (CR-16): read past ethers' request cache, which can still hold the consumed nonce.
                const next = await freshNonce(provider, wallet.address);
                return signAndSettle({ ...a, nonce: next, previousBid: undefined }, null);
            }
            if (settled.kind === 'antirug-takeover-due') {
                throw new Error(`passthrough: settle returned antirug-takeover-due at nonce ${settled.nonce} without an upgrade signal (programming error)`);
            }
            if (tk !== null && (settled.kind === 'mined' || settled.kind === 'reverted')) tk.settle({ status: 'taken', hash: settled.hash });
            if (settled.kind === 'mined') {
                if (settled.replaced) {
                    log.info(
                        {
                            op: 'passthrough.wait.repriced-landed',
                            attempt: a.attempt,
                            txHash: tx.hash,
                            replacementHash: settled.hash,
                            block: settled.receipt.blockNumber,
                        },
                        'Our transaction was repriced (same swap, higher fee) and the replacement mined — reporting it landed under the replacement hash',
                    );
                }
                log.info({ block: settled.receipt.blockNumber, txHash: settled.hash }, 'TX confirmed');
                return { signedTxHash: settled.hash, submittedNonce: a.nonce, nativeConfirmed: true, bid: signedBid };
            }
            if (settled.kind === 'reverted') {
                log.warn(
                    { op: 'passthrough.wait.reverted', attempt: a.attempt, txHash: tx.hash, minedTxHash: settled.hash },
                    'Our transaction mined with status 0 — reporting it reverted',
                );
                return { signedTxHash: settled.hash, submittedNonce: a.nonce, nativeConfirmed: false, revertedHash: settled.hash, bid: signedBid };
            }
            log.warn(
                { op: 'passthrough.nonce-consumed', attempt: a.attempt, txHash: tx.hash, consumedBy: settled.hash },
                'The nonce was consumed by another transaction — deferring to chain-state reconciliation',
            );
            return { signedTxHash: tx.hash, submittedNonce: a.nonce, nativeConfirmed: false, bid: signedBid };
        };

        /** D-57: the takeover bid over the settling transaction (replacementBid in takeover mode), or not sent. */
        const takeoverBid = (tk: TakeoverInput, market: FeeBid, feeMarket: 'eip1559' | 'legacy'): FeeBid => {
            const r = replacementBid(tk.previousBid, market, tk.ceilings, feeMarket, { takeover: true });
            if (r.kind === 'bid') return r.bid;
            const msg = `Anti-rug takeover NOT SENT at nonce ${tk.nonce}: the replacement bump needs ${r.field} at least ${r.neededWei} wei, above the anti-rug cap ${r.capWei} wei; nothing was signed`;
            log.error({ op: 'tx.takeover.below-bump', nonce: tk.nonce, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString() }, msg);
            throw new Error(msg);
        };

        return submitWithReconciliation(
            submit,
            wallet,
            provider,
            cfg,
            { walletBalanceWei, baseFeeWei, snipeValueWei, buyGasLimit, chainPriorityWei, l1ExitFeeWei },
            { info: log.info.bind(log), warn: log.warn.bind(log), error: log.error.bind(log) },
            // AUD-TX-046 (IN-22): the helper's outcome alerts reach the operator through the send's own channel.
            strategyHelperAlert(broadcast, log),
            // CR-02 (21.2-12): surface the ACTUALLY-BROADCAST hash + nonce to the caller.
            broadcast,
        );
    }
}
