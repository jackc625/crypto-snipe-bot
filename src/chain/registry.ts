import { ethers } from 'ethers';
import { logger } from '../infra/logger.ts';
import {
    CROSS_KEY_RULES,
    enabledChainNames,
    readChainEnvNumber,
    readChainEnvSetting,
    readChainGweiWei,
    readEnvText,
    resolveEthRpcUrl,
    settingsEnv,
    type ChainPrefix,
} from '../config/envNumber.ts';
import type { HoneypotCheckerConfig } from '../safety/honeypot/types.ts';
import type { AllowlistEntry, AntiRugConfig } from '../anti-rug/types.ts';
import type { ChainConfig, ChainTemplate } from './types.ts';
import { HARDCODED_V2_ALLOWLIST, HARDCODED_V3_ALLOWLIST, mergeAllowlist } from './allowlists.ts';
import { CHAIN_TEMPLATES } from './templates.ts';

// Plan 18-06 Task 1: re-export so other modules can import HoneypotCheckerConfig
// from the chain-registry source of truth (matching the SafetyApiConfig /
// GasConfig pattern). Plan 18-02 ships the canonical declaration in
// src/utils/honeypot/types.ts; this re-export keeps a single import target.
export type { HoneypotCheckerConfig };

// Plan 19-03 Task 1: re-export AllowlistEntry + AntiRugConfig from the
// src/anti-rug/types.ts source of truth. Plan 19-02 declared these inline
// here as a forward-compat shim while src/anti-rug/ did not yet exist; Plan
// 19-03 hoists the canonical declaration into the anti-rug module and this
// file now imports the types (matching the HoneypotCheckerConfig precedent
// above). Re-export preserves all existing import sites that previously
// pulled `AllowlistEntry` / `AntiRugConfig` from `./chainRegistry` (single
// migration point + no downstream import churn).
export type { AllowlistEntry, AntiRugConfig };

const log = logger.child({ module: 'chainRegistry' });

// Plan 19-03 imports these for the startup-time getCode() check + the
// allowlist-merge logic. Re-export for downstream module consumption.
export { HARDCODED_V2_ALLOWLIST, HARDCODED_V3_ALLOWLIST };

// Valid chain names for validation
const VALID_CHAIN_NAMES = Object.keys(CHAIN_TEMPLATES);

/**
 * Phase 24 plan 24-09 Task 1 (AUD-DB-001, D-20): the spec table's per-chain default must be the
 * template's own default (one default per key). A mismatch is a programming error, never an
 * operator value problem, so it throws a plain Error naming both.
 */
function assertTemplateDefault(prefix: ChainPrefix, suffix: string, specDefault: number, templateDefault: string | number): void {
    if (Number(templateDefault) !== specDefault) {
        throw new Error(
            `chainRegistry: ${prefix}_${suffix} template default ${String(templateDefault)} differs from the parser's default ${specDefault} (src/utils/envNumber.ts CHAIN_ENV_NUMBER_SPECS)`,
        );
    }
}

/** A native amount as text: the operator's accepted text, else the template's default text. */
function chainText(prefix: ChainPrefix, suffix: string, templateDefault: string): string {
    const r = readChainEnvSetting(prefix, suffix);
    if (r.text !== null) return r.text;
    assertTemplateDefault(prefix, suffix, r.value, templateDefault);
    return templateDefault;
}

/** A per-chain number read through the parser, its default checked against the template's. */
function chainDefaultChecked(prefix: ChainPrefix, suffix: string, templateDefault: number): number {
    const r = readChainEnvSetting(prefix, suffix);
    if (r.text === null) assertTemplateDefault(prefix, suffix, r.value, templateDefault);
    return r.value;
}

function readAntiRugAllowlistExtras(
    chainName: string,
    template: ChainTemplate,
): { antiRugAllowlistExtraV2: AllowlistEntry[]; antiRugAllowlistExtraV3: AllowlistEntry[] } {
    // Operator allowlist overlay: comma-separated checksummed addresses.
    // Each entry validated via ethers.getAddress (FATAL on invalid checksum
    // per T-19-02-02 mitigation).
    //
    // WR-08: now supports per-pool-type env vars in addition to the
    // unified ALLOWLIST_EXTRA. V2 and V3 lockers are different categories
    // (TeamFinance V2 vs TeamFinance V3 NFT vault); placing a V2-only
    // locker in the V3 allowlist (or vice versa) bypasses the per-pool-
    // type lockerName check. The new explicit vars:
    //   - <CHAIN>_ANTIRUG_ALLOWLIST_EXTRA_V2 — V2-only addresses
    //   - <CHAIN>_ANTIRUG_ALLOWLIST_EXTRA_V3 — V3-only addresses
    //   - <CHAIN>_ANTIRUG_ALLOWLIST_EXTRA   — DEPRECATED, applied to BOTH
    //     V2 and V3 (kept for backward compatibility; a deprecation warn
    //     is logged at startup when set).
    const parseAllowlistExtra = (envKey: string): AllowlistEntry[] => {
        const raw = readEnvText(envKey) ?? '';
        if (raw.trim().length === 0) return [];
        const out: AllowlistEntry[] = [];
        const tokens = raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        for (const tok of tokens) {
            try {
                const checksummed = ethers.getAddress(tok);
                out.push({
                    address: checksummed,
                    lockerName: 'Operator overlay',
                    provenance: 'env-overlay',
                });
            } catch (err) {
                log.fatal(
                    {
                        chain: chainName,
                        key: envKey,
                        badAddress: tok,
                        err: (err as Error).message,
                    },
                    'Anti-rug allowlist-extra contains invalid address (checksum fail)',
                );
                process.exit(1);
            }
        }
        return out;
    };

    const antiRugAllowlistExtraUnified = parseAllowlistExtra(`${template.envPrefix}_ANTIRUG_ALLOWLIST_EXTRA`);
    if (antiRugAllowlistExtraUnified.length > 0) {
        log.warn(
            {
                chain: chainName,
                key: `${template.envPrefix}_ANTIRUG_ALLOWLIST_EXTRA`,
                entryCount: antiRugAllowlistExtraUnified.length,
                op: 'antirug.allowlist.deprecated-unified-extra',
            },
            'Anti-rug ALLOWLIST_EXTRA (unified V2+V3) is DEPRECATED — prefer per-pool-type ALLOWLIST_EXTRA_V2 / ALLOWLIST_EXTRA_V3 to avoid placing V2 lockers in the V3 allowlist (or vice versa)',
        );
    }

    const antiRugAllowlistExtraV2 = [...antiRugAllowlistExtraUnified, ...parseAllowlistExtra(`${template.envPrefix}_ANTIRUG_ALLOWLIST_EXTRA_V2`)];
    const antiRugAllowlistExtraV3 = [...antiRugAllowlistExtraUnified, ...parseAllowlistExtra(`${template.envPrefix}_ANTIRUG_ALLOWLIST_EXTRA_V3`)];
    return { antiRugAllowlistExtraV2, antiRugAllowlistExtraV3 };
}

function refuseIncompleteEnabledChain(chainName: string, template: ChainTemplate, resolvedHttpRpcUrl: string, honeypotCheckerAddress: string | null): void {
    if (!resolvedHttpRpcUrl) {
        log.fatal({ chain: chainName, envVar: template.httpRpcEnv }, 'Missing HTTP RPC URL for enabled chain');
        process.exit(1);
    }

    // MEV auth validation (OD-92: blank text means unset)
    if (template.mevStrategy === 'flashbots' && !readEnvText('FLASHBOTS_AUTH_KEY')?.trim()) {
        log.fatal({ chain: chainName }, 'Missing FLASHBOTS_AUTH_KEY for Flashbots-enabled chain');
        process.exit(1);
    }
    if (template.mevStrategy === 'bloxroute' && !readEnvText('BLOXROUTE_AUTH_HEADER')?.trim()) {
        log.fatal({ chain: chainName }, 'Missing BLOXROUTE_AUTH_HEADER for bloXroute-enabled chain');
        process.exit(1);
    }

    // Plan 18-CR-01 fix-along: an enabled chain using `on-chain-contract`
    // honeypot method MUST have a deployedAddress (either the literal in
    // CHAIN_TEMPLATES.{chain}.defaultHoneypotCheckerAddress, or the env
    // override <PREFIX>_HONEYPOT_CHECKER_ADDRESS). Without it, the
    // dispatcher returns verdict='unknown' (no-deployed-address) and the
    // bot.ts gate at src/bot.ts:233 / :460 hard-blocks every snipe on
    // this chain because verdict !== 'safe'. This is technically
    // fail-closed (correct) but is silently misleading — the operator
    // sees "Honeypot gate blocked" alerts on every token and may not
    // realize the gate cannot run at all on this chain. Fail loud at
    // boot instead, so the operator knows to deploy the checker (plan
    // 18-08 for BSC/Base/Arb) or explicitly set the env override.
    if (template.honeypotMethod === 'on-chain-contract' && !honeypotCheckerAddress) {
        log.fatal(
            { chain: chainName, envVar: `${template.envPrefix}_HONEYPOT_CHECKER_ADDRESS` },
            'HoneypotChecker not deployed for enabled chain — set env var or wait for plan 18-08 deploy',
        );
        process.exit(1);
    }
}

// ---------------------------------------------------------------------------
// Registry builder
// ---------------------------------------------------------------------------

/**
 * Build the chain registry from environment variables and static chain templates.
 * Reads ENABLED_CHAINS, per-chain RPC URLs, capital settings, and MEV auth keys.
 * Validates that all required env vars are set for enabled chains.
 */
export function buildChainRegistry(): Map<string, ChainConfig> {
    const enabledRaw = enabledChainNames(settingsEnv());

    // Validate chain names
    for (const name of enabledRaw) {
        if (!VALID_CHAIN_NAMES.includes(name)) {
            log.fatal({ chain: name, validChains: VALID_CHAIN_NAMES }, 'Unknown chain name in ENABLED_CHAINS');
            process.exit(1);
        }
    }

    const registry = new Map<string, ChainConfig>();
    // Plan 24-12 Task 5 (AUD-TX-019, D-17): every cross-key rule message of every chain, refused together.
    const crossKeyMessages: string[] = [];

    for (const chainName of VALID_CHAIN_NAMES) {
        // Plan 28-13: read by name (VALID_CHAIN_NAMES is CHAIN_TEMPLATES' keys, so it is always set), so the
        // env-read scan (test/unit/envExampleReadSync.test.ts) resolves the template's env keys.
        const template = CHAIN_TEMPLATES[chainName];
        if (template === undefined) throw new Error(`chain registry: no template for ${chainName}`);
        const isEnabled = enabledRaw.includes(chainName);

        // Read per-chain env vars
        // OD-90, OD-92 (AUD-DB-049, AUD-DB-050, D-19): blank text means unset here too, as the settings schema reads it.
        const httpRpcUrl = readEnvText(template.httpRpcEnv)?.trim() || '';
        const wsRpcUrl = readEnvText(template.wsRpcEnv)?.trim() || null;
        // Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every per-chain risk and config
        // number goes through the one strict parser (src/utils/envNumber.ts CHAIN_ENV_NUMBER_SPECS).
        // Unset or empty means the template default (unchanged); a malformed or out-of-range value
        // throws EnvNumberError naming the key, so the boot refuses (the start's escalation reports
        // it) instead of running with an amount or a cap no comparison can enforce. The native
        // amounts stay text (parseEther reads them): the operator's text once the parser accepted it,
        // else the template's own default text.
        const prefix = template.envPrefix as ChainPrefix;
        const snipeAmount = chainText(prefix, 'SNIPE_AMOUNT', template.defaultSnipeAmount);
        const maxCapital = chainText(prefix, 'MAX_CAPITAL', template.defaultMaxCapital);
        const minLiquidityThreshold = chainText(prefix, 'MIN_LIQUIDITY', template.defaultMinLiquidityThreshold);

        // Phase 20 / Plan 20-02 / D-GAS-BUFFER: env overlay for native-units gas
        // buffer (consumed by preflight + mid-run wallet floor formula).
        const gasBuffer = chainText(prefix, 'GAS_BUFFER', template.defaultGasBuffer);

        // Phase 20 / Plan 20-02 / OPS-LIVE-03: env overlay for RPC block-age tolerance, positive and
        // finite (plan 24-09: through the parser, which also refuses Infinity and `300s`).
        const blockAgeToleranceSec = chainDefaultChecked(prefix, 'BLOCK_AGE_TOLERANCE_SEC', template.defaultBlockAgeToleranceSec);

        // Plan 18-06 HONEY-05: per-chain HoneypotChecker overlay.
        //   <PREFIX>_HONEYPOT_CHECKER_ADDRESS — operator OVERRIDE for the
        //     literal `defaultHoneypotCheckerAddress` committed in
        //     CHAIN_TEMPLATES (plan 18-07 iter-2 Blocker #3 — canonical
        //     source-of-truth lives in the source file).
        //   Falls back to template default when unset or blank (OD-90); null when neither is set
        //     (dispatch layer returns verdict='unknown' per D-UNKNOWN-POLICY).
        //   <PREFIX>_MAX_BUY_TAX_BPS, <PREFIX>_MAX_SELL_TAX_BPS — fail-loud
        //     validated as whole bps in [0, 10000] (plan 24-09: through the parser,
        //     so `10.5` or `500bps` is refused, never read as 10 or 500). Default
        //     1000 (10%) per D-TAX-THRESHOLDS.
        const honeypotCheckerAddress = readEnvText(`${template.envPrefix}_HONEYPOT_CHECKER_ADDRESS`)?.trim() || template.defaultHoneypotCheckerAddress;
        const maxBuyTaxBps = chainDefaultChecked(prefix, 'MAX_BUY_TAX_BPS', template.defaultMaxBuyTaxBps);
        const maxSellTaxBps = chainDefaultChecked(prefix, 'MAX_SELL_TAX_BPS', template.defaultMaxSellTaxBps);

        // -------------------------------------------------------------------
        // Plan 19-02: per-chain anti-rug env overlay + fail-loud validation
        // Pattern mirrors chainRegistry.ts:376-389 (Phase 18 max-buy-tax-bps
        // validator). Invalid env values FATAL-exit per T-19-02-04 mitigation.
        // -------------------------------------------------------------------
        const antiRugLiveExecuteRaw = readEnvText(`${template.envPrefix}_ANTIRUG_LIVE_EXECUTE`);
        // Strict 'true' match per D-LIVE-PER-CHAIN safety; any non-exact-'true'
        // string (including 'TRUE', '1', undefined) yields false → dry-run.
        const antiRugLiveExecute = antiRugLiveExecuteRaw === 'true';

        // Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22): every anti-rug number through
        // the one strict parser (src/utils/envNumber.ts CHAIN_ENV_NUMBER_SPECS). Unset or empty means the
        // template default (was: `??` kept '' and Number('') made it 0); `abc`, `1e3`, a fraction where
        // a whole number is needed, and an out-of-range value (GAS_MULTIPLIER above 5, LP_REMOVAL_PCT 0,
        // CONFIRM_BLOCKS 0) throw EnvNumberError naming the key, so the boot refuses (was: FATAL +
        // process.exit for some values, silent acceptance for others). Live/dry-run is not touched.
        const antiRugLpRemovalPct = chainDefaultChecked(prefix, 'ANTIRUG_LP_REMOVAL_PCT', template.defaultAntiRugLpRemovalPct);
        const antiRugConfirmBlocks = chainDefaultChecked(prefix, 'ANTIRUG_CONFIRM_BLOCKS', template.defaultAntiRugConfirmBlocks);
        const antiRugCBTriggers = chainDefaultChecked(prefix, 'ANTIRUG_CIRCUIT_BREAKER_TRIGGERS', template.defaultAntiRugCircuitBreakerTriggers);
        const antiRugCBWindowHours = chainDefaultChecked(prefix, 'ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS', template.defaultAntiRugCircuitBreakerWindowHours);
        const antiRugGasMultiplier = chainDefaultChecked(prefix, 'ANTIRUG_GAS_MULTIPLIER', template.defaultAntiRugGasMultiplier);
        const antiRugBackfillCapBlocks = chainDefaultChecked(prefix, 'ANTIRUG_BACKFILL_CAP_BLOCKS', template.defaultAntiRugBackfillCapBlocks);
        const antiRugMaxBackfillBlocks = chainDefaultChecked(prefix, 'ANTIRUG_MAX_BACKFILL_BLOCKS', template.defaultAntiRugMaxBackfillBlocks);
        const antiRugRetryBlocks = chainDefaultChecked(prefix, 'ANTIRUG_RETRY_BLOCKS', template.defaultAntiRugRetryBlocks);
        // Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17): the total gas-price ceilings (wei, exact), and the
        // cross-key rules of this prefix (the anti-rug ceiling at least 1.125 x the routine one).
        const maxGasPriceWei = readChainGweiWei(prefix, 'MAX_GAS_PRICE_GWEI');
        const antiRugMaxGasPriceWei = readChainGweiWei(prefix, 'ANTIRUG_MAX_GAS_PRICE_GWEI');
        // Plan 24-12 Task 6 (AUD-TX-016, OD-55, D-17): this chain's tip floor and per-retry step (wei, exact).
        const priorityFeeStepWei = readChainGweiWei(prefix, 'PRIORITY_FEE_STEP_GWEI');
        const priorityFeeFloorWei = readChainGweiWei(prefix, 'PRIORITY_FEE_FLOOR_GWEI');
        for (const rule of CROSS_KEY_RULES) {
            const message = rule.check(settingsEnv(), prefix);
            if (message !== null) crossKeyMessages.push(message);
        }
        // The one cross-key rule the registry enforced, kept: the backfill ceiling is at least one chunk.
        if (antiRugMaxBackfillBlocks < antiRugBackfillCapBlocks) {
            throw new Error(
                `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS (${antiRugMaxBackfillBlocks}) must be at least ${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS (${antiRugBackfillCapBlocks}): the backfill ceiling must hold one getLogs chunk`,
            );
        }

        const { antiRugAllowlistExtraV2, antiRugAllowlistExtraV3 } = readAntiRugAllowlistExtras(chainName, template);

        // Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): eth's URL comes from the one resolver:
        // ETH_RPC_URL, or its alias ALCHEMY_URL when ETH_RPC_URL is unset or blank.
        const resolvedHttpRpcUrl = chainName === 'eth' ? (resolveEthRpcUrl() ?? '') : httpRpcUrl;

        // Validate required env vars for enabled chains
        if (isEnabled) {
            refuseIncompleteEnabledChain(chainName, template, resolvedHttpRpcUrl, honeypotCheckerAddress);
        }

        // Build MEV config with dynamic auth keys
        const mevConfig: Record<string, string> = { ...template.staticMevConfig };
        const flashbotsAuthKey = template.mevStrategy === 'flashbots' ? readEnvText('FLASHBOTS_AUTH_KEY')?.trim() : undefined;
        if (flashbotsAuthKey) mevConfig.authKey = flashbotsAuthKey;
        const bloxrouteAuthHeader = template.mevStrategy === 'bloxroute' ? readEnvText('BLOXROUTE_AUTH_HEADER')?.trim() : undefined;
        if (bloxrouteAuthHeader) mevConfig.authHeader = bloxrouteAuthHeader;

        const chainConfig: ChainConfig = {
            chainId: template.chainId,
            name: template.name,
            displayName: template.displayName,
            enabled: isEnabled,
            nativeCurrency: template.nativeCurrency,
            wethAddress: template.wethAddress,
            httpRpcUrl: resolvedHttpRpcUrl,
            wsRpcUrl: wsRpcUrl || null,
            dexes: template.dexes,
            mevStrategy: template.mevStrategy,
            mevConfig,
            safetyApis: template.safetyApis,
            honeypotChecker: {
                deployedAddress: honeypotCheckerAddress,
                method: template.honeypotMethod,
                maxBuyTaxBps,
                maxSellTaxBps,
            },
            antiRug: {
                liveExecute: antiRugLiveExecute,
                lpRemovalPct: antiRugLpRemovalPct,
                confirmBlocks: antiRugConfirmBlocks,
                circuitBreakerTriggers: antiRugCBTriggers,
                circuitBreakerWindowHours: antiRugCBWindowHours,
                gasMultiplier: antiRugGasMultiplier,
                backfillCapBlocks: antiRugBackfillCapBlocks,
                maxBackfillBlocks: antiRugMaxBackfillBlocks,
                retryBlocks: antiRugRetryBlocks,
                // WR-08: per-pool-type allowlist extras feed only their
                // matching list. The deprecated unified ALLOWLIST_EXTRA
                // contributes to BOTH (preserved for backward compat).
                allowlistV2: mergeAllowlist(HARDCODED_V2_ALLOWLIST[chainName] ?? [], antiRugAllowlistExtraV2),
                allowlistV3: mergeAllowlist(HARDCODED_V3_ALLOWLIST[chainName] ?? [], antiRugAllowlistExtraV3),
            },
            gas: { ...template.gas, maxGasPriceWei, antiRugMaxGasPriceWei, priorityFeeStepWei, priorityFeeFloorWei },
            snipeAmount,
            // Phase 20 / Plan 20-02 — wired into ChainConfig for preflight + mid-run.
            gasBuffer,
            blockAgeToleranceSec,
            confirmDepth: readChainEnvNumber(template.envPrefix as ChainPrefix, 'CONFIRM_DEPTH'),
            factoryRescanBlocks: readChainEnvNumber(template.envPrefix as ChainPrefix, 'FACTORY_RESCAN_BLOCKS'),
            blockTimeMs: template.blockTimeMs,
            maxCapital,
            explorerUrl: template.explorerUrl,
            minLiquidityThreshold,
        };

        registry.set(chainName, chainConfig);
    }

    // Plan 24-12 Task 5 (AUD-TX-019, D-17): the boot refuses, before any provider, wallet or listener
    // exists (startMultiChainBot builds the registry first), on every cross-key message at once.
    if (crossKeyMessages.length > 0) {
        throw new Error(`chainRegistry: the gas-price ceilings are inconsistent: ${crossKeyMessages.join('; ')}`);
    }

    const enabledChains = [...registry.values()].filter((c) => c.enabled);
    log.info({ enabledChains: enabledChains.map((c) => c.name), totalChains: registry.size }, 'Chain registry built');

    return registry;
}

// ---------------------------------------------------------------------------
// Convenience accessors
// ---------------------------------------------------------------------------

/**
 * Return array of ChainConfig where enabled === true.
 */
export function getEnabledChains(registry: Map<string, ChainConfig>): ChainConfig[] {
    return [...registry.values()].filter((c) => c.enabled);
}
