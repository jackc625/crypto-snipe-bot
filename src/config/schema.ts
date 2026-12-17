// src/config/schema.ts
//
// Phase 27 plan 27-15 (QUAL-04, AC-27; D-05 to D-07): the one typed config schema, on zod 4.6.7. The
// parts under src/config/schema/ define each setting as a zod field with its spec; this module merges
// them in today's order and lists every setting with its metadata (SCHEMA_ENTRIES, the env list). The
// tables the env readers and the .env.example checks use are derived from that list, so every setting
// is defined once, in its part.

import * as z from 'zod';
import { ENV_FIELDS, type EnvFieldMeta } from './schema/fields.ts';
import { RUNTIME_NUMBERS } from './schema/runtime.ts';
import { RISK_NUMBERS } from './schema/risk.ts';
import { DASHBOARD_NUMBERS } from './schema/dashboard.ts';
import { OPS_NUMBERS } from './schema/ops.ts';
import { BUY_NUMBERS } from './schema/buy.ts';
import { EXIT_NUMBERS, EXIT_WATCHDOG_NUMBERS } from './schema/exit.ts';
import { MEV_NUMBERS } from './schema/mev.ts';
import { CHAIN_NUMBERS } from './schema/chain.ts';

/**
 * Every setting the bot and the scripts read, as one zod object. The numeric keys keep the order of
 * the spec table they came from (the boot reports the first bad one, and the preflight lists them in
 * this order), then the per-chain keys, prefix by prefix, as the preflight reads them.
 */
export const ENV_SCHEMA = z.object({
    ...RUNTIME_NUMBERS,
    ...RISK_NUMBERS,
    ...DASHBOARD_NUMBERS,
    ...OPS_NUMBERS,
    ...BUY_NUMBERS,
    ...EXIT_WATCHDOG_NUMBERS,
    ...MEV_NUMBERS,
    ...EXIT_NUMBERS,
    ...CHAIN_NUMBERS,
});

const SHAPE: Readonly<Record<string, z.ZodType>> = ENV_SCHEMA.shape;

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
