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
import { type MevStrategy, type BroadcastHandle, type StrategyChainConfig, type TakeoverInput } from './types.ts';
import { submitWithReconciliation, type AttemptContext, type SubmitResult, freshNonce, strategyHelperAlert } from './reconciliation.ts';
import { log, waitPastTargetBlock, bundleTargetBlocks } from './flashbotsBundle.ts';
import { readTextAssumedSet } from '../../config/envNumber.ts';
import {
    openFlashbotsRun,
    raceTakeoverBundle,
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
        const run = await openFlashbotsRun(
            { chain: this.chain, relayUrl: this.relayUrl, network: this.network, authKey: this.authKey },
            txRequest,
            wallet,
            provider,
            maxRetries,
            gasMultiplier,
            broadcast,
        );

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

        const raceUntilCannotLand = (tk: TakeoverInput, result: SubmitResult) => raceTakeoverBundle(run, tk, result);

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
            const waitUntilCannotLand = () => waitPastTargetBlock(provider, lastTargetBlock, run.cfg.confirmWindowMs, run.cfg.pollMs);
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
            run.cfg,
            run.feeInputs,
            { info: log.info.bind(log), warn: log.warn.bind(log), error: log.error.bind(log) },
            // AUD-TX-046 (IN-22): the helper's outcome alerts reach the operator through the send's own channel.
            strategyHelperAlert(broadcast, log),
            // CR-02 (21.2-12): surface the ACTUALLY-BROADCAST hash + nonce to the caller.
            broadcast,
        );
    }
}
