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
import { JsonRpcProvider, Wallet, type TransactionRequest } from 'ethers';
import axios from 'axios';
import { type MevStrategy, type BroadcastHandle, type StrategyChainConfig, type TakeoverInput } from './types.ts';
import { submitWithReconciliation, type AttemptContext, type SubmitResult, freshNonce, strategyHelperAlert } from './reconciliation.ts';
import { type SentTransaction } from '../txSettle.ts';
import { currentNonceLockScope } from '../../infra/concurrency/nonceAuthority.ts';
import { log } from './bloxrouteCancel.ts';
import { readTextAssumedSet } from '../../config/envNumber.ts';
import {
    openBloxrouteRun,
    decideTakeoverAttempt,
    relayGasPrice,
    signForRelay,
    relaySignedTx,
    cancelOpenNonce,
    cancelOutcome,
    type RelayReply,
} from './bloxroute.steps.ts';

export class BloxrouteMevStrategy implements MevStrategy {
    readonly name = 'bloxroute-bsc';
    private endpoint: string;
    private authHeader: string;
    private chain: StrategyChainConfig;

    constructor(mevConfig: Record<string, string>, chain: StrategyChainConfig) {
        this.chain = chain;
        this.endpoint = mevConfig.endpoint || 'https://api.blxrbdn.com';
        // Auth header from mevConfig (populated by chainRegistry from env) or direct env fallback
        this.authHeader = mevConfig.authHeader || readTextAssumedSet('BLOXROUTE_AUTH_HEADER');
    }

    async healthCheck(): Promise<boolean> {
        try {
            if (!this.authHeader) {
                log.error('bloXroute health check failed: no auth header');
                return false;
            }
            // Ping bloXroute with a benign JSON-RPC call
            const { data } = await axios.post<RelayReply>(
                this.endpoint,
                {
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'ping',
                    params: {},
                },
                {
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: this.authHeader,
                    },
                    timeout: 5000,
                },
            );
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
        broadcast?: BroadcastHandle,
    ): Promise<string> {
        const run = await openBloxrouteRun(
            { chain: this.chain, endpoint: this.endpoint, authHeader: this.authHeader },
            txRequest,
            wallet,
            provider,
            maxRetries,
            gasMultiplier,
            broadcast,
        );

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
        const decideTakeover = (tk: TakeoverInput, hash: string) => decideTakeoverAttempt(run, tk, hash);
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
                log.warn(
                    { op: 'tx.takeover.lost-race', nonce: tk.nonce, hash: result.signedTxHash, minedPriorHash: decided.hash },
                    'Takeover lost the race: the settling transaction mined first; re-signing on the next nonce at the normal bid',
                );
                // AUD-TX-038 (CR-16): read past ethers' request cache, which can still hold the consumed nonce.
                const next = await freshNonce(provider, wallet.address);
                return signAndRelay({ ...a, nonce: next, previousBid: undefined }, null);
            }
            log.info(
                { op: 'tx.takeover.not-landed', nonce: tk.nonce, hash: result.signedTxHash },
                'Takeover transaction not in a block within the confirm window; the settling transaction still holds the lent nonce and the grant stays unsettled',
            );
            // AUD-TX-050 (CR-14, D-57): the relay transaction and the lender's public transaction can both still
            // land, so the race goes on from chain truth through the helper's reconcile window: it is handed the
            // lender's hashes, and a lender that mines there is a lost race re-signed on the next nonce (the
            // attempt below with a.nonce past tk.nonce settles the grant), never landed-not-ours.
            return { ...result, lenderHashes: tk.priorHashes };
        };
        const signAndRelay = async (a: AttemptContext, tk: TakeoverInput | null): Promise<SubmitResult> => {
            const gasPrice = relayGasPrice(run, a, tk);
            const { signedTx, signedTxHash } = await signForRelay(run, wallet, a, tk, gasPrice);
            await relaySignedTx(run, a, tk, signedTx, signedTxHash, gasPrice);

            // nativeConfirmed:false ALWAYS — relay-accept is not inclusion proof, so the
            // helper ALWAYS reconciles against chain state (the gap this closes).
            return { signedTxHash, submittedNonce: a.nonce, nativeConfirmed: false, bid: { gasPrice } };
        };

        try {
            return await submitWithReconciliation(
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
        } catch (err) {
            const landedHash = await this.settleOpenNonce(err, run.relayed, wallet, provider, run.chainId, broadcast);
            if (landedHash !== undefined) return landedHash;
            throw err;
        }
    }

    /**
     * AUD-TX-039 (WR-24, D-04; operator ruling D-426): the shared helper threw (its attempt budget or the
     * ceiling ran out, or a later attempt was refused) while the last relayed transaction can still land at
     * its nonce. Still holding the wallet lock, the nonce is cancelled: a public 0-value transfer to the wallet
     * itself on that nonce, its gas price the replacement bump over the last relayed bid, under the leg's
     * ceiling, signed and settled by settleUnderLock (D-05: replaced while unmined; when the ceiling blocks it
     * the wallet is marked stuck and the operator alerted). Each cancel transfer, and an anti-rug transaction
     * that takes the nonce over, reaches the send's write-ahead record before it is broadcast, tagged cancel or
     * takeover (cancelOnSigned, plan 24-30, D-600). The lock is released only once the nonce is decided:
     *   - a relayed transaction mined first: reported landed (its hash is returned, never a failure);
     *   - the cancel mined: the send ends with the helper's error, and the decided attempt is cleared from the
     *     caller's handle (nothing relayed can land any more, so the no-double-buy/sell guard does not read the
     *     cancelled nonce as ours, and a sell's public fallback goes on, on the next nonce);
     *   - an anti-rug op took the nonce over: NONCE_LOCK_PREEMPTED, as the passthrough route reports it;
     *   - a relayed transaction reverted, or something else consumed the nonce: the helper's error, the
     *     handle kept for the guard.
     * A send with nothing relayed has no open nonce, and a takeover attempt's lent nonce is settled by its
     * lender (it holds the nonce again once the grant returns). Returns the landed hash, or undefined.
     */
    private async settleOpenNonce(
        err: unknown,
        relayed: ReadonlyArray<{ hash: string; nonce: number; gasPrice: bigint; takeover: boolean }>,
        wallet: Wallet,
        provider: JsonRpcProvider,
        chainId: bigint,
        broadcast: BroadcastHandle | undefined,
    ): Promise<string | undefined> {
        // Plan 28-12 (QUAL-07): the last relayed transaction, read once; nothing relayed has no open nonce.
        const tail = relayed.at(-1);
        if (tail === undefined) return undefined;
        const nonce = tail.nonce;
        const atNonce = relayed.filter((r) => r.nonce === nonce);
        if (atNonce.some((r) => r.takeover)) return undefined;
        const errText = err instanceof Error ? err.message : String(err);
        const scope = currentNonceLockScope(this.chain.name, wallet.address);
        if (scope === null) {
            // Every bot send runs inside withNonceLock (the signing census); nothing is signed outside it.
            log.error(
                { op: 'bloxroute.cancel.unlocked', nonce, relayed: atNonce.map((r) => ({ hash: r.hash })) },
                'bloXroute send ended with its last relayed transaction open, outside the wallet lock: no cancel is signed',
            );
            return undefined;
        }
        const leg = broadcast?.leg ?? 'buy';
        // atNonce keeps relayed's order and tail is relayed's last element at this nonce, so it is atNonce's last.
        const last = tail;
        const sent: SentTransaction = {
            hash: last.hash,
            nonce,
            to: wallet.address,
            data: '0x',
            value: 0n,
            gasLimit: 21_000n,
            chainId,
            type: 0,
            gasPrice: last.gasPrice,
        };
        log.warn(
            { op: 'bloxroute.cancel.start', nonce, leg, relayed: atNonce.map((r) => ({ hash: r.hash })), lastGasPrice: last.gasPrice.toString(), err: errText },
            `bloXroute send ended (${errText}) with its relayed transaction(s) still open at nonce ${nonce}: cancelling the nonce with a 0-value transfer to the wallet, the wallet lock held`,
        );
        const open = { chain: this.chain, wallet, provider, broadcast, leg, nonce, last, atNonce };
        const settled = await cancelOpenNonce(open, scope.held, wallet, sent);
        return cancelOutcome(open, settled);
    }
}
