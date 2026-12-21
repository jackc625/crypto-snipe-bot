// src/chainRegistry.ts
// Single source of truth for all chain-specific configuration (D-01).
// Maps chain names to typed ChainConfig with RPC, DEX, MEV, safety, gas settings.
export { HARDCODED_V2_ALLOWLIST, HARDCODED_V3_ALLOWLIST, buildChainRegistry, getEnabledChains } from './registry.ts';
export type { HoneypotCheckerConfig, AllowlistEntry, AntiRugConfig } from './registry.ts';
export { isDexV2, isDexV3 } from './types.ts';
export type {
    DexConfigBase,
    DexConfigV2,
    DexConfigV3,
    DexConfig,
    SafetyApiConfig,
    MevStrategyType,
    GasConfig,
    GasTemplate,
    ChainConfig,
    ChainContext,
} from './types.ts';
export { CHAIN_TEMPLATES } from './templates.ts';
export { createChainContext } from './context.ts';
