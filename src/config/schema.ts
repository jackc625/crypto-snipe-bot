// src/config/schema.ts
//
// Phase 27 plan 27-15 (QUAL-04, AC-27; D-05 to D-07): the one typed config schema, on zod 4.6.7. The
// parts under src/config/schema/ define each setting as a zod field with its spec; this module merges
// them in today's order, lists every setting with its metadata (SCHEMA_ENTRIES, the env list) and adds
// the rules over several keys as the schema's own checks. The tables the env readers and the
// .env.example checks use are derived from that list, so every setting is defined once, in its part.

import * as z from 'zod';
import { ENV_FIELDS, type EnvFieldMeta } from './schema/fields.ts';
import { CROSS_KEY_CHECKS, ruleChecks } from './schema/rules.ts';
import { RUNTIME_NUMBERS } from './schema/runtime.ts';
import { RISK_NUMBERS } from './schema/risk.ts';
import { DASHBOARD_NUMBERS, DASHBOARD_STRINGS } from './schema/dashboard.ts';
import { OPS_NUMBERS } from './schema/ops.ts';
import { BUY_NUMBERS } from './schema/buy.ts';
import { EXIT_NUMBERS, EXIT_STRINGS, EXIT_WATCHDOG_NUMBERS } from './schema/exit.ts';
import { MEV_NUMBERS, MEV_STRINGS } from './schema/mev.ts';
import { CHAIN_NUMBERS } from './schema/chain.ts';
import { TELEGRAM_RULES, TELEGRAM_STRINGS } from './schema/telegram.ts';
import { CORE_STRINGS } from './schema/core.ts';
import { ANTI_RUG_STRINGS } from './schema/antiRug.ts';

/**
 * Every setting the bot and the scripts read, one field each. The numeric keys keep the order of the
 * spec table they came from (the boot reports the first bad one, and the preflight lists them in this
 * order), then the per-chain keys, prefix by prefix, as the preflight reads them, then the rule keys
 * and the text settings (the required ones in the order the boot's presence check lists them).
 */
const SETTINGS = z.object({
    ...RUNTIME_NUMBERS,
    ...RISK_NUMBERS,
    ...DASHBOARD_NUMBERS,
    ...OPS_NUMBERS,
    ...BUY_NUMBERS,
    ...EXIT_WATCHDOG_NUMBERS,
    ...MEV_NUMBERS,
    ...EXIT_NUMBERS,
    ...CHAIN_NUMBERS,
    ...TELEGRAM_RULES,
    ...CORE_STRINGS,
    ...TELEGRAM_STRINGS,
    ...DASHBOARD_STRINGS,
    ...MEV_STRINGS,
    ...EXIT_STRINGS,
    ...ANTI_RUG_STRINGS,
});

const SHAPE: Readonly<Record<string, z.ZodType>> = SETTINGS.shape;

/** The schema's field for a setting, or undefined when the schema does not define the key. */
export function settingField(key: string): z.ZodType | undefined {
    return Object.prototype.hasOwnProperty.call(SHAPE, key) ? SHAPE[key] : undefined;
}

/** Every setting the schema defines, in the schema's order, with its kind and spec data: the env list. */
export const SCHEMA_ENTRIES: ReadonlyArray<Readonly<{ key: string; meta: EnvFieldMeta }>> = Object.freeze(
    Object.entries(SHAPE).map(([key, field]) => {
        const meta = ENV_FIELDS.get(field);
        if (meta === undefined) throw new Error(`config schema: ${key} has no registered metadata (build it with a schema/fields.ts builder)`);
        return Object.freeze({ key, meta });
    }),
);

/** The checks over the parsed settings: each rule key's requiredWhen, then the cross-key rules (src/config/schema/rules.ts). */
const CHECKS = [...ruleChecks(SCHEMA_ENTRIES.flatMap((e) => (e.meta.kind === 'rule' ? [e.meta.rule] : []))), ...CROSS_KEY_CHECKS];

/**
 * The whole config schema: every setting's field, then every check, in the preflight's order. A check
 * runs only when none of the keys it reads has its own refusal (one bad value is reported once), and
 * its text comes from the shared builders, so a parse lists today's refusals in today's words.
 */
export const ENV_SCHEMA = CHECKS.reduce(
    (schema, check) =>
        schema.refine((values) => check.problem(values) === null, {
            error: (issue) => check.problem(issue.input as Readonly<Record<string, unknown>>) ?? '',
            when: (payload) => !payload.issues.some((i) => check.keys.includes(String(i.path?.[0]))),
        }),
    SETTINGS,
);
