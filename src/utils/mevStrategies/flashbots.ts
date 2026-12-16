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
import { JsonRpcProvider, Wallet, type TransactionRequest, id, isError, keccak256 } from 'ethers';
import { FlashbotsBundleProvider } from '@flashbots/ethers-provider-bundle';
import type { MevStrategy, BroadcastHandle, StrategyChainConfig, TakeoverInput } from './types.ts';
import { applyGasMultiplier } from './types.ts';
import {
    submitWithReconciliation,
    buildReconcileConfig,
    reconcileInclusion,
    latestFeeMarket,
    feeMarketBaseWei,
    enforceGasPriceCeiling,
    capFeeToCeiling,
    exitL1FeeWei,
    attemptRequest,
    replacementBid,
    type AttemptContext,
    type FeeBid,
    type ReconcileOutcome,
    type SubmitResult,
    freshNonce,
    strategyHelperAlert,
} from './reconciliation.ts';
import { logger } from '../../infra/logger.ts';
import { boundedFetchRequest } from '../../infra/boundedRequest.ts';
import { readEnvNumber } from '../../config/envNumber.ts';

const log = logger.child({ module: 'mev-flashbots' });

/** How a bounded head wait ended: the head reached the block, or the bound passed first. */
export type HeadWaitEnd = 'reached' | 'bound';

/**
 * AUD-TX-009 (OD-6, D-01, D-04): the bot's own bounded wait for a block, in place of the Flashbots
 * library's bundle wait. The library's wait registers an async handler on the provider's 'block'
 * event that throws "Unable to get block" when getBlock(target) answers null; ethers drops the
 * promise an async listener returns, so one such answer was an unhandled rejection that ended the
 * process. This loop registers no listener and asks for no block: it polls provider.getBlockNumber()
 * (each call bounded by RPC_TIMEOUT_MS through the bot's provider, AUD-TX-008) every `pollMs` and
 * returns 'reached' once the head is at or past `block`, or 'bound' once `boundMs` passed first. A
 * failed read is logged (op flashbots.wait.head-error) and retried on the next poll within the
 * bound; nothing is ever thrown out of it.
 */
export async function waitForHead(provider: Pick<JsonRpcProvider, 'getBlockNumber'>, block: number, boundMs: number, pollMs: number): Promise<HeadWaitEnd> {
    const end = Date.now() + Math.max(0, boundMs);
    const step = Math.max(1, Math.floor(pollMs));
    for (;;) {
        try {
            if ((await provider.getBlockNumber()) >= block) return 'reached';
        } catch (err) {
            log.warn(
                { op: 'flashbots.wait.head-error', block, err },
                'Bundle wait: the head read failed, no information this poll; polling on within the bound',
            );
        }
        const left = end - Date.now();
        if (left <= 0) return 'bound';
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(step, left)));
    }
}

/**
 * AUD-TX-009 (OD-6, D-01, D-04): wait, with no listener, until the head is past `lastTarget`, a
 * bundle's last target block, after which the bundle can no longer land: 'passed', or 'bound' if
 * `boundMs` passed first. Built for the AUD-TX-003 priority lane (D-02: a buy that yields waits only
 * until its attempt can no longer land). The strategy's own attempt wait does not use it: by the
 * operator's ruling BUNDLE-WAIT-REVIEW-01 it waits for the FIRST target block, as the library did.
 */
export async function waitPastTargetBlock(
    provider: Pick<JsonRpcProvider, 'getBlockNumber'>,
    lastTarget: number,
    boundMs: number,
    pollMs: number,
): Promise<'passed' | 'bound'> {
    return (await waitForHead(provider, lastTarget + 1, boundMs, pollMs)) === 'reached' ? 'passed' : 'bound';
}

/** Default builder name-tags for the raw `eth_sendBundle` `builders` fanout
 *  (D-PRIVATE-INCLUSION-HARDEN mech 1). Byte-matches the MEV_BUILDERS default
 *  registered in config.ts / .env.example. Casing matters (`Titan`,
 *  `beaverbuild.org`, lowercase `flashbots`). This is PRIVATE builder-to-builder
 *  routing, NOT public-mempool exposure (research Pitfall 3). */
const DEFAULT_MEV_BUILDERS =
    'flashbots,f1b.io,rsync,beaverbuild.org,builder0x69,Titan,EigenPhi,Gambit Labs,payload,Loki,JetBuilder,tbuilder,bobthebuilder,BTCS,bloXroute,Blockbeelder,Quasar,Eureka,Bombora';

/** Parse a comma-separated MEV_BUILDERS list: trim each, drop empties; fall back
 *  to the verified default registry when unset/empty so the fanout is never empty
 *  (D-PRIVATE-INCLUSION-HARDEN — a non-empty `builders` array is the fix). */
function parseBuilders(raw: string | undefined): string[] {
    const source = raw === undefined || raw.trim() === '' ? DEFAULT_MEV_BUILDERS : raw;
    const builders = source
        .split(',')
        .map((b) => b.trim())
        .filter((b) => b.length > 0);
    // Defensive: an entirely-malformed override (e.g. all commas) falls back to the default.
    return builders.length > 0 ? builders : DEFAULT_MEV_BUILDERS.split(',').map((b) => b.trim());
}

/**
 * Plan 24-18 Task 6 (AUD-API-004, D-48): the number of consecutive blocks one private attempt targets
 * (MEV_BUY_TARGET_BLOCKS, default 3), read the same way the strategy reads it, for the dashboard sell
 * budget (src/utils/exitBudget.ts). Plan 24-23 Task 4 (AUD-DB-033, WR-34): through the one strict
 * parser, range 1..8; a malformed or out-of-range value throws EnvNumberError naming the key (the boot
 * and the preflight's settings stage refuse it first) instead of being clamped or replaced by 3, so
 * it can never produce 0 targets or an unbounded fanout.
 */
export function bundleTargetBlocks(): number {
    return readEnvNumber('MEV_BUY_TARGET_BLOCKS');
}

/**
 * Multi-builder fanout via a RAW `eth_sendBundle` JSON-RPC call (research Pattern 1).
 *
 * LANDMINE (research §Q2 / Pitfall 1): the installed
 * `@flashbots/ethers-provider-bundle@1.0.0` SILENTLY DROPS the `builders` field
 * from `sendBundle`/`sendRawBundle`. So the multi-builder fix CANNOT go through the
 * library — it is this raw signed `eth_sendBundle` body carrying the `builders`
 * array, reusing the library's exact `X-Flashbots-Signature` scheme
 * (`address:signMessage(id(body))`, verified against the lib at index.js:793-797).
 *
 * This is still PRIVATE builder-to-builder routing — `builders` widens which
 * private builders receive the bundle, it does NOT broadcast to the public mempool
 * (D-BUY-INCLUSION-PRIVATE-FIRST + research Pitfall 3).
 *
 * @param signedTxs the bundle signed ONCE per attempt (Pitfall 2) — the SAME bytes
 *                  are reused across every target block to preserve the
 *                  deterministic reconcile hash.
 */
async function rawSendBundle(
    relayUrl: string,
    authSigner: Wallet,
    signedTxs: string[],
    targetBlock: number,
    builders: string[],
): Promise<{ bundleHash?: string; error?: { message: string; code: number } }> {
    const params = {
        txs: signedTxs,
        blockNumber: `0x${targetBlock.toString(16)}`,
        builders, // ← the field the library omits (eth_sendBundle v2 param)
    };
    const body = JSON.stringify({ method: 'eth_sendBundle', params: [params], id: 1, jsonrpc: '2.0' });
    // Bounded by RPC_TIMEOUT_MS like every relay request (AUD-TX-008).
    const req = boundedFetchRequest(relayUrl);
    req.setHeader('Content-Type', 'application/json');
    // SAME auth scheme the library uses (index.js:796): address:signMessage(id(body)).
    req.setHeader('X-Flashbots-Signature', `${await authSigner.getAddress()}:${await authSigner.signMessage(id(body))}`);
    req.body = body;
    const resp = await req.send();
    resp.assertOk();
    const json = resp.bodyJson as { result?: { bundleHash?: string }; error?: { message: string; code: number } };
    if (json?.error) return { error: json.error };
    return { bundleHash: json?.result?.bundleHash };
}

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
        this.authKey = mevConfig.authKey || process.env.FLASHBOTS_AUTH_KEY!;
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
        const cfg = buildReconcileConfig(process.env, sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain);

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

        /** D-57: the takeover bid over the settling transaction, or nothing signed (tx.takeover.below-bump). */
        const takeoverBid = (tk: TakeoverInput, market: FeeBid, feeMarket: 'eip1559' | 'legacy'): FeeBid => {
            const r = replacementBid(tk.previousBid, market, tk.ceilings, feeMarket, { takeover: true });
            if (r.kind === 'bid') return r.bid;
            const msg = `Anti-rug takeover NOT SENT at nonce ${tk.nonce}: the replacement bump needs ${r.field} at least ${r.neededWei} wei, above the anti-rug cap ${r.capWei} wei; nothing was signed`;
            log.error({ op: 'tx.takeover.below-bump', nonce: tk.nonce, field: r.field, neededWei: r.neededWei.toString(), capWei: r.capWei.toString() }, msg);
            throw new Error(msg);
        };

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
                await Promise.race([
                    cannotLand,
                    new Promise<void>((r) => {
                        const t = setTimeout(r, cfg.pollMs);
                        if (typeof t.unref === 'function') t.unref();
                    }),
                ]);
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
            // CR-02: ETH chain template declares `gas: { type: 'eip1559', ... }`, so the
            // multiplier MUST flow into maxFeePerGas / maxPriorityFeePerGas — applying it
            // only to legacy `gasPrice` silently fails to outbid on EIP-1559 chains.
            // AUD-BUY-018 (OD-32, D-16): a later attempt of a buy signs a fresh build (its own deadline).
            const attemptTx = await attemptRequest(a, txRequest, broadcast);
            const populatedTx: TransactionRequest = {
                ...attemptTx,
                gasLimit: txRequest.gasLimit || this.chain.gas.maxGasLimit,
                nonce: a.nonce, // helper-supplied re-fetched 'latest' (D-NONCE-SAFE-RETRY)
                chainId,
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
                    { maxFeePerGas: maxFeeBaseWei + a.priorityFeeWei, maxPriorityFeePerGas: a.priorityFeeWei },
                    tk !== null ? tk.ceilings.totalWei : gasCeilingWei,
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
                const capped = capFeeToCeiling({ gasPrice: baseFeeWei + a.priorityFeeWei }, tk !== null ? tk.ceilings.totalWei : gasCeilingWei);
                // D-57: on a legacy market the one gas price rises at least the replacement bump for a takeover.
                populatedTx.gasPrice = (tk !== null ? (takeoverBid(tk, capped, 'legacy') as { gasPrice: bigint }) : capped).gasPrice;
            }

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
                log.error(
                    { op: 'flashbots.simulate.revert', attempt: a.attempt, err: signErr },
                    'Pre-submit bundle simulation failed — not submitting a reverting tx',
                );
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
            try {
                const sim = await flashbotsProvider.simulate(signedBundle, targetBlock);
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
                log.error(
                    { op: 'flashbots.simulate.revert', attempt: a.attempt, err: simErr },
                    'Pre-submit bundle simulation failed — not submitting a reverting tx',
                );
                // Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05, D-57): a simulation refusal (or a failed
                // simulate call) comes before sendBundle, so the takeover never reached the relay: its hash no longer
                // holds back the lender's own replacement ladder.
                if (tk !== null) tk.withdrawSigned(keccak256(signedBundle[0]));
                throw simErr;
            }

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
                return { signedTxHash, submittedNonce: a.nonce, nativeConfirmed: false, lastTargetBlock, waitUntilCannotLand };
            }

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

            // D-PRIVATE-INCLUSION-HARDEN mech 1 + 2: MULTI-BUILDER fanout via a RAW
            // eth_sendBundle (the library drops `builders` — Pitfall 1) + MULTI-BLOCK
            // targeting (the SAME signed bytes to block+1 .. block+MEV_BUY_TARGET_BLOCKS).
            // This widens private builder coverage so a calm-gas bundle is eligible in
            // each of N consecutive slots regardless of which builder wins. Still PRIVATE
            // builder-to-builder routing — never the public mempool (Pitfall 3).
            // Runs AFTER the reconcile hash is captured (WR-01): a mid-fanout relay error
            // now throws with the BroadcastHandle already populated.
            const builders = parseBuilders(process.env.MEV_BUILDERS);
            const targetBlocks = bundleTargetBlocks();
            for (let i = 0; i < targetBlocks; i++) {
                const tb = targetBlock + i; // targetBlock is already head+1
                let res: Awaited<ReturnType<typeof rawSendBundle>>;
                try {
                    res = await rawSendBundle(this.relayUrl, authSigner, signedBundle, tb, builders);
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
                    const stats = await flashbotsProvider.getBundleStatsV2(bundle.bundleHash, targetBlock);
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
