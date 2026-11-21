// src/utils/mevStrategies/bloxroute.ts
// bloXroute MEV strategy for BSC -- submits private transactions via
// bsc_private_tx JSON-RPC method to avoid frontrunning on BSC mempool.
//
// Phase 21.1 / STOP-THE-LINE-02 (D-SHARED-HELPER): now a THIN WRAPPER around the
// shared `submitWithReconciliation` helper. The old fetch-once-then-increment
// nonce loop is GONE, and — critically — the relay's ACK is no longer treated as
// inclusion proof. Previously the strategy returned the relay-supplied hash
// WITHOUT confirming the tx landed; an axios timeout AFTER the relay accepted the
// tx threw → the retry loop resubmitted at an incremented nonce → a possible
// SECOND real buy (double-spend / untracked funds on BSC). The wrapper now ALWAYS
// returns nativeConfirmed:false so every submit is reconciled against chain state
// (receipt + on-chain nonce), closing the relay-accept-then-timeout double-spend
// gap. The reconciler probes the DETERMINISTIC locally-signed tx hash. The
// `MevStrategy.sendTransaction` signature is UNCHANGED.
import { JsonRpcProvider, Wallet, TransactionRequest, keccak256 } from 'ethers';
import axios from 'axios';
import type { MevStrategy, BroadcastHandle, StrategyChainConfig, TakeoverInput } from './types';
import { applyGasMultiplier } from './types';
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
  type SubmitResult,
  freshNonce,
} from './reconciliation';
import { logger } from '../logger';
import { rpcTimeoutMs } from '../boundedRequest';
import { withTimeout } from '../withTimeout';

const log = logger.child({ module: 'mev-bloxroute' });

export class BloxrouteMevStrategy implements MevStrategy {
  readonly name = 'bloxroute-bsc';
  private endpoint: string;
  private authHeader: string;
  private chain: StrategyChainConfig;

  constructor(mevConfig: Record<string, string>, chain: StrategyChainConfig) {
    this.chain = chain;
    this.endpoint = mevConfig.endpoint || 'https://api.blxrbdn.com';
    // Auth header from mevConfig (populated by chainRegistry from env) or direct env fallback
    this.authHeader = mevConfig.authHeader || process.env.BLOXROUTE_AUTH_HEADER!;
  }

  async healthCheck(): Promise<boolean> {
    try {
      if (!this.authHeader) {
        log.error('bloXroute health check failed: no auth header');
        return false;
      }
      // Ping bloXroute with a benign JSON-RPC call
      const { data } = await axios.post(this.endpoint, {
        jsonrpc: '2.0', id: 1,
        method: 'ping',
        params: {}
      }, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': this.authHeader
        },
        timeout: 5000
      });
      // Auth failures indicate the service is reachable but credentials are bad
      if (data.error && (data.error.code === 401 || data.error.code === 403)) {
        log.error({ error: data.error }, 'bloXroute auth failure');
        return false;
      }
      log.info('bloXroute health check passed');
      return true;
    } catch (err) {
      log.error({ err }, 'bloXroute health check failed');
      return false;
    }
  }

  async sendTransaction(
    txRequest: TransactionRequest,
    wallet: Wallet,
    provider: JsonRpcProvider,
    maxRetries = 3,
    gasMultiplier?: number,
    broadcast?: BroadcastHandle
  ): Promise<string> {
    // AUD-TX-049 (IN-25): every attempt is signed for the provider's own chain (the bot's providers carry
    // their registry chain as a static network, so this reads no RPC), never a hardcoded BSC mainnet id.
    const chainId = (await provider.getNetwork()).chainId;
    // AUD-TX-007 (OD-55, D-17; review L288@0b6e6a0): the chain's CONFIGURED fee market. BSC is
    // 'legacy': priced from a bounded eth_gasPrice read, never asking for or requiring a block base
    // fee; a failed read refuses this send before anything is signed (fail closed).
    const market = await latestFeeMarket({ chain: this.chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });
    // AUD-TX-019 (OD-55, D-17): a base fee (legacy: gas price) above this leg's total gas-price ceiling
    // refuses the send before anything is priced (logged and alerted); every fee field below is clamped
    // to the ceiling, so no attempt bids above it.
    const gasCeilingWei = await enforceGasPriceCeiling({ chain: this.chain }, market, broadcast?.leg ?? 'buy', { alert: broadcast?.finality?.alert, logSink: log });
    // AUD-TX-021 (OD-55, D-17): the eventual sell's L1 data fee (Base: the GasPriceOracle; 0 on other
    // chains, read nothing); a failed read refuses this send as unaffordable (fail closed).
    const l1ExitFeeWei = await exitL1FeeWei({ chain: this.chain, httpProvider: provider }, { alert: broadcast?.finality?.alert, logSink: log });

    // Buy gas limit; the sell leg reserves the same chain gas budget so the exit
    // can always submit (D-FEE-ESCALATION affordability bound).
    // AUD-TX-027 (OD-72, D-18): one gas basis, the chain maxGasLimit. The sell leg is reserved at
    // the chain's maxGasLimit, the basis the entry gate (preflight.ts checkEntryExitAffordability)
    // prices the exit at, never at this transaction's own estimate; a transaction with no gas limit
    // is sent at maxGasLimit. (A buy's estimate above maxGasLimit is skipped before this strategy runs,
    // src/bot.ts capBuyGasLimit.)
    const buyGasLimit = (txRequest.gasLimit as bigint | undefined) ?? this.chain.gas.maxGasLimit;
    const sellGasLimit = this.chain.gas.maxGasLimit;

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
    const scaledChainGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;
    const legacyFloor = scaledChainGasPrice - baseFeeWei;
    const chainPriorityWei = legacyFloor > 0n ? legacyFloor : 0n;

    // AUD-TX-010 (OD-55, D-17): priced by this send's leg (unset means a buy): the leg's tip ceiling,
    // and the eventual sell reserved only on a buy.
    // AUD-TX-016 (OD-55, D-17): and by this chain's own tip floor and step.
    const cfg = buildReconcileConfig(process.env, sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain);

    // AUD-TX-018: the key of the leg's total ceiling, named if it blocks a same-nonce replacement.
    const gasCeilingKnob = gasPriceCeiling(this.chain, broadcast?.leg ?? 'buy').knob;

    // Plan 24-12 Task 12 (D-57, D-58; OD-17, OD-54; the bloXroute taker, plan check round 3): an exit
    // acquisition handed a takeover grant (BroadcastHandle.takeover) relays its transaction signed on the
    // lent nonce, the settling PUBLIC transaction's, with its one gas price at least the replacement bump
    // over that transaction's (replacementBid in takeover mode, under the anti-rug ceiling), its hash
    // recorded through the grant before the relay call. bloXroute's relay acceptance is not inclusion,
    // so the attempt then decides the grant from chain truth, bounded by the confirm window: its own
    // receipt settles it 'taken'; a receipt for one of the lender's hashes settles it 'lost-race' and the
    // exit re-signs on the next nonce inside the same acquisition at its normal bid; neither within the
    // window leaves it unsettled (a later attempt at that nonce keeps the pinned nonce and the bid floor).
    // AUD-TX-050: an attempt left unsettled carries the lender's hashes to the helper (lenderHashes), whose
    // reconcile reads a lender mined after this window as a lost race too.
    let takeoverOpen: TakeoverInput | null = broadcast?.takeover ?? null;
    const takeoverGasPrice = (tk: TakeoverInput, market: bigint): bigint => {
      const r = replacementBid(tk.previousBid, { gasPrice: market }, tk.ceilings, 'legacy', { takeover: true });
      if (r.kind === 'bid') return (r.bid as { gasPrice: bigint }).gasPrice;
      const msg = `Anti-rug takeover NOT SENT at nonce ${tk.nonce}: the replacement bump needs ${r.field} at least ${r.neededWei} wei, above the anti-rug cap ${r.capWei} wei; nothing was signed`;
      log.error({ op: 'tx.takeover.below-bump', nonce: tk.nonce, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString() }, msg);
      throw new Error(msg);
    };
    /** D-57: the takeover attempt's outcome from chain truth within the confirm window. */
    const decideTakeover = async (tk: TakeoverInput, hash: string): Promise<{ kind: 'taken' } | { kind: 'lost-race'; hash: string } | { kind: 'open' }> => {
      const end = Date.now() + cfg.confirmWindowMs;
      for (;;) {
        try {
          if (await provider.getTransactionReceipt(hash)) return { kind: 'taken' };
          for (const h of tk.priorHashes) if (await provider.getTransactionReceipt(h)) return { kind: 'lost-race', hash: h };
        } catch (err) {
          log.warn({ op: 'tx.takeover.read-failed', nonce: tk.nonce, hash, err }, 'Takeover: a receipt read failed; checking again at the next poll');
        }
        if (Date.now() >= end) return { kind: 'open' };
        await new Promise<void>((r) => {
          const t = setTimeout(r, cfg.pollMs);
          if (typeof t.unref === 'function') t.unref();
        });
      }
    };
    const submit = async (a: AttemptContext): Promise<SubmitResult> => {
      let tk = takeoverOpen;
      if (tk !== null && a.nonce !== tk.nonce) {
        // The lent nonce was consumed before this attempt signed (the settling transaction mined).
        if (a.nonce > tk.nonce) {
          tk.settle({ status: 'lost-race' });
          log.warn({ op: 'tx.takeover.lost-race', nonce: tk.nonce, latest: a.nonce, prior: tk.priorHashes.map((hash) => ({ hash })) }, 'The nonce this exit was lent was consumed before it signed: selling on the next nonce at its normal bid');
        }
        takeoverOpen = null;
        tk = null;
      }
      const result = await signAndRelay(a, tk);
      if (tk === null) return result;
      const decided = await decideTakeover(tk, result.signedTxHash);
      if (decided.kind === 'taken') {
        tk.settle({ status: 'taken', hash: result.signedTxHash });
        takeoverOpen = null;
        return result;
      }
      if (decided.kind === 'lost-race') {
        tk.settle({ status: 'lost-race' });
        takeoverOpen = null;
        log.warn({ op: 'tx.takeover.lost-race', nonce: tk.nonce, hash: result.signedTxHash, minedPriorHash: decided.hash }, 'Takeover lost the race: the settling transaction mined first; re-signing on the next nonce at the normal bid');
        // AUD-TX-038 (CR-16): read past ethers' request cache, which can still hold the consumed nonce.
        const next = await freshNonce(provider, wallet.address);
        return signAndRelay({ ...a, nonce: next, previousBid: undefined }, null);
      }
      log.info({ op: 'tx.takeover.not-landed', nonce: tk.nonce, hash: result.signedTxHash }, 'Takeover transaction not in a block within the confirm window; the settling transaction still holds the lent nonce and the grant stays unsettled');
      // AUD-TX-050 (CR-14, D-57): the relay transaction and the lender's public transaction can both still
      // land, so the race goes on from chain truth through the helper's reconcile window: it is handed the
      // lender's hashes, and a lender that mines there is a lost race re-signed on the next nonce (the
      // attempt below with a.nonce past tk.nonce settles the grant), never landed-not-ours.
      return { ...result, lenderHashes: tk.priorHashes };
    };
    const signAndRelay = async (a: AttemptContext, tk: TakeoverInput | null): Promise<SubmitResult> => {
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
      const { gasPrice } = tk !== null
        ? { gasPrice: takeoverGasPrice(tk, capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, tk.ceilings.totalWei).gasPrice) }
        : (attemptBid(
          a,
          capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, gasCeilingWei),
          { wei: gasCeilingWei, knob: gasCeilingKnob },
          'legacy'
        ) as { gasPrice: bigint });

      // AUD-BUY-018 (OD-32, D-16): a later attempt of a buy signs a fresh build (its own deadline).
      const attemptTx = await attemptRequest(a, txRequest, broadcast);
      const populatedTx: TransactionRequest = {
        ...attemptTx,
        gasLimit: txRequest.gasLimit || this.chain.gas.maxGasLimit,
        gasPrice,
        nonce: a.nonce, // helper-supplied re-fetched 'latest' (D-NONCE-SAFE-RETRY)
        chainId,
      };

      // Sign locally to obtain BOTH the raw signed tx (for the relay) and the
      // DETERMINISTIC tx hash the reconciler probes via getTransactionReceipt. The
      // relay's returned hash is NOT trusted for inclusion — we compute our own.
      const signedTx = await wallet.signTransaction(populatedTx);
      const signedTxHash = keccak256(signedTx);
      // D-12 (plan 24-10, AUD-DB-004): the signed hash is reported to the caller before the relay call
      // below, so a write-ahead record holds it before any send. A throw from the hook relays nothing.
      if (broadcast?.onSigned) broadcast.onSigned({ hash: signedTxHash, nonce: a.nonce });
      if (tk !== null) {
        // D-57: the takeover transaction's hash reaches the lender's write-ahead record before the relay
        // call; a throw relays nothing and leaves the grant unsettled.
        tk.recordSigned(signedTxHash, a.nonce, { token: tk.token });
        log.warn({ op: 'tx.takeover.signed', route: 'bloxroute', nonce: a.nonce, hash: signedTxHash, cancelled: tk.priorHashes.map((hash) => ({ hash })), gasPrice: gasPrice.toString() }, 'Anti-rug takeover: signed on the settling nonce at the replacement bump, before the relay call');
      }

      // D-SIMULATE-BEFORE-SUBMIT: simulate the exact populated tx before relaying
      // so a reverting tx is never escalated-and-resubmitted. For an opaque
      // (already-encoded) TransactionRequest the v6 read-only equivalent of a
      // Contract `.staticCall` (mirror of bot.ts:659-667) is `provider.call(tx)` —
      // it executes the same calldata against current state and THROWS on revert.
      try {
        await provider.call({ ...populatedTx, from: wallet.address });
      } catch (simErr) {
        log.error(
          { op: 'bloxroute.simulate.revert', attempt: a.attempt, err: simErr },
          'Pre-submit simulation (provider.call) reverted — not relaying a reverting tx'
        );
        throw simErr;
      }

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
        const { data } = await withTimeout(
          () => axios.post(this.endpoint, {
            jsonrpc: '2.0', id: 1,
            method: 'bsc_private_tx',
            params: { transaction: signedTx }
          }, {
            headers: {
              'Content-Type': 'application/json',
              'Authorization': this.authHeader
            },
            timeout: relayTimeoutMs
          }),
          relayTimeoutMs,
          'bloxroute bsc_private_tx',
        );

        if (data.error) {
          // A relay-level rejection (e.g. bad auth) is NOT a "tx may have landed"
          // signal — the relay refused it outright. Surface it so the caller fails
          // loudly rather than spuriously reconciling a tx that was never sent.
          throw new Error(`bloXroute error: ${data.error.message}`);
        }

        log.info(
          { op: 'bloxroute.relay.accepted', relayHash: data.result, signedTxHash, attempt: a.attempt + 1 },
          'BSC private tx accepted by bloXroute relay (NOT yet confirmed included)'
        );
      } catch (relayErr) {
        // Distinguish an explicit relay REJECTION (we threw it above) from a
        // transport-level failure (timeout / network). A rejection propagates; a
        // transport failure defers to reconciliation (the tx may have landed).
        if (relayErr instanceof Error && relayErr.message.startsWith('bloXroute error:')) {
          throw relayErr;
        }
        log.warn(
          { op: 'bloxroute.relay.timeout', signedTxHash, attempt: a.attempt, err: relayErr },
          'bloXroute relay call failed (timeout/network) — deferring to chain-state reconciliation (NOT a failure, NOT a resubmit)'
        );
      }

      // nativeConfirmed:false ALWAYS — relay-accept is not inclusion proof, so the
      // helper ALWAYS reconciles against chain state (the gap this closes).
      return { signedTxHash, submittedNonce: a.nonce, nativeConfirmed: false, bid: { gasPrice } };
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
