import { type JsonRpcProvider, type Wallet, type TransactionRequest, type TransactionReceipt, keccak256 } from 'ethers';
import axios from 'axios';
import { type BroadcastHandle, type FeeLeg, type StrategyChainConfig, type TakeoverInput, applyGasMultiplier } from './types.ts';
import {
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
    startInclusionRecheck,
    type AttemptContext,
    type ReconcileConfig,
} from './reconciliation.ts';
import { rpcTimeoutMs } from '../../infra/boundedRequest.ts';
import { withTimeout } from '../../infra/withTimeout.ts';
import { delay } from '../../infra/timers.ts';
import { log, cancelOnSigned } from './bloxrouteCancel.ts';
import { settleUnderLock, type SentTransaction, type SettleOutcome } from '../txSettle.ts';
import { NonceLockError, currentNonceLockScope, type NonceLockHeld } from '../../infra/concurrency/nonceAuthority.ts';
import { settingsEnv } from '../../config/envNumber.ts';

interface BloxrouteRun {
    readonly txRequest: TransactionRequest;
    readonly provider: JsonRpcProvider;
    readonly broadcast: BroadcastHandle | undefined;
    readonly chain: StrategyChainConfig;
    readonly endpoint: string;
    readonly authHeader: string;
    readonly chainId: bigint;
    readonly gasCeilingWei: bigint;
    readonly gasCeilingKnob: string;
    readonly baseFeeWei: bigint;
    readonly cfg: ReconcileConfig;
    readonly feeInputs: {
        walletBalanceWei: bigint;
        baseFeeWei: bigint;
        snipeValueWei: bigint;
        buyGasLimit: bigint;
        chainPriorityWei: bigint;
        l1ExitFeeWei: bigint;
    };
    readonly relayed: Array<{ hash: string; nonce: number; gasPrice: bigint; takeover: boolean }>;
}

interface OpenNonceCancel {
    readonly chain: StrategyChainConfig;
    readonly wallet: Wallet;
    readonly provider: JsonRpcProvider;
    readonly broadcast: BroadcastHandle | undefined;
    readonly leg: FeeLeg;
    readonly nonce: number;
    readonly last: { hash: string; nonce: number; gasPrice: bigint; takeover: boolean };
    readonly atNonce: ReadonlyArray<{ hash: string; nonce: number; gasPrice: bigint; takeover: boolean }>;
}

export async function openBloxrouteRun(
    strategy: { chain: StrategyChainConfig; endpoint: string; authHeader: string },
    txRequest: TransactionRequest,
    wallet: Wallet,
    provider: JsonRpcProvider,
    maxRetries: number,
    gasMultiplier: number | undefined,
    broadcast: BroadcastHandle | undefined,
): Promise<BloxrouteRun> {
    const { chain } = strategy;
    // AUD-TX-049 (IN-25): every attempt is signed for the provider's own chain (the bot's providers carry
    // their registry chain as a static network, so this reads no RPC), never a hardcoded BSC mainnet id.
    const chainId = (await provider.getNetwork()).chainId;
    // AUD-TX-007 (OD-55, D-17; review L288@0b6e6a0): the chain's CONFIGURED fee market. BSC is
    // 'legacy': priced from a bounded eth_gasPrice read, never asking for or requiring a block base
    // fee; a failed read refuses this send before anything is signed (fail closed).
    const market = await latestFeeMarket({ chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });
    // AUD-TX-019 (OD-55, D-17): a base fee (legacy: gas price) above this leg's total gas-price ceiling
    // refuses the send before anything is priced (logged and alerted); every fee field below is clamped
    // to the ceiling, so no attempt bids above it.
    const gasCeilingWei = await enforceGasPriceCeiling({ chain }, market, broadcast?.leg ?? 'buy', {
        alert: broadcast?.finality?.alert,
        logSink: log,
    });
    // AUD-TX-021 (OD-55, D-17): the eventual sell's L1 data fee (Base: the GasPriceOracle; 0 on other
    // chains, read nothing); a failed read refuses this send as unaffordable (fail closed).
    const l1ExitFeeWei = await exitL1FeeWei({ chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });

    // Buy gas limit; the sell leg reserves the same chain gas budget so the exit
    // can always submit (D-FEE-ESCALATION affordability bound).
    // AUD-TX-027 (OD-72, D-18): one gas basis, the chain maxGasLimit. The sell leg is reserved at
    // the chain's maxGasLimit, the basis the entry gate (preflight.ts checkEntryExitAffordability)
    // prices the exit at, never at this transaction's own estimate; a transaction with no gas limit
    // is sent at maxGasLimit. (A buy's estimate above maxGasLimit is skipped before this strategy runs,
    // src/bot.ts capBuyGasLimit.)
    const buyGasLimit = (txRequest.gasLimit as bigint | undefined) ?? chain.gas.maxGasLimit;
    const sellGasLimit = chain.gas.maxGasLimit;

    // Affordability inputs constant across attempts (D-FEE-ESCALATION). BSC is
    // legacy-only, so the per-gas "base" cost is gasPrice; the helper's escalation
    // step is added on top as the priority bump.
    const walletBalanceWei = await provider.getBalance(wallet.address);
    const snipeValueWei = (txRequest.value as bigint | undefined) ?? 0n;
    const baseFeeWei = feeMarketBaseWei(market);
    // CR-01: BSC has no EIP-1559 priority field; the competitive floor is the
    // Phase 19 gasMultiplier-scaled gasPrice ABOVE base (scaledGasPrice - baseFee,
    // clamped >= 0). Fold it into the desired fee BEFORE the helper's
    // affordability/ceiling clamp so the submit closure sets gasPrice = baseFee +
    // a.priorityFeeWei DIRECTLY — NO second max() against the unclamped scaled
    // gasPrice (that was the CR-01 bypass for the legacy path: it let the buy
    // exceed the ceiling and consume the reserved sell gas).
    const scaledChainGasPrice = applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n;
    const legacyFloor = scaledChainGasPrice - baseFeeWei;
    const chainPriorityWei = legacyFloor > 0n ? legacyFloor : 0n;

    // AUD-TX-010 (OD-55, D-17): priced by this send's leg (unset means a buy): the leg's tip ceiling,
    // and the eventual sell reserved only on a buy.
    // AUD-TX-016 (OD-55, D-17): and by this chain's own tip floor and step.
    const cfg = buildReconcileConfig(settingsEnv(), sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', chain);

    // AUD-TX-018: the key of the leg's total ceiling, named if it blocks a same-nonce replacement.
    const gasCeilingKnob = gasPriceCeiling(chain, broadcast?.leg ?? 'buy').knob;
    /**
     * AUD-TX-039 (WR-24, D-04, D-426): every attempt that may have reached the relay, in order: its signed
     * hash, nonce and gas price, and whether it was a takeover attempt (signed on a lent nonce).
     */
    const relayed: Array<{ hash: string; nonce: number; gasPrice: bigint; takeover: boolean }> = [];
    return {
        txRequest,
        provider,
        broadcast,
        chain,
        endpoint: strategy.endpoint,
        authHeader: strategy.authHeader,
        chainId,
        gasCeilingWei,
        gasCeilingKnob,
        baseFeeWei,
        cfg,
        feeInputs: { walletBalanceWei, baseFeeWei, snipeValueWei, buyGasLimit, chainPriorityWei, l1ExitFeeWei },
        relayed,
    };
}

const takeoverGasPrice = (tk: TakeoverInput, market: bigint): bigint => {
    const r = replacementBid(tk.previousBid, { gasPrice: market }, tk.ceilings, 'legacy', { takeover: true });
    if (r.kind === 'bid') return (r.bid as { gasPrice: bigint }).gasPrice;
    const msg = `Anti-rug takeover NOT SENT at nonce ${tk.nonce}: the replacement bump needs ${r.field} at least ${r.neededWei} wei, above the anti-rug cap ${r.capWei} wei; nothing was signed`;
    log.error({ op: 'tx.takeover.below-bump', nonce: tk.nonce, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString() }, msg);
    throw new Error(msg);
};

/** D-57: the takeover attempt's outcome from chain truth within the confirm window. */
export async function decideTakeoverAttempt(
    run: BloxrouteRun,
    tk: TakeoverInput,
    hash: string,
): Promise<{ kind: 'taken' } | { kind: 'lost-race'; hash: string } | { kind: 'open' }> {
    const end = Date.now() + run.cfg.confirmWindowMs;
    for (;;) {
        try {
            if (await run.provider.getTransactionReceipt(hash)) return { kind: 'taken' };
            for (const h of tk.priorHashes) if (await run.provider.getTransactionReceipt(h)) return { kind: 'lost-race', hash: h };
        } catch (err) {
            log.warn({ op: 'tx.takeover.read-failed', nonce: tk.nonce, hash, err }, 'Takeover: a receipt read failed; checking again at the next poll');
        }
        if (Date.now() >= end) return { kind: 'open' };
        await delay('mev.bloxroute-takeover-poll', run.cfg.pollMs, { unref: true });
    }
}

export function relayGasPrice(run: BloxrouteRun, a: AttemptContext, tk: TakeoverInput | null): bigint {
    // CR-01: clamp-is-final on the legacy gasPrice path. a.priorityFeeWei is the
    // helper's affordability/ceiling-clamped fee, with the multiplier-scaled
    // chain gasPrice ALREADY folded in as the competitive floor BEFORE the clamp
    // (chainPriorityWei = scaledGasPrice - baseFee). The submitted gasPrice is
    // baseFee + the clamped priority DIRECTLY — NO second max() against the
    // unclamped scaled gasPrice (the CR-01 bypass that defeated the ceiling and
    // the reserved sell gas on BSC). If the going rate genuinely cannot be
    // afforded under the sell reserve, the helper rejects cleanly (Pitfall 7).
    // AUD-TX-019 (OD-55, D-17): clamped to the leg's total gas-price ceiling (unchanged below it).
    // AUD-TX-018 (OD-55, D-17): a retry at the nonce the last attempt signed at is a pool replacement
    // (validators apply geth's rule to a second transaction at one nonce): its gas price rises at least
    // 12.5% over the last one (replacementBid), capped by the leg's total ceiling, or nothing is signed.
    // D-57: a takeover bids the replacement bump over the settling transaction, under the anti-rug ceiling.
    const { gasPrice } =
        tk !== null
            ? { gasPrice: takeoverGasPrice(tk, capFeeToCeiling({ gasPrice: run.baseFeeWei + a.priorityFeeWei }, tk.ceilings.totalWei).gasPrice) }
            : (attemptBid(
                  a,
                  capFeeToCeiling({ gasPrice: run.baseFeeWei + a.priorityFeeWei }, run.gasCeilingWei),
                  { wei: run.gasCeilingWei, knob: run.gasCeilingKnob },
                  'legacy',
              ) as { gasPrice: bigint });
    return gasPrice;
}

export async function signForRelay(
    run: BloxrouteRun,
    wallet: Wallet,
    a: AttemptContext,
    tk: TakeoverInput | null,
    gasPrice: bigint,
): Promise<{ signedTx: string; signedTxHash: string }> {
    const { txRequest, broadcast } = run;
    // AUD-BUY-018 (OD-32, D-16): a later attempt of a buy signs a fresh build (its own deadline).
    const attemptTx = await attemptRequest(a, txRequest, broadcast);
    const populatedTx: TransactionRequest = {
        ...attemptTx,
        gasLimit: txRequest.gasLimit || run.chain.gas.maxGasLimit,
        gasPrice,
        nonce: a.nonce, // helper-supplied re-fetched 'latest' (D-NONCE-SAFE-RETRY)
        chainId: run.chainId,
    };

    // Sign locally to obtain BOTH the raw signed tx (for the relay) and the
    // DETERMINISTIC tx hash the reconciler probes via getTransactionReceipt. The
    // relay's returned hash is NOT trusted for inclusion — we compute our own.
    const signedTx = await wallet.signTransaction(populatedTx);
    const signedTxHash = keccak256(signedTx);
    // D-12 (plan 24-10, AUD-DB-004): the signed hash is reported to the caller before the relay call
    // below, so a write-ahead record holds it before any send. A throw from the hook relays nothing.
    if (broadcast?.onSigned) broadcast.onSigned({ hash: signedTxHash, nonce: a.nonce });

    // D-SIMULATE-BEFORE-SUBMIT: simulate the exact populated tx before relaying
    // so a reverting tx is never escalated-and-resubmitted. For an opaque
    // (already-encoded) TransactionRequest the v6 read-only equivalent of a
    // Contract `.staticCall` (mirror of bot.ts:659-667) is `provider.call(tx)` —
    // it executes the same calldata against current state and THROWS on revert.
    try {
        await run.provider.call({ ...populatedTx, from: wallet.address });
    } catch (simErr) {
        log.error(
            { op: 'bloxroute.simulate.revert', attempt: a.attempt, err: simErr },
            'Pre-submit simulation (provider.call) reverted — not relaying a reverting tx',
        );
        throw simErr;
    }
    if (tk !== null) {
        // D-57: the takeover transaction's hash reaches the lender's write-ahead record before the relay
        // call. Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05): only once its simulation passed (as
        // the passthrough taker does), so a takeover that reverts there, and never reaches the relay, leaves no
        // hash with the lender that would keep its replacement ladder closed.
        tk.recordSigned(signedTxHash, a.nonce, { token: tk.token });
        log.warn(
            {
                op: 'tx.takeover.signed',
                route: 'bloxroute',
                nonce: a.nonce,
                hash: signedTxHash,
                cancelled: tk.priorHashes.map((hash) => ({ hash })),
                gasPrice: gasPrice.toString(),
            },
            'Anti-rug takeover: signed on the settling nonce at the replacement bump, before the relay call',
        );
    }
    return { signedTx, signedTxHash };
}

/** A JSON-RPC reply of the bloXroute relay: `result`, or `error`, the JSON-RPC error object (code, message). */
export interface RelayReply {
    result?: unknown;
    error?: { code?: unknown; message?: unknown };
}
export async function relaySignedTx(
    run: BloxrouteRun,
    a: AttemptContext,
    tk: TakeoverInput | null,
    signedTx: string,
    signedTxHash: string,
    gasPrice: bigint,
): Promise<void> {
    const { broadcast } = run;
    // Relay the signed tx. A relay timeout is the load-bearing hazard: it may
    // fire AFTER the relay accepted (and broadcast) the tx, so it is NOT proof
    // the tx failed. The old code threw on it → the retry loop resubmitted at an
    // incremented nonce → a possible SECOND real buy. Instead we DEFER to
    // chain-state reconciliation: we already hold the deterministic signed-tx
    // hash, so a timeout-but-landed tx is reconciled (real hash returned) and a
    // genuinely-dropped tx reconciles as not-landed (the helper escalates and
    // re-signs at the SAME re-fetched nonce — a replacement, never base+attempt).
    // This closes the relay-accept-then-timeout double-spend on BSC.
    try {
        // Bounded by RPC_TIMEOUT_MS like every relay call on the signing path (AUD-TX-008, D-04):
        // axios' own timeout, plus a wall-clock bound, because axios' Node timeout is a socket
        // timeout. A timed-out call lands in the catch below and is reconciled from chain state.
        const relayTimeoutMs = rpcTimeoutMs();
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): from here the transaction may reach the relay.
        if (broadcast) broadcast.sendStarted = true;
        run.relayed.push({ hash: signedTxHash, nonce: a.nonce, gasPrice, takeover: tk !== null });
        const { data } = await withTimeout(
            () =>
                axios.post<RelayReply>(
                    run.endpoint,
                    {
                        jsonrpc: '2.0',
                        id: 1,
                        method: 'bsc_private_tx',
                        params: { transaction: signedTx },
                    },
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: run.authHeader,
                        },
                        timeout: relayTimeoutMs,
                    },
                ),
            relayTimeoutMs,
            'bloxroute bsc_private_tx',
        );

        if (data.error) {
            // A relay-level rejection (e.g. bad auth) is NOT a "tx may have landed"
            // signal — the relay refused it outright. Surface it so the caller fails
            // loudly rather than spuriously reconciling a tx that was never sent.
            throw new Error(`bloXroute error: ${String(data.error.message)}`);
        }

        log.info(
            { op: 'bloxroute.relay.accepted', relayHash: data.result, signedTxHash, attempt: a.attempt + 1 },
            'BSC private tx accepted by bloXroute relay (NOT yet confirmed included)',
        );
    } catch (relayErr) {
        // Distinguish an explicit relay REJECTION (we threw it above) from a
        // transport-level failure (timeout / network). A rejection propagates; a
        // transport failure defers to reconciliation (the tx may have landed).
        if (relayErr instanceof Error && relayErr.message.startsWith('bloXroute error:')) {
            // AUD-TX-039: the relay refused this transaction outright, so it is not left open at its nonce.
            if (run.relayed.length > 0 && run.relayed[run.relayed.length - 1].hash === signedTxHash) run.relayed.pop();
            // Plan 24-31 Task 1 (AUD-TX-053, WR-73; D-05): nor is a takeover's hash left with its lender.
            if (tk !== null) tk.withdrawSigned(signedTxHash);
            throw relayErr;
        }
        log.warn(
            { op: 'bloxroute.relay.timeout', signedTxHash, attempt: a.attempt, err: relayErr },
            'bloXroute relay call failed (timeout/network) — deferring to chain-state reconciliation (NOT a failure, NOT a resubmit)',
        );
    }
}

export async function cancelOpenNonce(open: OpenNonceCancel, held: NonceLockHeld, wallet: Wallet, sent: SentTransaction): Promise<SettleOutcome> {
    const { chain, provider, broadcast, leg, nonce, atNonce } = open;
    const settled = await settleUnderLock(
        sent,
        wallet,
        { chain: { ...chain, blockTimeMs: broadcast?.finality?.blockTimeMs }, httpProvider: provider, log },
        leg,
        {
            alert: broadcast?.finality?.alert,
            what: `private ${leg === 'buy' ? 'buy' : 'sell'} relayed through bloXroute (its nonce cancelled by a 0-value transfer to the wallet)`,
            kind: leg === 'buy' ? 'buy' : 'sell',
            token: broadcast?.token,
            priorHashes: atNonce.slice(0, -1).map((r) => r.hash),
            replaceAtOnce: true,
            onSigned: cancelOnSigned(broadcast, nonce, currentNonceLockScope(chain.name, wallet.address)?.op ?? 'unlocked'),
        },
    );
    return settled;
}

export function cancelOutcome(open: OpenNonceCancel, settled: SettleOutcome): string | undefined {
    const { chain, wallet, provider, broadcast, leg, nonce, last, atNonce } = open;
    const keepHandle = (hash: string): void => {
        if (!broadcast) return;
        broadcast.signedTxHash = hash;
        broadcast.submittedNonce = nonce;
        broadcast.lenderHashes = undefined;
    };
    const clearHandle = (): void => {
        if (!broadcast) return;
        broadcast.signedTxHash = undefined;
        broadcast.submittedNonce = undefined;
        broadcast.lenderHashes = undefined;
    };
    const relayedLanded = (hash: string, receipt: TransactionReceipt): string => {
        keepHandle(hash);
        log.warn(
            { op: 'bloxroute.cancel.relayed-landed', nonce, hash, block: receipt.blockNumber },
            `The relayed transaction ${hash} mined at nonce ${nonce} before the cancel: reporting the ${leg} landed`,
        );
        if (broadcast?.finality) {
            startInclusionRecheck({
                hash,
                submittedNonce: nonce,
                receipt,
                lastTargetBlock: null,
                wallet,
                provider,
                finality: broadcast.finality,
                onFinality: broadcast.onFinality,
                logSink: log,
            });
        }
        return hash;
    };
    switch (settled.kind) {
        case 'mined':
            if (settled.hash.toLowerCase() === last.hash.toLowerCase()) return relayedLanded(settled.hash, settled.receipt);
            clearHandle();
            log.warn(
                { op: 'bloxroute.cancel.mined', nonce, hash: settled.hash, cancelled: atNonce.map((r) => ({ hash: r.hash })) },
                `Nonce ${nonce} cancelled by ${settled.hash}: none of the relayed transactions can land; the ${leg} did not execute`,
            );
            return undefined;
        case 'lost-race':
            // A relayed transaction other than the last one mined at the nonce.
            if (settled.receipt.status === 1) return relayedLanded(settled.hash, settled.receipt);
            keepHandle(settled.hash);
            log.error(
                { op: 'bloxroute.cancel.relayed-reverted', nonce, hash: settled.hash },
                `The relayed transaction ${settled.hash} mined at nonce ${nonce} and REVERTED (status 0)`,
            );
            return undefined;
        case 'reverted':
            if (settled.hash.toLowerCase() === last.hash.toLowerCase()) {
                keepHandle(settled.hash);
                log.error(
                    { op: 'bloxroute.cancel.relayed-reverted', nonce, hash: settled.hash },
                    `The relayed transaction ${settled.hash} mined at nonce ${nonce} and REVERTED (status 0)`,
                );
                return undefined;
            }
            clearHandle();
            log.warn(
                { op: 'bloxroute.cancel.mined', nonce, hash: settled.hash, status: 0 },
                `Nonce ${nonce} consumed by the cancel ${settled.hash} (status 0): none of the relayed transactions can land`,
            );
            return undefined;
        case 'preempted-by-antirug':
            clearHandle();
            throw new NonceLockError(
                'NONCE_LOCK_PREEMPTED',
                `The ${leg} at nonce ${settled.nonce} was taken over by ${settled.takenBy} (${settled.takeoverHash}); nothing of it executed`,
                {
                    chain: chain.name,
                    wallet: wallet.address.toLowerCase(),
                    heldBy: settled.takenBy,
                    requestedBy: leg === 'buy' ? 'buy.snipe' : 'sell',
                },
                { via: 'nonce-takeover', nonce: settled.nonce, cancelledHashes: settled.cancelledHashes, takeoverHash: settled.takeoverHash },
            );
        case 'nonce-consumed':
            keepHandle(last.hash);
            log.error(
                { op: 'bloxroute.cancel.nonce-consumed', nonce, hash: settled.hash },
                `Nonce ${nonce} was consumed by ${settled.hash ?? 'a transaction not found'}, neither a relayed transaction nor the cancel`,
            );
            return undefined;
        case 'antirug-takeover-due':
            throw new Error(
                `bloxroute: the cancel settle returned antirug-takeover-due at nonce ${settled.nonce} without an upgrade signal (programming error)`,
            );
    }
}
