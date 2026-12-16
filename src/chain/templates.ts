import { NATIVE_CURRENCY_BY_CHAIN } from './nativeCurrency.ts';
import type { ChainTemplate } from './types.ts';

// Exported for test/integration/honeypotDeploy.*.test.ts (plan 18-07/18-08) so
// the integration tests can read the canonical literal address without going
// through buildChainRegistry() (which requires ENABLED_CHAINS / FLASHBOTS_AUTH_KEY
// / etc. validation to fire).
export const CHAIN_TEMPLATES: Record<string, ChainTemplate> = {
    eth: {
        chainId: 1,
        name: 'eth',
        displayName: '[ETH]',
        nativeCurrency: NATIVE_CURRENCY_BY_CHAIN.eth,
        wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        dexes: [
            {
                dexType: 'v2',
                name: 'uniswap-v2',
                factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
                routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
            },
            {
                dexType: 'v2',
                name: 'sushiswap-v2',
                factoryAddress: '0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac',
                routerAddress: '0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F',
            },
            {
                dexType: 'v3',
                name: 'uniswap-v3',
                factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
                swapRouterAddress: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
                quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
            },
        ],
        mevStrategy: 'flashbots',
        staticMevConfig: { relayUrl: 'https://relay.flashbots.net', network: 'mainnet' },
        safetyApis: { honeypot: 'honeypot.is', liquidityLock: 'unicrypt', tokenSecurity: 'goplus' },
        gas: { type: 'eip1559', multiplier: 1.2, maxGasLimit: 300_000n },
        explorerUrl: 'https://etherscan.io',
        envPrefix: 'ETH',
        defaultSnipeAmount: '0.01',
        defaultMaxCapital: '1.0',
        defaultMinLiquidityThreshold: '0.5',
        httpRpcEnv: 'ETH_RPC_URL',
        wsRpcEnv: 'ETH_WS_URL',
        honeypotMethod: 'on-chain-contract',
        defaultMaxBuyTaxBps: 1000,
        defaultMaxSellTaxBps: 1000,
        // Plan 18-07 (HONEY-03) iter-2 Blocker #3: canonical ETH HoneypotChecker
        // address deployed via Hardhat Ignition on 2026-05-19; Etherscan-verified
        // (V2 + V3 entry points). Committed as literal default per the audit-trail
        // requirement that the source-of-truth lives in the source file; the
        // ETH_HONEYPOT_CHECKER_ADDRESS env var remains as an operator override
        // for hot-patching without redeploy. See
        // .planning/milestones/v6.17-honeypot-checker-audit.md §HONEY-03.
        defaultHoneypotCheckerAddress: '0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD',
        // Plan 19-02 anti-rug defaults for ETH. backfillCapBlocks=10 is the
        // Alchemy free-tier safe value per 19-RESEARCH.md CRITICAL #1.
        defaultAntiRugLpRemovalPct: 50,
        defaultAntiRugConfirmBlocks: 1,
        defaultAntiRugCircuitBreakerTriggers: 3,
        defaultAntiRugCircuitBreakerWindowHours: 1,
        defaultAntiRugGasMultiplier: 2.0,
        defaultAntiRugBackfillCapBlocks: 10,
        defaultAntiRugMaxBackfillBlocks: 7200,
        defaultAntiRugRetryBlocks: 25,
        // Phase 20 / Plan 20-02 / D-GAS-BUFFER + OPS-LIVE-03: ETH defaults.
        defaultGasBuffer: '0.005',
        defaultBlockAgeToleranceSec: 300,
        blockTimeMs: 12_000,
    },
    bsc: {
        chainId: 56,
        name: 'bsc',
        displayName: '[BSC]',
        nativeCurrency: NATIVE_CURRENCY_BY_CHAIN.bsc,
        wethAddress: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
        dexes: [
            {
                dexType: 'v2',
                name: 'pancakeswap-v2',
                factoryAddress: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73',
                routerAddress: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
            },
            {
                dexType: 'v2',
                name: 'biswap-v2',
                factoryAddress: '0x858E3312ed3A876947EA49d572A7C42DE08af7EE',
                routerAddress: '0x3a6d8cA21D1CF76F653A67577FA0D27453350dD8',
            },
            {
                dexType: 'v3',
                name: 'uniswap-v3',
                factoryAddress: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7',
                swapRouterAddress: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
                quoterAddress: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077',
            },
            {
                dexType: 'v3',
                name: 'pancakeswap-v3',
                factoryAddress: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865',
                swapRouterAddress: '0x1b81D678ffb9C0263b24A97847620C99d213eB14',
                quoterAddress: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997',
            },
        ],
        mevStrategy: 'bloxroute',
        staticMevConfig: { endpoint: 'https://api.blxrbdn.com' },
        safetyApis: { honeypot: 'goplus', liquidityLock: 'mudra', tokenSecurity: 'goplus' },
        gas: { type: 'legacy', multiplier: 1.1, maxGasLimit: 500_000n },
        explorerUrl: 'https://bscscan.com',
        envPrefix: 'BSC',
        defaultSnipeAmount: '0.05',
        defaultMaxCapital: '5.0',
        defaultMinLiquidityThreshold: '1.0',
        httpRpcEnv: 'BSC_RPC_URL',
        wsRpcEnv: 'BSC_WS_URL',
        honeypotMethod: 'on-chain-contract',
        defaultMaxBuyTaxBps: 1000,
        defaultMaxSellTaxBps: 1000,
        // Plan 18-08 (HONEY-04) will populate after 2-3 day observation window
        // from plan 18-07 closes cleanly.
        defaultHoneypotCheckerAddress: null,
        // Plan 19-02 anti-rug defaults for BSC. backfillCapBlocks=500 is the
        // conservative-safe default for public BSC RPCs / Chainstack.
        defaultAntiRugLpRemovalPct: 50,
        defaultAntiRugConfirmBlocks: 1,
        defaultAntiRugCircuitBreakerTriggers: 3,
        defaultAntiRugCircuitBreakerWindowHours: 1,
        defaultAntiRugGasMultiplier: 2.0,
        defaultAntiRugBackfillCapBlocks: 500,
        defaultAntiRugMaxBackfillBlocks: 7200,
        defaultAntiRugRetryBlocks: 100,
        // Phase 20 / Plan 20-02 / D-GAS-BUFFER + OPS-LIVE-03: BSC defaults.
        defaultGasBuffer: '0.003',
        defaultBlockAgeToleranceSec: 60,
        blockTimeMs: 3_000,
    },
    base: {
        chainId: 8453,
        name: 'base',
        displayName: '[BASE]',
        nativeCurrency: NATIVE_CURRENCY_BY_CHAIN.base,
        wethAddress: '0x4200000000000000000000000000000000000006',
        dexes: [
            {
                dexType: 'v2',
                name: 'uniswap-v2',
                factoryAddress: '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6',
                routerAddress: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
            },
            {
                dexType: 'v2',
                name: 'aerodrome',
                factoryAddress: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da',
                routerAddress: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
            },
            {
                dexType: 'v3',
                name: 'uniswap-v3',
                factoryAddress: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
                swapRouterAddress: '0x2626664c2603336E57B271c5C0b26F421741e481',
                quoterAddress: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
            },
        ],
        mevStrategy: 'passthrough',
        staticMevConfig: {},
        safetyApis: { honeypot: 'honeypot.is', liquidityLock: 'goplus', tokenSecurity: 'goplus' },
        gas: { type: 'eip1559', multiplier: 1.1, maxGasLimit: 500_000n },
        explorerUrl: 'https://basescan.org',
        envPrefix: 'BASE',
        defaultSnipeAmount: '0.005',
        defaultMaxCapital: '0.5',
        defaultMinLiquidityThreshold: '0.1',
        httpRpcEnv: 'BASE_RPC_URL',
        wsRpcEnv: 'BASE_WS_URL',
        honeypotMethod: 'on-chain-contract',
        defaultMaxBuyTaxBps: 1000,
        defaultMaxSellTaxBps: 1000,
        // Plan 18-08 (HONEY-04) will populate after 2-3 day observation window
        // from plan 18-07 closes cleanly.
        defaultHoneypotCheckerAddress: null,
        // Plan 19-02 anti-rug defaults for Base. backfillCapBlocks=500 is the
        // conservative-safe default for public Base RPCs.
        defaultAntiRugLpRemovalPct: 50,
        defaultAntiRugConfirmBlocks: 1,
        defaultAntiRugCircuitBreakerTriggers: 3,
        defaultAntiRugCircuitBreakerWindowHours: 1,
        defaultAntiRugGasMultiplier: 2.0,
        defaultAntiRugBackfillCapBlocks: 500,
        defaultAntiRugMaxBackfillBlocks: 7200,
        defaultAntiRugRetryBlocks: 150,
        // Phase 20 / Plan 20-02 / D-GAS-BUFFER + OPS-LIVE-03: Base defaults.
        defaultGasBuffer: '0.0005',
        defaultBlockAgeToleranceSec: 30,
        blockTimeMs: 2_000,
    },
    arb: {
        chainId: 42161,
        name: 'arb',
        displayName: '[ARB]',
        nativeCurrency: NATIVE_CURRENCY_BY_CHAIN.arb,
        wethAddress: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
        dexes: [
            {
                dexType: 'v2',
                name: 'uniswap-v2',
                factoryAddress: '0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9',
                routerAddress: '0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24',
            },
            {
                dexType: 'v2',
                name: 'camelot-v2',
                factoryAddress: '0x6EcCab422D763aC031210895C81787E87B43A652',
                routerAddress: '0xc873fEcbd354f5A56E00E710B90EF4201db2448d',
            },
            {
                dexType: 'v3',
                name: 'uniswap-v3',
                factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
                swapRouterAddress: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
                quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
            },
        ],
        mevStrategy: 'passthrough',
        staticMevConfig: {},
        safetyApis: { honeypot: 'goplus', liquidityLock: 'goplus', tokenSecurity: 'goplus' },
        gas: { type: 'eip1559', multiplier: 1.1, maxGasLimit: 1_000_000n },
        explorerUrl: 'https://arbiscan.io',
        envPrefix: 'ARB',
        defaultSnipeAmount: '0.005',
        defaultMaxCapital: '0.5',
        defaultMinLiquidityThreshold: '0.1',
        httpRpcEnv: 'ARB_RPC_URL',
        wsRpcEnv: 'ARB_WS_URL',
        honeypotMethod: 'on-chain-contract',
        defaultMaxBuyTaxBps: 1000,
        defaultMaxSellTaxBps: 1000,
        // Plan 18-08 (HONEY-04) will populate after 2-3 day observation window
        // from plan 18-07 closes cleanly.
        defaultHoneypotCheckerAddress: null,
        // Plan 19-02 anti-rug defaults for Arbitrum. backfillCapBlocks=500 is
        // the conservative-safe default for public Arb RPCs.
        defaultAntiRugLpRemovalPct: 50,
        defaultAntiRugConfirmBlocks: 1,
        defaultAntiRugCircuitBreakerTriggers: 3,
        defaultAntiRugCircuitBreakerWindowHours: 1,
        defaultAntiRugGasMultiplier: 2.0,
        defaultAntiRugBackfillCapBlocks: 500,
        defaultAntiRugMaxBackfillBlocks: 7200,
        defaultAntiRugRetryBlocks: 1000,
        // Phase 20 / Plan 20-02 / D-GAS-BUFFER + OPS-LIVE-03: Arb defaults.
        defaultGasBuffer: '0.0005',
        defaultBlockAgeToleranceSec: 30,
        blockTimeMs: 250,
    },
};
