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
import { JsonRpcProvider, Wallet, TransactionRequest, Transaction, keccak256 } from 'ethers';
import type { MevStrategy, BroadcastHandle, StrategyChainConfig } from './types';
import { applyGasMultiplier } from './types';
import {
  submitWithReconciliation,
  buildReconcileConfig,
  classifyWaitError,
  latestFeeMarket,
  feeMarketBaseWei,
  enforceGasPriceCeiling,
  capFeeToCeiling,
  exitL1FeeWei,
  gasPriceCeiling,
  attemptBid,
  attemptRequest,
  type AttemptContext,
  type FeeBid,
  type SubmitResult,
} from './reconciliation';
import { logger } from '../logger';

const log = logger.child({ module: 'mev-passthrough' });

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
    broadcast?: BroadcastHandle
  ): Promise<string> {
    const chainId = (await provider.getNetwork()).chainId;
    // AUD-TX-007 (OD-55, D-17; review L288@0b6e6a0): the chain's CONFIGURED fee market, read first;
    // a failed read refuses this send before anything is priced or signed (fail closed).
    const market = await latestFeeMarket({ chain: this.chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });
    // AUD-TX-019 (OD-55, D-17): a base fee (legacy: gas price) above this leg's total gas-price ceiling
    // refuses the send before anything is priced (logged and alerted); every fee field below is clamped
    // to the ceiling, so no attempt bids above it.
    const gasCeilingWei = await enforceGasPriceCeiling({ chain: this.chain }, market, broadcast?.leg ?? 'buy', { alert: broadcast?.finality?.alert, logSink: log });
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
    const submit = async (a: AttemptContext): Promise<SubmitResult> => {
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
        const capped = capFeeToCeiling({ maxFeePerGas: maxFeeBaseWei + a.priorityFeeWei, maxPriorityFeePerGas: a.priorityFeeWei }, gasCeilingWei);
        // AUD-TX-018 (OD-55, D-17): a retry at the nonce the last attempt signed at bids at least 12.5%
        // above that bid on both fields (replacementBid), capped by the leg's ceilings, or signs nothing.
        const b = attemptBid(a, capped, { wei: gasCeilingWei, knob: gasCeilingKnob }, 'eip1559') as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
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
        const capped = capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, gasCeilingWei);
        // AUD-TX-018: on a legacy market the one gas price rises at least 12.5% at a same-nonce retry.
        const b = attemptBid(a, capped, { wei: gasCeilingWei, knob: gasCeilingKnob }, 'legacy') as { gasPrice: bigint };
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
          'Pre-submit simulation (provider.call) reverted — not submitting a reverting tx'
        );
        throw simErr;
      }

      // D-12 (plan 24-10, AUD-DB-004): a caller with a write-ahead record (BroadcastHandle.onSigned,
      // the buy handlers) gets the signed hash BEFORE the transaction can reach any node: sign, report
      // the hash, then broadcast. These are the steps the wallet's own sendTransaction runs (populate,
      // drop `from`, sign, broadcast through the wallet's provider), so the signed bytes and the RPC
      // calls are the same; a throw from the hook broadcasts nothing. Every other caller keeps the
      // wallet's sendTransaction as it is.
      let tx: Awaited<ReturnType<Wallet['sendTransaction']>>;
      if (broadcast?.onSigned) {
        const sendProvider = wallet.provider;
        if (!sendProvider) throw new Error('passthrough: the wallet has no provider to broadcast through');
        const pop = await wallet.populateTransaction(populatedTx);
        delete pop.from;
        const signedRaw = await wallet.signTransaction(Transaction.from(pop));
        broadcast.onSigned({ hash: keccak256(signedRaw), nonce: a.nonce });
        // Plan 24-10 Task 4 (AUD-BUY-002, D-12): from here the transaction may reach the node.
        broadcast.sendStarted = true;
        tx = await sendProvider.broadcastTransaction(signedRaw);
      } else {
        tx = await wallet.sendTransaction(populatedTx);
      }
      log.info({ txHash: tx.hash, attempt: a.attempt + 1 }, 'TX sent (passthrough)');

      // Native confirm: tx.wait(3) may TIME OUT / reject under RPC lag even though
      // the tx landed (the Base/Arb LADYS class). A thrown wait or a null/!=1
      // receipt yields nativeConfirmed:false so the helper reconciles against chain
      // state (receipt + nonce) rather than declaring failure. The deterministic
      // tx.hash is what the reconciler probes.
      let nativeConfirmed = false;
      try {
        const receipt = await tx.wait(3);
        if (receipt && receipt.status === 1) {
          log.info({ block: receipt.blockNumber, txHash: tx.hash }, 'TX confirmed');
          nativeConfirmed = true;
        }
      } catch (waitErr) {
        // AUD-TX-011 (OD-54, D-04): the wait error is classified, so a replacement receipt is used.
        // Our own repriced replacement (same to, data, value) that mined with status 1 is our swap,
        // landed under the replacement's hash; a CALL_EXCEPTION (or our repriced replacement with
        // status 0) is a revert; anything else is decided from receipt and nonce.
        const c = classifyWaitError(waitErr);
        if (c.kind === 'landed') {
          log.info(
            { op: 'passthrough.wait.repriced-landed', attempt: a.attempt, txHash: tx.hash, replacementHash: c.hash, block: c.receipt.blockNumber },
            'Our transaction was repriced (same swap, higher fee) and the replacement mined — reporting it landed under the replacement hash'
          );
          return { signedTxHash: c.hash, submittedNonce: a.nonce, nativeConfirmed: true, bid: signedBid };
        }
        if (c.kind === 'reverted') {
          log.warn(
            { op: 'passthrough.wait.reverted', attempt: a.attempt, txHash: tx.hash, minedTxHash: c.hash, err: waitErr },
            'tx.wait read a status-0 receipt for our transaction — reporting it reverted'
          );
          return { signedTxHash: tx.hash, submittedNonce: a.nonce, nativeConfirmed: false, revertedHash: c.hash ?? tx.hash, bid: signedBid };
        }
        log.warn(
          { op: 'passthrough.wait.timeout', attempt: a.attempt, txHash: tx.hash, err: waitErr },
          'tx.wait timed out / rejected — deferring to chain-state reconciliation (not a failure)'
        );
      }

      return { signedTxHash: tx.hash, submittedNonce: a.nonce, nativeConfirmed, bid: signedBid };
    };

    return submitWithReconciliation(
      submit,
      wallet,
      provider,
      cfg,
      { walletBalanceWei, baseFeeWei, snipeValueWei, buyGasLimit, chainPriorityWei, l1ExitFeeWei },
      { info: log.info.bind(log), warn: log.warn.bind(log), error: log.error.bind(log) },
      undefined,
      // CR-02 (21.2-12): surface the ACTUALLY-BROADCAST hash + nonce to the caller.
      broadcast
    );
  }
}
