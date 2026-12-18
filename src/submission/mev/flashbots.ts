// src/utils/mevStrategies/flashbots.ts
// Flashbots MEV strategy for Ethereum -- extracts existing bundle submission logic
// into the MevStrategy interface. Uses FlashbotsBundleProvider for relay communication.
//
// Phase 21.1 / STOP-THE-LINE-02 (D-SHARED-HELPER): this strategy is now a THIN
// WRAPPER around the shared `submitWithReconciliation` helper
// (src/utils/mevStrategies/reconciliation.ts). The old fetch-once-then-increment
// nonce retry loop and the `bundle.wait()===0`-only success / `throw "Bundle not
// included"` failure paths are GONE — they reported a buy/sell that actually
// LANDED on-chain as a failure (the live LADYS harm) and the incrementing nonce
// permitted a double-spend. The helper owns nonce-safe retry, receipt+nonce
// inclusion reconciliation, the bounded confirm-window, and capped
// fee-escalation. This wrapper only builds the per-attempt `submit` closure
// (simulate-before-submit + sendBundle) and supplies it. The
// `MevStrategy.sendTransaction` signature is UNCHANGED — the helper is an
// implementation detail behind it.
import { JsonRpcProvider, Wallet, type TransactionRequest } from 'ethers';
import { FlashbotsBundleProvider } from '@flashbots/ethers-provider-bundle';
import { type MevStrategy, type BroadcastHandle, type StrategyChainConfig, type TakeoverInput, applyGasMultiplier } from './types.ts';
import {
    submitWithReconciliation,
    buildReconcileConfig,
    latestFeeMarket,
    feeMarketBaseWei,
    enforceGasPriceCeiling,
    exitL1FeeWei,
    type AttemptContext,
    type SubmitResult,
    freshNonce,
    strategyHelperAlert,
} from './reconciliation.ts';
import { boundedFetchRequest } from '../../infra/boundedRequest.ts';
import { delay } from '../../infra/timers.ts';
import { log, waitPastTargetBlock, bundleTargetBlocks } from './flashbotsBundle.ts';
import { readTextAssumedSet, settingsEnv } from '../../config/envNumber.ts';
import {
    attemptBundleTx,
    signAttemptBundle,
    simulateAttemptBundle,
    sendAttemptBundle,
    acceptSentBundle,
    fanOutAttemptBundle,
    decideAttemptBundle,
    logBundleStats,
} from './flashbots.steps.ts';
export { waitForHead, waitPastTargetBlock, bundleTargetBlocks } from './flashbotsBundle.ts';

export class FlashbotsMevStrategy implements MevStrategy {
    readonly name = 'flashbots';
    private relayUrl: string;
    private network: string;
    private authKey: string;
    private chain: StrategyChainConfig;

    constructor(mevConfig: Record<string, string>, chain: StrategyChainConfig) {
        this.chain = chain;
        this.relayUrl = mevConfig.relayUrl || 'https://relay.flashbots.net';
        this.network = mevConfig.network || 'mainnet';
        // Auth key from mevConfig (populated by chainRegistry from env) or direct env fallback
        this.authKey = mevConfig.authKey || readTextAssumedSet('FLASHBOTS_AUTH_KEY');
    }

    async healthCheck(): Promise<boolean> {
        try {
            // Verify auth key is present and valid format (private key hex)
            if (!this.authKey) {
                log.error('Flashbots health check failed: no auth key');
                return false;
            }
            const authSigner = new Wallet(this.authKey);
            log.info({ relay: this.relayUrl, authAddress: authSigner.address }, 'Flashbots health check passed');
            return true;
        } catch (err) {
            log.error({ err }, 'Flashbots health check failed');
            return false;
        }
    }

    async sendTransaction(
        txRequest: TransactionRequest,
        wallet: Wallet,
        provider: JsonRpcProvider,
        maxRetries = 3,
        gasMultiplier?: number,
        broadcast?: BroadcastHandle,
    ): Promise<string> {
        // FlashbotsBundleProvider setup lives OUTSIDE the retry loop (it is per-send,
        // not per-attempt) — the helper drives the per-attempt loop.
        const authSigner = new Wallet(this.authKey);
        // The relay connection is a FetchRequest bounded by RPC_TIMEOUT_MS (AUD-TX-008, D-04), so the
        // library's simulate / sendBundle / getBundleStatsV2 calls can never wait ethers' 300 s default
        // inside the wallet lock. The library clones it for every request.
        const flashbotsProvider = await FlashbotsBundleProvider.create(provider, authSigner, boundedFetchRequest(this.relayUrl), this.network);
        const chainId = (await provider.getNetwork()).chainId;
        // AUD-TX-007 (OD-55, D-17): the chain's configured fee market, read first; a failed read refuses
        // this send before anything is priced or signed (fail closed), alerting through the chain's alert.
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
        const feeData = await provider.getFeeData();

        // Buy gas limit for this tx; the sell leg reserves the chain gas budget so the exit can always
        // submit (D-FEE-ESCALATION affordability bound).
        // AUD-TX-027 (OD-72, D-18): one gas basis, the chain maxGasLimit. The sell leg is reserved at
        // the chain's maxGasLimit, the basis the entry gate (preflight.ts checkEntryExitAffordability)
        // prices the exit at, never at this transaction's own estimate; a transaction with no gas limit
        // is sent at maxGasLimit. (A buy's estimate above maxGasLimit is skipped before this strategy runs,
        // src/bot.ts capBuyGasLimit.)
        const buyGasLimit = (txRequest.gasLimit as bigint | undefined) ?? this.chain.gas.maxGasLimit;
        const sellGasLimit = this.chain.gas.maxGasLimit;

        // Affordability inputs that are CONSTANT across attempts (D-FEE-ESCALATION).
        const walletBalanceWei = await provider.getBalance(wallet.address);
        const snipeValueWei = (txRequest.value as bigint | undefined) ?? 0n;
        // AUD-TX-007 (OD-55, D-17): the affordability and reserve math prices at the REAL latest base
        // fee (legacy: the gas price), never maxFeePerGas - maxPriorityFeePerGas, which is 2 x base.
        const baseFeeWei = feeMarketBaseWei(market);
        // The submitted maxFeePerGas keeps ethers' 2 x base headroom against a rising base fee as its
        // cap (EIP-1559 charges only the real base fee): 2 x base + the clamped priority fee, the same
        // number the strategy submitted before this fix.
        const maxFeeBaseWei = market.kind === 'eip1559' ? 2n * market.baseFeeWei : baseFeeWei;
        // CR-01: the live market priority rate (Phase 19 gasMultiplier-scaled) is the
        // COMPETITIVE FLOOR for the bid. It is folded into the desired fee BEFORE the
        // helper's affordability/ceiling clamp (the clamp is the final authority), so
        // the submit closure can use a.priorityFeeWei DIRECTLY — no second max() that
        // would re-introduce the unclamped chain rate and defeat the ceiling.
        // On a legacy fee market (no EIP-1559 priority field) the competitive floor is the multiplier-scaled
        // gas price ABOVE the market gas price, clamped to >= 0, exactly as the passthrough and bloXroute
        // legacy branches fold it in (AUD-TX-030, 24-12 Task 8).
        let chainPriorityWei: bigint;
        if (market.kind === 'eip1559') {
            chainPriorityWei = (applyGasMultiplier(feeData.maxPriorityFeePerGas, gasMultiplier) ?? 0n) as bigint;
        } else {
            const scaledGasPrice = (applyGasMultiplier(baseFeeWei, gasMultiplier) ?? 0n) as bigint;
            chainPriorityWei = scaledGasPrice > baseFeeWei ? scaledGasPrice - baseFeeWei : 0n;
        }

        // ReconcileConfig from the 5 MEV env vars (generous defaults from 21.1-02) +
        // the per-chain sell gas limit + the strategy's retry budget.
        // AUD-TX-010 (OD-55, D-17): priced by this send's leg (unset means a buy): the leg's tip ceiling,
        // and the eventual sell reserved only on a buy.
        // AUD-TX-016 (OD-55, D-17): and by this chain's own tip floor and step.
        const cfg = buildReconcileConfig(settingsEnv(), sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain);
        const run = {
            txRequest,
            provider,
            broadcast,
            chain: this.chain,
            relayUrl: this.relayUrl,
            authSigner,
            flashbotsProvider,
            chainId,
            market,
            gasCeilingWei,
            baseFeeWei,
            maxFeeBaseWei,
            cfg,
        };

        // Plan 24-12 Task 11 (D-57, D-58; OD-17, OD-54; AUD-BUY-025's Flashbots taker): an exit acquisition
        // handed a takeover grant (BroadcastHandle.takeover) signs its bundle transaction on the lent nonce,
        // the settling PUBLIC transaction's, with every fee field at least the replacement bump over that
        // transaction's bid (replacementBid in takeover mode, under the anti-rug ceilings), and records its
        // hash through the grant before the bundle reaches the relay. A bundle is not a mempool replacement:
        // one that misses its target blocks leaves the nonce with the settling transaction, so the grant
        // stays unsettled and every later attempt at that nonce keeps the pinned nonce and the bid floor;
        // the grant is settled 'taken' only when this bundle's transaction is in a block, and 'lost-race'
        // when one of the lender's hashes mined first (the exit then re-signs on the next nonce, inside the
        // same acquisition, at its normal bid: a lost race is never read as landed-not-ours).
        let takeoverOpen: TakeoverInput | null = broadcast?.takeover ?? null;

        /** D-57: the lender's hash that mined at the lent nonce (the settling transaction won the race), else null. */
        const priorHashMined = async (tk: TakeoverInput): Promise<string | null> => {
            for (const h of tk.priorHashes) {
                try {
                    if (await provider.getTransactionReceipt(h)) return h;
                } catch (err) {
                    log.warn(
                        { op: 'tx.takeover.prior-read-failed', nonce: tk.nonce, hash: h, err },
                        'Takeover: a receipt read of the settling transaction failed; the grant stays unsettled',
                    );
                }
            }
            return null;
        };

        /**
         * AUD-TX-036 (CR-14, D-57): after a takeover bundle's first target block, poll this bundle's receipt
         * and the lender's until the bundle can no longer land (its waitUntilCannotLand: the head past its
         * last target block, or the confirm window). 'ours': this bundle is in a block; 'prior': one of the
         * lender's hashes mined first (a lost race, never read as landed-not-ours); 'ended': neither, so the
         * nonce is still the settling transaction's. A failed read is logged and read again at the next poll.
         */
        const raceUntilCannotLand = async (
            tk: TakeoverInput,
            result: SubmitResult,
        ): Promise<{ kind: 'ours' } | { kind: 'prior'; hash: string } | { kind: 'ended' }> => {
            let ended = result.waitUntilCannotLand === undefined;
            const cannotLand = result.waitUntilCannotLand
                ? result.waitUntilCannotLand().then(() => {
                      ended = true;
                  })
                : Promise.resolve();
            for (;;) {
                try {
                    if (await provider.getTransactionReceipt(result.signedTxHash)) return { kind: 'ours' };
                } catch (err) {
                    log.warn(
                        { op: 'tx.takeover.read-failed', nonce: tk.nonce, hash: result.signedTxHash, err },
                        'Takeover: a receipt read of the bundle transaction failed; checking again at the next poll',
                    );
                }
                const prior = await priorHashMined(tk);
                if (prior !== null) return { kind: 'prior', hash: prior };
                if (ended) return { kind: 'ended' };
                await Promise.race([cannotLand, delay('mev.flashbots-takeover-poll', cfg.pollMs, { unref: true })]);
            }
        };

        // The per-attempt submit closure: simulate-before-submit, then sendBundle at
        // the helper-supplied nonce + escalated/clamped priority fee. It MUST NOT
        // itself retry — the helper owns the loop.
        const submit = async (a: AttemptContext): Promise<SubmitResult> => {
            let tk = takeoverOpen;
            if (tk !== null && a.nonce !== tk.nonce) {
                // The lent nonce was consumed before this attempt signed (the settling transaction mined).
                if (a.nonce > tk.nonce) {
                    tk.settle({ status: 'lost-race' });
                    log.warn(
                        { op: 'tx.takeover.lost-race', nonce: tk.nonce, latest: a.nonce, prior: tk.priorHashes.map((hash) => ({ hash })) },
                        'The nonce this exit was lent was consumed before it signed: selling on the next nonce at its normal bid',
                    );
                }
                takeoverOpen = null;
                tk = null;
            }
            const result = await signAndSubmit(a, tk);
            if (tk === null) return result;
            if (result.nativeConfirmed) {
                // This bundle's transaction is in a block at the lent nonce: the takeover happened.
                tk.settle({ status: 'taken', hash: result.signedTxHash });
                takeoverOpen = null;
                return result;
            }
            // AUD-TX-036 (CR-14, D-57): the bundle still targets later blocks, and the lender's public
            // transaction is still pending in the public pool, so the race is decided from chain truth for the
            // whole time the bundle can land: our receipt settles the grant 'taken', the lender's 'lost-race'.
            const raced = await raceUntilCannotLand(tk, result);
            if (raced.kind === 'ours') {
                tk.settle({ status: 'taken', hash: result.signedTxHash });
                takeoverOpen = null;
                log.info({ op: 'tx.takeover.landed-late', nonce: tk.nonce, hash: result.signedTxHash }, 'Takeover bundle landed in a later target block');
                return { ...result, nativeConfirmed: true };
            }
            const minedPrior = raced.kind === 'prior' ? raced.hash : null;
            if (minedPrior !== null) {
                tk.settle({ status: 'lost-race' });
                takeoverOpen = null;
                log.warn(
                    { op: 'tx.takeover.lost-race', nonce: tk.nonce, hash: result.signedTxHash, minedPriorHash: minedPrior },
                    'Takeover lost the race: the settling transaction mined first; re-signing on the next nonce at the normal bid',
                );
                // AUD-TX-038 (CR-16): read past ethers' request cache, which can still hold the consumed nonce.
                const next = await freshNonce(provider, wallet.address);
                return signAndSubmit({ ...a, nonce: next, previousBid: undefined }, null);
            }
            // Not landed and the nonce still the settling transaction's: the grant stays unsettled.
            log.info(
                { op: 'tx.takeover.not-landed', nonce: tk.nonce, hash: result.signedTxHash },
                "Takeover bundle did not land; the lent nonce is still the settling transaction's and the grant stays unsettled",
            );
            // AUD-TX-051 (CR-14, D-57): the lender's public transaction can still mine after the bundle's last
            // target block, so the helper's reconcile window that follows (and the exit's guard after it) is
            // handed the lender's hashes: a lender that mines there is a lost race re-signed on the next nonce
            // (the attempt with a.nonce past tk.nonce settles the grant), never landed-not-ours.
            return { ...result, lenderHashes: tk.priorHashes };
        };

        const signAndSubmit = async (a: AttemptContext, tk: TakeoverInput | null): Promise<SubmitResult> => {
            const populatedTx = await attemptBundleTx(run, a, tk);

            const targetBlock = (await provider.getBlockNumber()) + 1;
            // Plan 24-31 (AUD-EXIT-050, D-625): the bot's clock right after the head read that plans the targets; the
            // exit guard's wait for the last target block is bounded from it.
            const lastTargetPlannedAt = Date.now();
            // AUD-TX-012: the last block this attempt's bundle targets (the same signed bytes go to
            // targetBlock .. targetBlock + MEV_BUY_TARGET_BLOCKS - 1); it cannot land after it.
            const lastTargetBlock = targetBlock + bundleTargetBlocks() - 1;
            // AUD-TX-003 (OD-17, D-02): this attempt can no longer land once the head is past its last
            // target block; a buy that an anti-rug exit waits behind waits for that, then yields.
            const waitUntilCannotLand = () => waitPastTargetBlock(provider, lastTargetBlock, cfg.confirmWindowMs, cfg.pollMs);
            const target = { targetBlock, lastTargetBlock, lastTargetPlannedAt, waitUntilCannotLand };

            const signedBundle = await signAttemptBundle(run, wallet, a, tk, populatedTx, lastTargetBlock);
            await simulateAttemptBundle(run, a, tk, signedBundle, targetBlock);
            const sent = await sendAttemptBundle(run, wallet, a, tk, populatedTx, signedBundle, target);
            if ('unconfirmed' in sent) return sent.unconfirmed;
            const { response, realHash, submittedNonce } = acceptSentBundle(run, a, tk, signedBundle, sent.sent, target);
            await fanOutAttemptBundle(run, a, signedBundle, targetBlock);
            const inBlock = await decideAttemptBundle(run, wallet, a, response, realHash, submittedNonce, targetBlock);
            await logBundleStats(run, response, targetBlock);

            // nativeConfirmed ONLY when the signed hash has a receipt (it is in a block); otherwise the
            // helper reconciles against chain state. The relay's verdict is never trusted.
            return {
                signedTxHash: realHash,
                submittedNonce,
                nativeConfirmed: inBlock,
                lastTargetBlock,
                waitUntilCannotLand,
            };
        };

        // Bind the structured pino sink + (no-op until ctx-bound) alert to the helper;
        // the helper owns every reconciliation outcome's op:/alert (D-ALERTS).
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
