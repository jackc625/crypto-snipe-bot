// src/utils/mevStrategies/types.ts
// MEV strategy interface -- each chain's MEV protection implements this contract.
// Flashbots (ETH), bloXroute (BSC), passthrough (Base/Arbitrum).
import type { TransactionRequest, JsonRpcProvider, Wallet } from 'ethers';

/**
 * Optional side-channel a caller passes to {@link MevStrategy.sendTransaction}
 * (Phase 21.2-12 / CR-02). The strategy writes the ACTUALLY-BROADCAST signed-tx
 * hash + submitted nonce here (even on a throw), so the exit ladder's
 * no-double-sell guard can reconcile the REAL broadcast tx rather than a
 * throwaway locally pre-signed one. The return value (Promise<string>) is
 * UNCHANGED so all existing callers/tests are unaffected.
 */
export interface BroadcastHandle {
    signedTxHash?: string;
    submittedNonce?: number;
    /**
     * AUD-TX-051 (CR-14, D-57): written with signedTxHash/submittedNonce for every attempt: the lender's
     * hashes (SubmitResult.lenderHashes) when that attempt is a takeover the strategy returned with its
     * grant unsettled, else unset. The exit's no-double-sell guard reconciles the last attempt with them,
     * so a lender that mines in the guard's window is a lost race, never landed-not-ours.
     */
    lenderHashes?: readonly string[];
    /**
     * Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625): written by the Flashbots strategy together with
     * signedTxHash and submittedNonce: the last block the attempt's bundle is sent for (it cannot land after it)
     * and the bot's clock (epoch ms) right after the head read that planned the attempt's targets. Unset on every
     * other relay. The exit's no-double-sell guard waits, under its lock hold, only until the head is past that
     * block (bounded from lastTargetPlannedAt), then reconciles once.
     */
    lastTargetBlock?: number;
    lastTargetPlannedAt?: number;
    /**
     * AUD-BUY-018 (OD-32, D-16): rebuilds the transaction for each later attempt of the escalation, so
     * every attempt signs calldata with its own fresh swap deadline (now + the window at that build).
     * src/utils/txManager.ts sendTxWithRetry sets it to the caller's builder on every send (a buy since
     * AUD-BUY-018; a sell, an exit's private escalation and a partial sell, since plan 24-27 AUD-EXIT-035); the
     * strategies call it (attemptRequest in reconciliation.ts) for every attempt after the first. Unset:
     * every attempt signs the first build.
     */
    rebuild?: () => Promise<TransactionRequest>;
    /**
     * Plan 24-27 slice 6 (AUD-EXIT-047): set by the exit's private sell escalation (src/utils/txManager.ts
     * escalatePrivateSell). The shared helper then does not alert the end of a missed escalation (the ceiling-hit and
     * budget-exhausted ends): it logs it, records it in `missed` and throws as before, and the exit alerts the miss
     * once per failure streak, naming what it does next (the no-double-sell check and the public fallback).
     */
    missAlertByCaller?: boolean;
    /**
     * Written by the shared helper when an escalation ends missed: why ('ceiling': the leg's tip ceiling reached;
     * 'affordability': the bid stopped at what the wallet can afford; 'budget': the attempt budget ran out below the
     * ceiling) and how many attempts it made.
     */
    missed?: { cause: 'ceiling' | 'affordability' | 'budget'; attempts: number };
    /**
     * AUD-TX-012 (OD-54, D-04): the per-chain inclusion re-check. src/utils/txManager.ts
     * sendTxWithRetry fills it from the chain (`<PREFIX>_CONFIRM_DEPTH`, the template block time and
     * the chain's alert), so every inclusion the shared reconciliation reports is re-checked at depth.
     */
    finality?: FinalityConfig;
    /**
     * The caller's state repair for a reported inclusion (review L129@0b6e6a0): called once with the
     * finality outcome, after the inclusion was reported as provisional (the call returned the hash).
     * It never acquires the nonce lock, so it runs while another op of the wallet holds it.
     */
    onFinality?: FinalityHandler;
    /**
     * Plan 24-12 (AUD-TX-010, OD-55, D-17): the leg of this send, which the strategy prices by: 'buy'
     * (the buy tip ceiling MEV_BUY_MAX_PRIORITY_FEE_GWEI, and the eventual sell reserved), 'sell' (a
     * routine exit: the sell tip ceiling MEV_SELL_MAX_PRIORITY_FEE_GWEI, no further sell reserved) or
     * 'antirug-sell' (an anti-rug exit: as 'sell'; 24-12 Task 5 adds its own total gas-price ceiling).
     * Unset means 'buy'. AUD-TX-003 (OD-17, D-02): 'buy' also marks a buy escalation (src/bot.ts
     * submitBuyTx, the deliberate private leg in escalatePrivateBuy), which gives up with
     * NONCE_LOCK_PREEMPTED, once its current attempt can no longer land, when an anti-rug exit waits
     * in the wallet lock's priority lane.
     */
    leg?: 'buy' | 'sell' | 'antirug-sell';
    /**
     * AUD-EXIT-014 (OD-45, D-03): set by the private sell escalation (src/utils/txManager.ts
     * escalatePrivateSell). A routine one steps aside between attempts, once its current attempt can
     * no longer land, when a priority waiter is queued, and resumes with a re-read nonce; an upgraded
     * one ends at its attempt boundary (upgradeRequested). Unset for every other send (a partial
     * sell, a buy): those keep their own lock rules. (Before plan 24-12 this was leg === 'sell'.)
     */
    sellEscalation?: boolean;
    /**
     * AUD-EXIT-014 (OD-45, D-03): set by a routine full exit whose token an anti-rug exit may upgrade.
     * True once it did: the escalation ends at its current attempt, once that attempt can no longer
     * land, with an {@link EscalationUpgradedError}, so the exit continues with anti-rug settings
     * under the same lock hold. A landed attempt is reported as landed.
     */
    upgradeRequested?: () => boolean;
    /**
     * D-12 (plan 24-10, AUD-DB-004): the write-ahead hook of a buy. Every strategy calls it
     * synchronously once per attempt, right after the attempt's transaction is signed and BEFORE any
     * send of it (a Flashbots bundle: before the relay's simulate and sendBundle; a public or bloXroute
     * transaction: before its simulate and its broadcast), with the signed transaction's hash, its
     * nonce and, for a Flashbots bundle, its last target block. The buy handler appends the hash to
     * its intent row there, so a crash after the send can never lose the hash. A throw from the hook
     * stops the attempt before anything is sent.
     */
    onSigned?: (attempt: SignedAttempt) => void;
    /**
     * Phase 24 plan 24-10 Task 4 (AUD-BUY-002, D-12): set true by the strategy right BEFORE its first
     * network send of a signed attempt (the relay's eth_sendBundle, a node's eth_sendRawTransaction, the
     * bloXroute relay call). From then on the attempt may have reached the network even if the send
     * throws; while it is unset, a signed hash was never handed to anyone and cannot land.
     */
    sendStarted?: boolean;
    /**
     * Plan 24-12 Task 10 (D-57, D-58; OD-17, OD-54): the token a buy trades (named in its settle's
     * takeover grant and alerts). Set by src/bot.ts submitBuyTx.
     */
    token?: string;
    /**
     * Plan 24-12 Task 10 (D-57, D-58): set by an exit acquisition body that was handed a takeover grant
     * (src/utils/txSettle.ts currentTakeover): the first attempt signs on `nonce`, the settling
     * transaction's, with every fee field at least the replacement bump over `previousBid`
     * (replacementBid in takeover mode, under `ceilings`), records its hash through recordSigned before
     * any send, and settles the grant: 'taken' on its own receipt, 'lost-race' when a prior hash mined
     * first (it then re-signs on the next nonce at its normal bid). Wired in the passthrough strategy
     * (Task 10) and the Flashbots strategy (Task 11: a bundle that misses leaves the grant unsettled and
     * the next attempt at the nonce keeps it); the bloXroute taker comes with plan 24-12 Task 12.
     */
    takeover?: TakeoverInput;
    /**
     * Plan 24-12 Task 12 (D-57; AUD-EXIT-009): send through the public route (the passthrough strategy) on
     * every chain. Set by the exit engine for its own public transactions (an approval, the public fallback
     * sell) taken over on a lent or due nonce: they are public sends on a Flashbots or bloXroute chain too.
     */
    publicRoute?: boolean;
}

/** What a strategy needs to take a settling nonce over (see {@link BroadcastHandle.takeover}). */
export interface TakeoverInput {
    nonce: number;
    previousBid: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint };
    ceilings: { tipWei: bigint; totalWei: bigint };
    priorHashes: readonly string[];
    /** The taker's token (named in the lender's alert). */
    token?: string;
    /** `lastTargetBlock`: a Flashbots bundle transaction's last target block (AUD-TX-040); unset for a public or relayed one. */
    recordSigned(hash: string, nonce: number, info?: { token?: string; lastTargetBlock?: number }): void;
    /**
     * Plan 24-31 Task 1 (AUD-TX-053, 24-REVIEW.md WR-73; D-05, D-57): take back a hash recorded through recordSigned
     * whose transaction certainly never reached the network (a simulation revert or an explicit relay or node refusal),
     * so it no longer keeps the lender's replacement ladder closed. Never call it after a send that may have gone out.
     */
    withdrawSigned(hash: string): void;
    settle(result: { status: 'taken'; hash: string } | { status: 'lost-race' }): void;
    /**
     * Plan 24-12 Task 12 (D-57, AC-40): set by an upgraded routine exit taking its OWN settling transaction
     * over (settle outcome antirug-takeover-due). When the stuck transaction mined first, that transaction
     * did what this one would (the approval is in place, or the routine sell happened), so the strategy
     * throws {@link TakeoverLostRaceError} instead of re-signing on the next nonce, and the exit goes on
     * from chain truth. Unset (a lent grant's taker, which must still sell): re-sign on the next nonce.
     */
    stopOnLostRace?: boolean;
}

/**
 * Plan 24-12 Task 12 (D-57, AC-40): a takeover with {@link TakeoverInput.stopOnLostRace} found the settling
 * transaction mined first (`minedHash`, null when it mined before this one was signed and the strategy did
 * not look it up). Nothing further was signed.
 */
export class TakeoverLostRaceError extends Error {
    readonly nonce: number;
    readonly minedHash: string | null;
    readonly code = 'TAKEOVER_LOST_RACE';
    constructor(nonce: number, minedHash: string | null) {
        super(`takeover at nonce ${nonce} lost the race: the settling transaction ${minedHash ?? '(hash not read)'} mined first`);
        this.nonce = nonce;
        this.minedHash = minedHash;
        this.name = 'TakeoverLostRaceError';
    }
}

/** What a strategy reports to {@link BroadcastHandle.onSigned} before an attempt is sent. */
export interface SignedAttempt {
    /** keccak256 of the signed transaction: its on-chain hash. */
    hash: string;
    nonce: number;
    /** A Flashbots bundle's last target block (it cannot land after it); unset on other routes. */
    lastTargetBlock?: number;
    /** Plan 24-12 Task 10 (D-57): an anti-rug transaction that took this buy's settling nonce over (extends no window). */
    takeover?: { by: string };
    /**
     * Plan 24-30 Task 2 (AUD-TX-052, D-600): the bloXroute nonce cancel's own 0-value transfer to the wallet
     * (bloxroute.ts settleOpenNonce). Never a buy or sell of the record: a receipt of it means the nonce was
     * cancelled (extends no window).
     */
    cancel?: true;
}

/**
 * Plan 24-12 Task 7 (AUD-TX-018, OD-55, D-17): a same-nonce retry was NOT signed because, capped by
 * the leg's ceilings (and the affordability bound), it cannot bid the 12.5% replacement bump over the
 * previous bid at that nonce (replacementBid in reconciliation.ts). Nothing was signed or sent; the
 * previous transaction stays pending at that nonce. The escalation helper logs
 * mev.replacement.below-bump, alerts and ends the escalation.
 */
export class ReplacementBelowBumpError extends Error {
    readonly nonce: number;
    /** The fee field that could not reach the bump, and the key (or bound) that capped it. */
    readonly blockedBy: { field: 'maxFeePerGas' | 'maxPriorityFeePerGas' | 'gasPrice'; neededWei: bigint; capWei: bigint; knob: string };
    readonly code = 'REPLACEMENT_BELOW_BUMP';
    constructor(
        nonce: number,
        blockedBy: { field: 'maxFeePerGas' | 'maxPriorityFeePerGas' | 'gasPrice'; neededWei: bigint; capWei: bigint; knob: string },
        message: string,
    ) {
        super(message);
        this.nonce = nonce;
        this.blockedBy = blockedBy;
        this.name = 'ReplacementBelowBumpError';
    }
}

/** The escalation ended at an attempt boundary because an anti-rug exit upgraded it (AUD-EXIT-014). */
export class EscalationUpgradedError extends Error {
    readonly code = 'ESCALATION_UPGRADED';
    constructor(message: string) {
        super(message);
        this.name = 'EscalationUpgradedError';
    }
}

/**
 * Phase 24 plan 24-12 (AUD-TX-027, OD-72, D-18): a buy whose gas estimate exceeds the chain's
 * `gas.maxGasLimit` is skipped before anything is signed (src/bot.ts capBuyGasLimit logs
 * `buy.skip.gas-above-max` and alerts first). It is a skip, never "not landed": escalatePrivateBuy
 * rethrows it, so a deliberate buy never falls through to its public leg.
 */
export class BuyGasAboveMaxError extends Error {
    readonly estimate: bigint;
    readonly maxGasLimit: bigint;
    readonly code = 'BUY_GAS_ABOVE_MAX';
    constructor(estimate: bigint, maxGasLimit: bigint, message: string) {
        super(message);
        this.estimate = estimate;
        this.maxGasLimit = maxGasLimit;
        this.name = 'BuyGasAboveMaxError';
    }
}

/** How a reported inclusion ended once the chain reached the confirmation depth (AUD-TX-012). */
export type FinalityOutcome =
    | { kind: 'final' }
    /** The same signed transaction mined again in a different block (a reorg moved it). */
    | { kind: 'relanded'; blockNumber: number; blockHash: string }
    /**
     * The inclusion is gone: no receipt of the hash (or a status-0 one). `nonceConsumedByOther` is
     * true when the wallet's nonce was used by a different transaction (or ours reverted), so this
     * transaction can never land.
     */
    | { kind: 'reorged-out'; nonceConsumedByOther: boolean };

/** What the re-check knew about the inclusion it watched. */
export interface InclusionInfo {
    hash: string;
    submittedNonce: number;
    /** The block (number and hash) the inclusion was first seen in. */
    blockNumber: number;
    blockHash: string;
    /** A Flashbots bundle's last target block (it cannot land after it), or null on other routes. */
    lastTargetBlock: number | null;
}

export type FinalityHandler = (outcome: FinalityOutcome, info: InclusionInfo) => void | Promise<void>;

export interface FinalityConfig {
    /** `<PREFIX>_CONFIRM_DEPTH`: the inclusion is final once the head reaches inclusion + depth - 1. */
    depth: number;
    /** The chain template's block time (ms): the re-check polls the head once per block time. */
    blockTimeMs: number;
    /** The chain's operator alert (sendCtxAlert). */
    alert: (msg: string) => Promise<void>;
}

/**
 * Phase 24 plan 24-12 (AUD-TX-007, OD-55, D-17): the chain settings a strategy prices with, taken
 * from the chain registry (src/chainRegistry.ts ChainConfig satisfies it). `gas.type` names the
 * chain's fee market explicitly: 'eip1559' (ETH, Base, Arbitrum) prices from the latest block's
 * baseFeePerGas, 'legacy' (BSC) from eth_gasPrice (latestFeeMarket in reconciliation.ts), so a
 * strategy never infers the fee market from which fee fields a node happens to answer.
 */
export interface StrategyChainConfig {
    /** 'eth', 'bsc', 'base', 'arb' */
    name: string;
    /**
     * maxGasPriceWei / antiRugMaxGasPriceWei (plan 24-12 Task 5, AUD-TX-019, OD-55, D-17): the total
     * gas-price ceilings of a buy or routine sell and of an anti-rug sell (src/chainRegistry.ts).
     * priorityFeeStepWei / priorityFeeFloorWei (plan 24-12 Task 6, AUD-TX-016, OD-55, D-17): the chain's
     * tip schedule, attempt n of a send through the chain strategy bids at least floor + n x step.
     */
    gas: {
        type: 'eip1559' | 'legacy';
        maxGasLimit: bigint;
        maxGasPriceWei: bigint;
        antiRugMaxGasPriceWei: bigint;
        priorityFeeStepWei: bigint;
        priorityFeeFloorWei: bigint;
    };
}

/** The leg a send is priced by (BroadcastHandle.leg; unset means 'buy'). */
export type FeeLeg = 'buy' | 'sell' | 'antirug-sell';

export interface MevStrategy {
    readonly name: string;

    /**
     * Verify that the MEV service is reachable and authenticated.
     * Per D-07: health checks run before snipe attempts.
     * Returns true if service is available, false otherwise.
     */
    healthCheck(): Promise<boolean>;

    /**
     * Submit a transaction through the chain's MEV protection mechanism.
     * Per D-06: if MEV submission fails after all retries, the error propagates
     * (caller must reject the snipe entirely).
     *
     * `gasMultiplier` (optional): multiplier applied to EIP-1559 maxFeePerGas +
     * maxPriorityFeePerGas, or legacy gasPrice, on the populated tx. Defaults to
     * 1.0 (no elevation). Phase 19 / D-RACE-TELEMETRY uses this to elevate the
     * anti-rug exit's gas relative to the chain's standard rate when the buyer
     * is racing a rug-puller's tx in the same block.
     *
     * `broadcast` (optional): a side-channel the strategy populates with the
     * ACTUALLY-BROADCAST signed-tx hash + submitted nonce (Phase 21.2-12 / CR-02).
     *
     * @returns Transaction hash or bundle identifier string
     */
    sendTransaction(
        txRequest: TransactionRequest,
        wallet: Wallet,
        provider: JsonRpcProvider,
        maxRetries?: number,
        gasMultiplier?: number,
        broadcast?: BroadcastHandle,
    ): Promise<string>;
}

/**
 * Apply a gas multiplier to a bigint fee value. Returns the original value
 * when multiplier is undefined or 1.0 (preserves existing behavior for
 * pre-Phase-19 callers). Uses *100/100n math to support fractional
 * multipliers (e.g. 2.0, 1.5) without floating-point drift.
 */
export function applyGasMultiplier(fee: bigint | null | undefined, gasMultiplier: number | undefined): bigint | null | undefined {
    if (fee === null || fee === undefined) return fee;
    if (gasMultiplier === undefined || gasMultiplier === 1) return fee;
    return (fee * BigInt(Math.round(gasMultiplier * 100))) / 100n;
}
