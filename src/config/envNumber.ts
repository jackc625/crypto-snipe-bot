// src/utils/envNumber.ts
//
// Phase 24 plan 24-02 Task 9 (CAP-06 groundwork; rulings D-19, D-20, D-22): the ONE strict parser for
// numeric settings, and the one spec table it reads. No consumer yet: the fixing plans move each key
// to it in the behavior commit of the finding it fixes (24-09 moves the risk, config, exit and
// anti-rug keys, and SIGINT_GRACE_MS in src/bot.ts), so this module changes no bot behavior.
//
// Why a separate module (not src/config.ts): config.ts reads the environment at import and is
// imported by modules the dashboard routes and preflight already load; this module has no
// import-time side effects and no imports at all, so any consumer can import it without changing
// load order.
//
// Rules (24-FIX-PROTOCOL.md section 6):
//   - undefined, '' and whitespace-only mean the documented default (D-19: empty = unset).
//   - anything else must match the WHOLE trimmed string as a decimal number (integer-only for an
//     integer spec): `abc`, `ten`, `10abc`, `NaN`, `Infinity`, `60s`, `1e3`, `0x10` are refused,
//     never read as a prefix and never replaced by the default (the fail-open shape of
//     parseInt(raw || 'default') this replaces).
//   - a value outside [min, max], or 0 where allowZero is false, is refused.
//   - a refusal throws EnvNumberError (code ENV_NUMBER_INVALID) naming the key, the value and the
//     allowed range, so boot can refuse with a message the operator can act on.
//   - an optional key with no numeric default (default: null, for example MAX_POSITION_SIZE: unset
//     means "no extra cap") is read with readOptionalEnvNumber, which returns null when unset; it
//     never invents a default (D-20), and a malformed value still throws.
// There is no lenient mode and no switch that restores the old parsing (AC-69).
//
// Every key in these tables must appear in .env.example with its default and a one-line
// description (AC-62; test/unit/envExampleSpecs.test.ts enforces it), and in test/.env.test
// (test/unit/rails/envExampleSync.test.ts keeps the two key sets equal).

import { type EnvNumberSpec, CHAIN_PREFIXES, isSecretSettingName } from './schema/base.ts';
import { ENV_NUMBER_SPECS, missingRequiredKeys } from './envSpecs.ts';
import { ENV_RULE_KEYS, envRuleProblems } from './envRules.ts';
import { CHAIN_ENV_NUMBER_SPECS } from './chainEnvSpecs.ts';
import { EnvNumberError, readEnvNumber, readOptionalEnvNumber, readChainEnvSetting } from './envParse.ts';
import { isUnset } from './envRead.ts';
import { CROSS_KEY_RULES, type GlobalCrossKeyRule, EnvCrossKeyError, GLOBAL_CROSS_KEY_RULES, globalCrossKeyProblems } from './crossKeyRules.ts';
import { backfillCeilingProblem, trailingRangeProblem } from './schema/rules.ts';
import { envRequiredMessage, ethRpcAliasConflictMessage, refusalText } from './errors.ts';
import { SCHEMA_ENTRIES, settingField } from './schema.ts';
export { CHAIN_PREFIXES, ROUTINE_SLIPPAGE_PERCENT, enabledChainNames, isSecretSettingName, parsePartialSellTargets } from './schema/base.ts';
export type { EnvNumberSpec, ChainEnvNumberSpec, ChainPrefix, PartialTier } from './schema/base.ts';
export { ENV_NUMBER_SPECS, REQUIRED_SETTINGS, invalidSettings, missingRequiredSettings } from './envSpecs.ts';
export { trailingRangeProblem } from './schema/rules.ts';
export { ENV_RULE_KEYS, EnvRuleError, envRuleProblems, assertEnvRules, readTelegramAllowMode } from './envRules.ts';
export { telegramListenerConfigured } from './schema/telegram.ts';
export type { TelegramAllowMode } from './schema/telegram.ts';
export type { EnvRuleKey } from './schema/base.ts';
export { CHAIN_ENV_NUMBER_SPECS } from './chainEnvSpecs.ts';
export { EnvNumberError, readEnvNumber, readOptionalEnvNumber, readChainEnvNumber, readChainEnvSetting, readChainGweiWei } from './envParse.ts';
export { CROSS_KEY_RULES, crossKeyProblems } from './crossKeyRules.ts';
export type { GlobalCrossKeyRule } from './crossKeyRules.ts';
// Phase 27 plan 27-16 (QUAL-04, AC-26): the raw-text readers; every module outside src/config/ reads its settings through this surface.
export { readEnvText, readTextAssumedSet, isVitest, settingsEnv, resolveEthRpcUrl } from './envRead.ts';

/**
 * Plan 24-09 Task 1 (AUD-DB-001, D-19, D-20): reads every key of ENV_NUMBER_SPECS once, so the boot
 * refuses a malformed or out-of-range value of a key that is otherwise read only later (at a buy,
 * an exit or a timer) instead of failing that operation. Throws the first EnvNumberError. The
 * per-chain keys are read by buildChainRegistry for every chain at its own boot step.
 * Plan 24-23 Task 4 (AUD-DB-028): then every GLOBAL_CROSS_KEY_RULES entry; the first failing one
 * throws EnvCrossKeyError naming its keys. The rules read the shipped table's keys, so they run only
 * with it (a caller's own spec table runs none).
 */
export function assertEnvNumbers(
    env: NodeJS.ProcessEnv = process.env,
    specs: Readonly<Record<string, EnvNumberSpec>> = ENV_NUMBER_SPECS,
    rules: ReadonlyArray<GlobalCrossKeyRule> = specs === ENV_NUMBER_SPECS ? GLOBAL_CROSS_KEY_RULES : [],
): void {
    for (const [key, spec] of Object.entries(specs)) {
        if (spec.default === null) readOptionalEnvNumber(key, env, specs);
        else readEnvNumber(key, env, specs);
    }
    const [first] = globalCrossKeyProblems(env, rules);
    if (first !== undefined) throw new EnvCrossKeyError(first.keys, first.message);
}

// ---------------------------------------------------------------------------
// Every settings problem at once, for the preflight settings stage (plan 24-14 Task 3, AC-61;
// D-10, D-17, D-19; OD-16, OD-55, OD-25)
// ---------------------------------------------------------------------------

/**
 * Keys a Phase 24 fix deleted with no alias (AC-69): preflight warns when the operator's .env still
 * sets one, naming what replaced it. A warning, not a failure: the bot reads none of them.
 */
const DELETED_ENV_KEYS: ReadonlyArray<{ key: string; replacedBy: string; ruling: string }> = Object.freeze([
    Object.freeze({ key: 'MEV_MAX_PRIORITY_FEE_GWEI', replacedBy: '<PREFIX>_MAX_GAS_PRICE_GWEI (and <PREFIX>_ANTIRUG_MAX_GAS_PRICE_GWEI)', ruling: 'D-17' }),
    Object.freeze({ key: 'MEV_PRIORITY_FEE_STEP_GWEI', replacedBy: '<PREFIX>_PRIORITY_FEE_STEP_GWEI', ruling: 'D-17' }),
]);

/** Per-chain suffixes whose value the operator confirms at the R10 preflight (D-17 money settings). */
const CONFIRM_SUFFIXES: ReadonlySet<string> = new Set(['MAX_GAS_PRICE_GWEI', 'ANTIRUG_MAX_GAS_PRICE_GWEI']);

interface EnvProblem {
    /** The key, or for a cross-key rule the keys it reads, joined with ' + '. */
    key: string;
    /** What the operator set ('' when unset; 'set' for a secret-named key). */
    value: string;
    /** The parser's or the rule's message: names the key, the allowed values or range and the default. */
    message: string;
}

interface EnvEffectiveValue {
    key: string;
    /** The value in effect: the operator's text, the default, 'none (...)' for an optional key, or 'set'/'unset' for a secret-named key. */
    value: string;
    source: 'default' | 'set';
    secret: boolean;
    /** A money setting the operator confirms at R10 (the gas ceilings). */
    confirm: boolean;
}

export interface EnvProblems {
    errors: EnvProblem[];
    warnings: Array<{ key: string; message: string }>;
    effective: EnvEffectiveValue[];
}

function shownValue(key: string, raw: string | undefined): string {
    if (isSecretSettingName(key)) return isUnset(raw) ? 'unset' : 'set';
    return raw === undefined ? '' : raw;
}

/**
 * Plan 24-14 Task 3 (AC-61; review L335@0b6e6a0): every settings problem in one pass, throwing
 * nothing, so the operator's preflight names them all in one run before any runtime module loads.
 *   - every ENV_NUMBER_SPECS key and every CHAIN_ENV_NUMBER_SPECS suffix of every prefix, through
 *     the same parser the bot uses (empty means the default; a malformed or out-of-range value is an
 *     error carrying the parser's message, which names the key, the range and the default);
 *   - the boot's presence check: every required key that is missing (plan 27-17);
 *   - every set text setting against its schema format (plan 27-17, AC-29);
 *   - every ENV_RULE_KEYS entry (a required key that is missing, for example TELEGRAM_ALLOW_MODE when
 *     the Telegram listener is configured, names the key and its allowed values);
 *   - every CROSS_KEY_RULES entry on each prefix, on the effective values, skipped for a prefix
 *     whose keys already have a per-key error (one bad value is not reported twice);
 *   - every GLOBAL_CROSS_KEY_RULES entry (plan 24-23 Task 4), the same rules the boot runs in
 *     assertEnvNumbers, skipped when one of its keys already has a per-key error;
 *   - the boot's two other cross-key checks (TRAILING_MIN_PCT <= TRAILING_MAX_PCT, and each prefix's
 *     anti-rug backfill ceiling >= its chunk), with the boot's messages;
 *   - ETH_RPC_URL and its alias ALCHEMY_URL both set and different: a warning naming both keys and
 *     neither value (plan 27-17, AC-28, NAC-8);
 *   - every DELETED_ENV_KEYS key still set: a warning.
 * `effective` lists every registered key with the value in effect; a secret-named key shows only
 * set or unset.
 */
export function collectEnvProblems(env: NodeJS.ProcessEnv = process.env): EnvProblems {
    const errors: EnvProblem[] = [];
    const warnings: Array<{ key: string; message: string }> = [];
    const effective: EnvEffectiveValue[] = [];
    const secretOr = (key: string, text: string): string => (isSecretSettingName(key) ? 'set' : text);

    // Plan 27-17 (AC-28, AC-29; OD-63): the boot's presence check (an always-required key unset or '',
    // ETH_RPC_URL with neither it nor its alias set while eth is enabled), named here before any
    // runtime module loads.
    for (const m of missingRequiredKeys(env)) errors.push({ key: m.key, value: '', message: envRequiredMessage(m.key, m.description) });

    for (const [key, spec] of Object.entries(ENV_NUMBER_SPECS)) {
        const raw = env[key];
        try {
            const v = spec.default === null ? readOptionalEnvNumber(key, env) : readEnvNumber(key, env);
            const set = !isUnset(raw);
            const text = set ? raw.trim() : v === null ? `none (${spec.unsetText ?? 'unset'})` : String(v);
            effective.push({ key, value: set ? secretOr(key, text) : text, source: set ? 'set' : 'default', secret: isSecretSettingName(key), confirm: false });
        } catch (err) {
            if (!(err instanceof EnvNumberError)) throw err;
            errors.push({ key, value: shownValue(key, raw), message: err.message });
        }
    }

    for (const prefix of CHAIN_PREFIXES) {
        for (const suffix of Object.keys(CHAIN_ENV_NUMBER_SPECS)) {
            const key = `${prefix}_${suffix}`;
            const raw = env[key];
            try {
                const r = readChainEnvSetting(prefix, suffix, env);
                const set = r.text !== null;
                effective.push({
                    key,
                    value: set ? secretOr(key, r.text as string) : String(r.value),
                    source: set ? 'set' : 'default',
                    secret: isSecretSettingName(key),
                    confirm: CONFIRM_SUFFIXES.has(suffix),
                });
            } catch (err) {
                if (!(err instanceof EnvNumberError)) throw err;
                errors.push({ key, value: shownValue(key, raw), message: err.message });
            }
        }
    }

    for (const p of envRuleProblems(env)) errors.push({ key: p.key, value: shownValue(p.key, env[p.key]), message: p.message });
    // Plan 27-17 (AC-29, NAC-8; OD-63, AUD-DB-016): every set text setting against its schema field
    // (its format); the field's refusal names the key and never a secret-named key's value.
    for (const e of SCHEMA_ENTRIES) {
        if (e.meta.kind !== 'string') continue;
        const raw = env[e.key];
        if (isUnset(raw)) continue;
        const field = settingField(e.key);
        if (field === undefined) throw new Error(`envNumber: ${e.key} has no schema field`);
        const r = field.safeParse(raw);
        if (!r.success) errors.push({ key: e.key, value: shownValue(e.key, raw), message: refusalText(r.error) });
    }
    for (const rule of ENV_RULE_KEYS) {
        const raw = env[rule.key];
        const set = !isUnset(raw);
        effective.push({
            key: rule.key,
            value: set ? secretOr(rule.key, raw.trim()) : 'unset',
            source: set ? 'set' : 'default',
            secret: isSecretSettingName(rule.key),
            confirm: false,
        });
    }

    const failedKeys = new Set(errors.map((e) => e.key));
    for (const prefix of CHAIN_PREFIXES) {
        for (const rule of CROSS_KEY_RULES) {
            const keys = rule.keys.map((s) => `${prefix}_${s}`);
            if (keys.some((k) => failedKeys.has(k))) continue;
            const message = rule.check(env, prefix);
            if (message === null) continue;
            errors.push({ key: keys.join(' + '), value: keys.map((k) => `${k} ${shownValue(k, env[k]) || '(default)'}`).join(', '), message });
        }
    }
    for (const p of globalCrossKeyProblems(env, GLOBAL_CROSS_KEY_RULES)) {
        if (p.keys.some((k) => failedKeys.has(k))) continue;
        errors.push({ key: p.keys.join(' + '), value: p.keys.map((k) => `${k} ${shownValue(k, env[k]) || '(default)'}`).join(', '), message: p.message });
    }

    // The two cross-key checks the boot makes outside CROSS_KEY_RULES, with the boot's own words
    // (src/config.ts trailingMaxChecked; src/chainRegistry.ts buildChainRegistry, the backfill ceiling
    // of each prefix), on the effective values and only when neither key has its own error.
    const effectiveNumber = (key: string): number | null => {
        const e = effective.find((x) => x.key === key);
        return e === undefined ? null : Number(e.value);
    };
    const pairCheck = (a: string, b: string, message: (va: number, vb: number) => string | null): void => {
        if (failedKeys.has(a) || failedKeys.has(b)) return;
        const va = effectiveNumber(a);
        const vb = effectiveNumber(b);
        if (va === null || vb === null) return;
        const m = message(va, vb);
        if (m !== null) errors.push({ key: `${a} + ${b}`, value: `${a} ${va}, ${b} ${vb}`, message: m });
    };
    pairCheck('TRAILING_MIN_PCT', 'TRAILING_MAX_PCT', trailingRangeProblem);
    for (const prefix of CHAIN_PREFIXES) {
        pairCheck(`${prefix}_ANTIRUG_BACKFILL_CAP_BLOCKS`, `${prefix}_ANTIRUG_MAX_BACKFILL_BLOCKS`, (cap, ceiling) =>
            backfillCeilingProblem(prefix, cap, ceiling),
        );
    }

    // Plan 27-17 (AC-28, NAC-8; OD-63, AUD-DB-011): ETH_RPC_URL and its alias ALCHEMY_URL both set and
    // different: the bot and every script use ETH_RPC_URL (resolveEthRpcUrl); one warning, by key name.
    const ethRpc = env.ETH_RPC_URL;
    const ethRpcAlias = env.ALCHEMY_URL;
    if (!isUnset(ethRpc) && !isUnset(ethRpcAlias) && ethRpc.trim() !== ethRpcAlias.trim()) {
        warnings.push({ key: 'ETH_RPC_URL', message: ethRpcAliasConflictMessage() });
    }

    for (const d of DELETED_ENV_KEYS) {
        if (isUnset(env[d.key])) continue;
        warnings.push({
            key: d.key,
            message: `${d.key} is no longer used (deleted in Phase 24, ${d.ruling}); remove it from .env (replaced by ${d.replacedBy})`,
        });
    }

    return { errors, warnings, effective };
}
