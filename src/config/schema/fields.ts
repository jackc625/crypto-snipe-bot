// src/config/schema/fields.ts
//
// Phase 27 plan 27-15 (QUAL-04; D-05, D-06, D-19): how one setting becomes a zod field. The schema
// parts (src/config/schema/*.ts) hand their spec data to these builders, which carry every spec value
// unchanged into the field and register it in ENV_FIELDS, so the merged schema (src/config/schema.ts)
// can list every key with its spec.
//
// Rules each field keeps (24-FIX-PROTOCOL.md section 6, D-19):
//   - undefined, '' and whitespace-only mean the documented default: blankToUndefined runs first, and
//     zod's number coercion is never used (it reads '' as 0);
//   - anything else must match the WHOLE trimmed string as a decimal number (integer-only for an
//     integer spec), within maxDecimals, finite (a safe integer for an integer spec), not 0 unless
//     allowZero, and inside [min, max]; anything else is refused, never read as a prefix and never
//     replaced by the default;
//   - a refusal is one issue whose text comes from the shared builder (src/config/errors.ts), the
//     text EnvNumberError carries (D-06). zod's reportInput stays off, so an issue holds no input.
//     The issue is continuable (no abort): an aborted field issue would stop every schema-level
//     check, while the preflight still judges the checks whose own keys are valid.

import * as z from 'zod';
import {
    CHAIN_PREFIXES,
    type ChainEnvNumberSpec,
    type ChainPrefix,
    type EnvNumberSpec,
    type EnvRuleKey,
    type EnvStringSpec,
    isSecretSettingName,
    parsePartialSellTargets,
} from './base.ts';
import { envNumberMessage, envRuleInvalidMessage, envTextFormatMessage, envTextMessage } from '../errors.ts';

/** D-19: unset, '' and whitespace-only all mean "not set"; anything else passes through untouched. */
function blankToUndefined(value: unknown): unknown {
    return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const INTEGER_RE = /^-?\d+$/;
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Whether a present, trimmed value is accepted by its spec (the strict parse, plan 24-02 Task 9). */
function acceptsNumber(text: string, spec: EnvNumberSpec): boolean {
    if (!(spec.integer ? INTEGER_RE : DECIMAL_RE).test(text)) return false;
    if (spec.maxDecimals !== undefined && (text.split('.')[1] ?? '').length > spec.maxDecimals) return false;
    const n = Number(text);
    if (!Number.isFinite(n)) return false;
    if (spec.integer && !Number.isSafeInteger(n)) return false;
    if (!spec.allowZero && n === 0) return false;
    return n >= spec.min && n <= spec.max;
}

/**
 * One numeric setting as a zod field: blank reads as `defaultShown` (null for an optional key with no
 * numeric default), a present value is parsed strictly against `spec`, and a refusal's text names the
 * key, the value (never a secret-named key's value), the range and `defaultShown`.
 */
export function numberField(key: string, spec: EnvNumberSpec, defaultShown: number | null) {
    const present = z
        .string()
        .refine((raw) => acceptsNumber(raw.trim(), spec), {
            error: (issue) => envNumberMessage(key, String(issue.input), spec, defaultShown),
        })
        .transform((raw) => Number(raw.trim()));
    return z.preprocess(blankToUndefined, present.optional()).transform((value): number | null => value ?? defaultShown);
}

type NumberField = ReturnType<typeof numberField>;

/** What the merged schema knows about each field beyond its parse: its kind and spec data. */
export type EnvFieldMeta =
    | { kind: 'number'; spec: EnvNumberSpec }
    | { kind: 'chainNumber'; prefix: ChainPrefix; suffix: string; spec: ChainEnvNumberSpec }
    | { kind: 'rule'; rule: EnvRuleKey }
    | { kind: 'string'; spec: EnvStringSpec; secret: boolean };

/** Every registered setting's metadata, keyed by its zod field. */
export const ENV_FIELDS = z.registry<EnvFieldMeta>();

/** A schema part's numeric keys as zod fields, in the order given, each registered with its spec. */
export function numberFields<K extends string>(specs: Record<K, EnvNumberSpec>): Record<K, NumberField> {
    const out = {} as Record<K, NumberField>;
    for (const key of Object.keys(specs) as K[]) {
        const spec = specs[key];
        out[key] = numberField(key, spec, spec.default).register(ENV_FIELDS, { kind: 'number', spec });
    }
    return out;
}

/**
 * A schema part's per-chain numeric settings as zod fields: `<PREFIX>_<SUFFIX>` for every chain prefix
 * and every suffix given, prefix by prefix (ETH first, each in the suffixes' order), each with its
 * chain's default (spec.defaults[chain], else spec.default) and registered with its prefix, suffix and
 * spec.
 */
export function chainNumberFields<K extends string>(specs: Record<K, ChainEnvNumberSpec>): Record<`${ChainPrefix}_${K}`, NumberField> {
    const out = {} as Record<`${ChainPrefix}_${K}`, NumberField>;
    for (const prefix of CHAIN_PREFIXES) {
        const chain = prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
        for (const suffix of Object.keys(specs) as K[]) {
            const spec = specs[suffix];
            const key = `${prefix}_${suffix}` as const;
            const def = spec.defaults ? spec.defaults[chain] : spec.default;
            out[key] = numberField(key, spec, def).register(ENV_FIELDS, { kind: 'chainNumber', prefix, suffix, spec });
        }
    }
    return out;
}

/**
 * A rule key (EnvRuleKey) as a zod field: blank reads as undefined (whether it is then required is a
 * schema-level check, src/config/schema/rules.ts); a set value must be one of the allowed values
 * (trimmed, lowercase) and reads as that value; a refusal's text comes from envRuleInvalidMessage.
 */
export function ruleField(rule: EnvRuleKey) {
    const allowed = rule.allowed;
    const present = z
        .string()
        .refine((raw) => allowed === undefined || allowed.includes(raw.trim().toLowerCase()), {
            error: (issue) => envRuleInvalidMessage(rule.key, String(issue.input), allowed),
        })
        .transform((raw) => (allowed === undefined ? raw : raw.trim().toLowerCase()));
    return z.preprocess(blankToUndefined, present.optional());
}

/** A schema part's rule keys as zod fields, in the order given, each registered with its rule. */
export function ruleFields<K extends string>(rules: Record<K, EnvRuleKey & { key: K }>): Record<K, ReturnType<typeof ruleField>> {
    const out = {} as Record<K, ReturnType<typeof ruleField>>;
    for (const key of Object.keys(rules) as K[]) out[key] = ruleField(rules[key]).register(ENV_FIELDS, { kind: 'rule', rule: rules[key] });
    return out;
}

const HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const PRIVATE_KEY_RE = /^(0x)?[0-9a-fA-F]{64}$/;
const POSITIVE_INTEGER_RE = /^[1-9]\d*$/;
const CHAIN_NAMES = ['eth', 'bsc', 'base', 'arb'];

/** Whether `raw` parses as a URL with one of `protocols`. */
function isUrl(raw: string, protocols: ReadonlyArray<string>): boolean {
    try {
        return protocols.includes(new URL(raw).protocol);
    } catch {
        return false;
    }
}

/** A comma-separated list's entries, trimmed, empty entries dropped (the readers' own split). */
const listEntries = (raw: string): string[] =>
    raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

/**
 * Plan 27-17 (AC-29, NAC-8; OD-63, AUD-DB-016): a set text value's refusal, or null when it has its
 * spec's format (src/config/schema/base.ts EnvTextFormat). Each format judges the value as its reader
 * uses it. The text comes from the shared builders and never holds a secret-named key's value.
 */
function textProblem(key: string, raw: string, spec: EnvStringSpec): string | null {
    const expected = (ok: boolean, text: string): string | null => (ok ? null : envTextFormatMessage(key, raw, text));
    switch (spec.format) {
        case undefined:
            return null;
        case 'httpUrl':
            return expected(isUrl(raw, ['http:', 'https:']), 'an http:// or https:// URL');
        case 'wsUrl':
            return expected(isUrl(raw, ['ws:', 'wss:', 'http:', 'https:']), 'a ws://, wss://, http:// or https:// URL');
        case 'privateKey':
            return expected(PRIVATE_KEY_RE.test(raw), 'a private key of 64 hex digits (0x optional)');
        case 'address':
            return expected(HEX_ADDRESS_RE.test(raw), 'an address (0x and 40 hex digits)');
        case 'addressList':
            return expected(
                listEntries(raw).every((a) => HEX_ADDRESS_RE.test(a)),
                'comma-separated addresses (0x and 40 hex digits each)',
            );
        case 'chainList': {
            const names = listEntries(raw).map((s) => s.toLowerCase());
            return expected(names.length > 0 && names.every((n) => CHAIN_NAMES.includes(n)), `comma-separated chain names from ${CHAIN_NAMES.join(', ')}`);
        }
        case 'positiveInteger':
            return expected(POSITIVE_INTEGER_RE.test(raw.trim()), 'a whole number above 0');
        case 'partialSellTargets':
            try {
                parsePartialSellTargets(raw);
                return null;
            } catch (err) {
                return (err as Error).message;
            }
        case 'choice': {
            const allowed = spec.allowed ?? [];
            const seen = spec.match === 'exact' ? raw : spec.match === 'lowercase' ? raw.toLowerCase() : raw.trim().toLowerCase();
            return allowed.includes(seen) ? null : envRuleInvalidMessage(key, raw, allowed);
        }
    }
}

/**
 * A schema part's text settings as zod fields, in the order given: blank reads as undefined (D-19),
 * any other text is the value (a value that is not text is refused naming only the key). Each is
 * registered with its spec and whether its name marks it secret (isSecretSettingName), so nothing that
 * lists settings prints a secret's value. Plan 27-17 (AC-29): a set value must have the spec's format
 * (textProblem); a refusal is one continuable issue, like a numeric field's.
 */
export function stringFields<K extends string>(specs: Record<K, EnvStringSpec>) {
    const out = {} as Record<K, z.ZodType<string | undefined, unknown>>;
    for (const key of Object.keys(specs) as K[]) {
        const spec = specs[key];
        const present = z.string({ error: () => envTextMessage(key) }).refine((raw) => textProblem(key, raw, spec) === null, {
            error: (issue) => textProblem(key, String(issue.input), spec) ?? '',
        });
        out[key] = z.preprocess(blankToUndefined, present.optional()).register(ENV_FIELDS, { kind: 'string', spec, secret: isSecretSettingName(key) });
    }
    return out;
}
