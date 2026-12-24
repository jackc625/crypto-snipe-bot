import type { PreflightResult } from '../../../risk/checkResult.ts';
import { REMEDIATION_DOC } from '../common.ts';
import { readEnvText, resolveEthRpcUrl } from '../../../config/envNumber.ts';

// The literal DASHBOARD_API_KEY value shipped in .env.example:73. Must match
// byte-for-byte so the cross-env rule below FATAL-rejects a bot that boots on
// the known-default admin credential (Phase 20 live UAT gap). For a phase whose
// goal is "refuses to start in any unsafe state," a default admin key IS an
// unsafe startup state.
const DASHBOARD_API_KEY_PLACEHOLDER = 'your-secret-dashboard-api-key-here';

// ---------------------------------------------------------------------------
// Cross-variable env rules — chain-agnostic (D-VALIDATION-HOME)
// ---------------------------------------------------------------------------

export function validateCrossEnvRules(): PreflightResult[] {
    const results: PreflightResult[] = [];

    // ENABLED_CHAINS is consulted by Rule 1, Rule 2, and Rule 4 — parse once.
    const enabledChains = (readEnvText('ENABLED_CHAINS') || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

    // Rule 1: ENABLED_CHAINS includes eth ⇔ FLASHBOTS_AUTH_KEY non-empty
    // WR-08 fix: the previous predicate gated on `process.env.MEV_STRATEGY === 'flashbots'`,
    // but MEV_STRATEGY is NOT consulted anywhere in the env contract —
    // chainRegistry.ts hardcodes mev strategy per chain template (eth always
    // uses flashbots). So the prior rule was dead code; the per-chain FATAL
    // at chainRegistry.ts:948 caught it. This rewrite matches the actual
    // contract: if ENABLED_CHAINS contains eth, FLASHBOTS_AUTH_KEY must be set.
    // OD-92 (AUD-DB-050, D-19): blank text means unset in rules 1, 2 and 4, as the chain registry reads these keys.
    if (enabledChains.includes('eth') && !readEnvText('FLASHBOTS_AUTH_KEY')?.trim()) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: 'ENABLED_CHAINS includes eth (Flashbots) but FLASHBOTS_AUTH_KEY is not set',
            details: { rule: 'eth-flashbots-auth-key' },
        });
    }

    // Rule 2: ENABLED_CHAINS includes bsc ⇔ BLOXROUTE_AUTH_HEADER non-empty
    if (enabledChains.includes('bsc') && !readEnvText('BLOXROUTE_AUTH_HEADER')?.trim()) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: 'ENABLED_CHAINS includes bsc but BLOXROUTE_AUTH_HEADER is not set',
            details: { rule: 'bsc-bloxroute-auth-header' },
        });
    }

    // Rule 3: TELEGRAM_API_ID set ⇒ full 5-tuple complete
    if (readEnvText('TELEGRAM_API_ID')) {
        // OD-95 (AUD-DB-051, D-19): blank means unset here too, as the notifier and the listener read these keys.
        const tuple = ['TELEGRAM_API_HASH', 'TELEGRAM_SESSION', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
        const missing = tuple.filter((k) => !readEnvText(k)?.trim());
        if (missing.length > 0) {
            results.push({
                chain: 'global',
                check: 'cross-env-rule',
                passed: false,
                reason: `TELEGRAM_API_ID is set but the 5-tuple is incomplete: missing ${missing.join(', ')}`,
                details: { rule: 'telegram-5-tuple', missing },
            });
        }
    }

    // Rule 4: per-chain RPC URLs for enabled chains
    const rpcEnvMap: Record<string, string> = {
        eth: 'ETH_RPC_URL',
        bsc: 'BSC_RPC_URL',
        base: 'BASE_RPC_URL',
        arb: 'ARB_RPC_URL',
    };
    // Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): eth's URL is ETH_RPC_URL or its alias ALCHEMY_URL
    // (resolveEthRpcUrl, the registry's resolver), so an ALCHEMY_URL-only setup the registry accepts
    // passes here too.
    for (const chainName of enabledChains) {
        const envKey = rpcEnvMap[chainName];
        const set = chainName === 'eth' ? resolveEthRpcUrl() !== undefined : envKey !== undefined && !!readEnvText(envKey)?.trim();
        if (envKey && !set) {
            results.push({
                chain: 'global',
                check: 'cross-env-rule',
                passed: false,
                reason: `${chainName} is in ENABLED_CHAINS but ${envKey} is not set${chainName === 'eth' ? ' (nor its alias ALCHEMY_URL)' : ''}`,
                details: { rule: 'per-chain-rpc-url', chainName, envKey },
            });
        }
    }

    // Rule 5: DASHBOARD_API_KEY must not be the shipped placeholder, empty, or
    // weak (<16 chars). Phase 20 live UAT gap — config.ts already requires the
    // key be SET (presence check), but a bot that boots on the documented
    // default 'your-secret-dashboard-api-key-here' is in an unsafe startup
    // state: anyone aware of the default can pause/resume/emergency-sell a
    // live-funds bot. This is the unsafe-STATE guard (NOT a presence check),
    // homed in validateCrossEnvRules per the UAT diagnosis. Placeholder /
    // empty / too-short are mutually exclusive (if/else-if) — exactly one
    // pushed result per invocation. The failure flows through preflight()'s
    // collect-all FATAL + Telegram + remediation-pointer path (D-ALERTS).
    const dashboardApiKey = readEnvText('DASHBOARD_API_KEY');
    if (dashboardApiKey === DASHBOARD_API_KEY_PLACEHOLDER) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY is the shipped placeholder '${DASHBOARD_API_KEY_PLACEHOLDER}' — set a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'placeholder' },
        });
    } else if (!dashboardApiKey || dashboardApiKey.trim() === '') {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY is empty — set a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'empty' },
        });
    } else if (dashboardApiKey.trim().length < 16) {
        results.push({
            chain: 'global',
            check: 'cross-env-rule',
            passed: false,
            reason: `DASHBOARD_API_KEY too short (<16 chars) — use a strong random key; see ${REMEDIATION_DOC} §5`,
            details: { rule: 'dashboard-api-key', cause: 'too-short' },
        });
    }

    return results;
}
