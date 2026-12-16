import { JsonRpcProvider, WebSocketProvider, Wallet } from 'ethers';
import type pino from 'pino';
import type { ChainWsOwner } from '../infra/providers/index.ts';
import type { HoneypotCheckerConfig } from '../safety/honeypot/types.ts';
import type { AntiRugConfig } from '../anti-rug/types.ts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DexConfigBase {
    name: string;
    factoryAddress: string;
}

export interface DexConfigV2 extends DexConfigBase {
    dexType: 'v2';
    routerAddress: string;
}

export interface DexConfigV3 extends DexConfigBase {
    dexType: 'v3';
    swapRouterAddress: string;
    quoterAddress: string;
}

export type DexConfig = DexConfigV2 | DexConfigV3;

export interface SafetyApiConfig {
    honeypot: 'honeypot.is' | 'goplus';
    liquidityLock: 'unicrypt' | 'mudra' | 'goplus';
    tokenSecurity: 'goplus';
}

export type MevStrategyType = 'flashbots' | 'bloxroute' | 'passthrough';

export interface GasConfig {
    type: 'eip1559' | 'legacy';
    multiplier: number;
    maxGasLimit: bigint;
    /**
     * Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): the total gas-price ceilings in wei, from
     * <PREFIX>_MAX_GAS_PRICE_GWEI (a buy, a routine sell) and <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI (an
     * anti-rug sell). No send's maxFeePerGas (legacy gasPrice) is above its leg's ceiling.
     */
    maxGasPriceWei: bigint;
    antiRugMaxGasPriceWei: bigint;
    /**
     * Plan 24-12 Task 6 (AUD-TX-016, OD-55, D-17): the tip schedule of a send through the chain strategy, in
     * wei, from <PREFIX>_PRIORITY_FEE_FLOOR_GWEI (the first attempt's tip) and
     * <PREFIX>_PRIORITY_FEE_STEP_GWEI (added per retry): attempt n bids at least floor + n x step.
     */
    priorityFeeStepWei: bigint;
    priorityFeeFloorWei: bigint;
}

/** A template's gas settings: the ceilings and the tip schedule come from the environment (buildChainRegistry). */
export type GasTemplate = Omit<GasConfig, 'maxGasPriceWei' | 'antiRugMaxGasPriceWei' | 'priorityFeeStepWei' | 'priorityFeeFloorWei'>;

export interface ChainConfig {
    chainId: number;
    name: string; // 'eth', 'bsc', 'base', 'arb'
    displayName: string; // '[ETH]', '[BSC]', '[BASE]', '[ARB]'
    enabled: boolean;
    nativeCurrency: string; // 'ETH', 'BNB', 'ETH', 'ETH'
    wethAddress: string;
    httpRpcUrl: string;
    wsRpcUrl: string | null;
    dexes: DexConfig[];
    mevStrategy: MevStrategyType;
    mevConfig: Record<string, string>;
    safetyApis: SafetyApiConfig;
    // Plan 18-06 HONEY-05: per-chain HoneypotChecker contract config
    // (deployedAddress + dispatch method + tax-threshold bps).
    // Plan 18-02 introduced this as an optional declaration-merge augmentation
    // in src/utils/honeypot/index.ts; plan 18-06 promotes the field to a
    // required member on the source-of-truth interface so downstream code
    // can read ctx.chain.honeypotChecker.{deployedAddress, method,
    // maxBuyTaxBps, maxSellTaxBps} without optional chaining.
    honeypotChecker: HoneypotCheckerConfig;
    // Plan 19-02 (Phase 19 anti-rug runtime monitoring): per-chain anti-rug
    // tuning fields + hardcoded + env-overlay locker allowlists. Required
    // field per the must_haves contract; defaults supplied by CHAIN_TEMPLATES
    // with per-chain env overrides validated fail-loud.
    antiRug: AntiRugConfig;
    gas: GasConfig;
    snipeAmount: string;
    // Phase 20 / Plan 20-02 / D-BALANCE-FLOOR + D-GAS-BUFFER: per-chain native-units
    // gas buffer used in the preflight wallet-balance floor formula
    // floor = parseEther(snipeAmount) × MAX_OPEN_POSITIONS + parseEther(gasBuffer).
    // Operator override via <CHAIN>_GAS_BUFFER; default from CHAIN_TEMPLATES.
    gasBuffer: string;
    // Phase 20 / Plan 20-02 / OPS-LIVE-03: tolerance window for RPC block-tip
    // staleness in seconds. preflight FATAL when (now - block.timestamp) > this.
    // ~5× chain block-time per RESEARCH Open Question 4; env override via
    // <CHAIN>_BLOCK_AGE_TOLERANCE_SEC.
    blockAgeToleranceSec: number;
    // Phase 24 plan 24-05 (AUD-TX-012, OD-54, D-04): <PREFIX>_CONFIRM_DEPTH (default 3) and the
    // template block time; a reported inclusion is re-checked at this depth (src/utils/txManager.ts).
    confirmDepth: number;
    // Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): <PREFIX>_FACTORY_RESCAN_BLOCKS, the blocks behind
    // the head each factory HTTP poll re-reads (ETH 3, BSC 12, Base 18, Arbitrum 144; 0 = off).
    factoryRescanBlocks: number;
    blockTimeMs: number;
    maxCapital: string;
    explorerUrl: string;
    minLiquidityThreshold: string;
}

export interface ChainContext {
    chain: ChainConfig;
    httpProvider: JsonRpcProvider;
    /**
     * The chain's current WebSocket provider (null when no WebSocket URL is configured). In a
     * context from createChainContext it is a getter for the chain WebSocket owner's current
     * provider (Phase 24 plan 24-07, D-38): only the owner (src/utils/provider.ts ChainWsOwner)
     * replaces it, on a reconnect, so a reader never caches it.
     */
    readonly wsProvider: WebSocketProvider | null;
    /** The chain's WebSocket owner (createChainContext; absent in hand-built contexts). */
    readonly wsOwner?: ChainWsOwner | null;
    wallet: Wallet;
    log: pino.Logger;
}

// ---------------------------------------------------------------------------
// Static chain templates (contract addresses + defaults are hardcoded per D-02)
// ---------------------------------------------------------------------------

export interface ChainTemplate {
    chainId: number;
    name: string;
    displayName: string;
    nativeCurrency: string;
    wethAddress: string;
    dexes: DexConfig[];
    mevStrategy: MevStrategyType;
    staticMevConfig: Record<string, string>;
    safetyApis: SafetyApiConfig;
    gas: GasTemplate;
    explorerUrl: string;
    envPrefix: string;
    defaultSnipeAmount: string;
    defaultMaxCapital: string;
    defaultMinLiquidityThreshold: string;
    httpRpcEnv: string;
    wsRpcEnv: string;
    // Plan 18-06: per-chain HoneypotChecker defaults. The deployed contract
    // address is supplied at runtime via <PREFIX>_HONEYPOT_CHECKER_ADDRESS,
    // falling back to the literal `defaultHoneypotCheckerAddress` committed
    // here (iter-2 Blocker #3 — canonical source-of-truth lives in the
    // source file; env var is an operator OVERRIDE for hot-patching).
    // `null` until the chain's contract is deployed (plans 18-07/18-08).
    honeypotMethod: 'on-chain-contract' | 'eth_simulateV1';
    defaultMaxBuyTaxBps: number;
    defaultMaxSellTaxBps: number;
    defaultHoneypotCheckerAddress: string | null;
    // Plan 19-02: per-chain anti-rug defaults. ETH has a distinct
    // backfillCapBlocks default (10, Alchemy free-tier safe per
    // 19-RESEARCH.md CRITICAL #1); BSC/BASE/ARB default to 500.
    // All other defaults are uniform across chains.
    defaultAntiRugLpRemovalPct: number;
    defaultAntiRugConfirmBlocks: number;
    defaultAntiRugCircuitBreakerTriggers: number;
    defaultAntiRugCircuitBreakerWindowHours: number;
    defaultAntiRugGasMultiplier: number;
    defaultAntiRugBackfillCapBlocks: number;
    defaultAntiRugMaxBackfillBlocks: number;
    /** Plan 24-19 Task 2 (AUD-ANTIRUG-004): blocks a failed anti-rug escape is retried for (300 s). */
    defaultAntiRugRetryBlocks: number;
    // Phase 20 / Plan 20-02 / D-GAS-BUFFER: per-chain native-units default for
    // the preflight wallet-balance floor. Operator override via <CHAIN>_GAS_BUFFER
    // (string, native units). Defaults: ETH 0.005, BSC 0.003, Base 0.0005, Arb 0.0005.
    defaultGasBuffer: string;
    // Phase 20 / Plan 20-02 / OPS-LIVE-03: per-chain RPC block-age tolerance default
    // in seconds. Operator override via <CHAIN>_BLOCK_AGE_TOLERANCE_SEC. Defaults
    // (~5× chain block-time per RESEARCH Open Question 4): ETH 300, BSC 60, Base 30, Arb 30.
    defaultBlockAgeToleranceSec: number;
    // Phase 24 plan 24-05 (AUD-TX-012): the chain's block time (ms), a code constant: ETH 12000,
    // BSC 3000, Base 2000, Arbitrum 250. The inclusion re-check polls the head once per block time.
    blockTimeMs: number;
}

// ---------------------------------------------------------------------------
// Type guards for DexConfig discriminated union
// ---------------------------------------------------------------------------

export function isDexV2(dex: DexConfig): dex is DexConfigV2 {
    return dex.dexType === 'v2';
}

export function isDexV3(dex: DexConfig): dex is DexConfigV3 {
    return dex.dexType === 'v3';
}
