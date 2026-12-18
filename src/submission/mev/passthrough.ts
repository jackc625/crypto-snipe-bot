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
import { JsonRpcProvider, Wallet, type TransactionRequest } from 'ethers';
import type { MevStrategy, BroadcastHandle, StrategyChainConfig, TakeoverInput } from './types.ts';
import { applyGasMultiplier, TakeoverLostRaceError } from './types.ts';
import {
    submitWithReconciliation,
    buildReconcileConfig,
    latestFeeMarket,
    feeMarketBaseWei,
    enforceGasPriceCeiling,
    exitL1FeeWei,
    gasPriceCeiling,
    type AttemptContext,
    type SubmitResult,
    freshNonce,
    strategyHelperAlert,
} from './reconciliation.ts';
import { settingsEnv } from '../../config/envNumber.ts';
import { log, attemptSettleTx, simulateSettleTx, signAndBroadcast, settleSent, settledResult } from './passthrough.steps.ts';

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
        const cfg = buildReconcileConfig(settingsEnv(), sellGasLimit, maxRetries, broadcast?.leg ?? 'buy', this.chain);

        // AUD-TX-018: the key of the leg's total ceiling, named if it blocks a same-nonce replacement.
        const gasCeilingKnob = gasPriceCeiling(this.chain, broadcast?.leg ?? 'buy').knob;
        const run = { txRequest, provider, broadcast, chain: this.chain, chainId, market, gasCeilingWei, gasCeilingKnob, baseFeeWei, maxFeeBaseWei };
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
            const { populatedTx, signedBid } = await attemptSettleTx(run, a, tk);
            await simulateSettleTx(run, wallet, a, populatedTx);
            const tx = await signAndBroadcast(run, wallet, a, tk, populatedTx, signedBid);
            const settled = await settleSent(run, wallet, tk, tx);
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
            return settledResult(a, tk, tx, settled, signedBid);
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
