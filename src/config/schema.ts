// src/config/schema.ts
//
// Phase 27 plan 27-15 (QUAL-04, AC-27; D-05 to D-07): the one typed config schema, on zod 4.6.7. The
// parts under src/config/schema/ define each setting as a zod field with its spec; this module merges
// them, in today's order, and derives from the merged schema the tables the env readers and the
// .env.example checks use, so every setting is defined once, here.

import * as z from 'zod';
import type { EnvNumberSpec } from './schema/base.ts';
import { ENV_FIELDS } from './schema/fields.ts';
import { RUNTIME_NUMBERS } from './schema/runtime.ts';

/** Every setting the bot and the scripts read, as one zod object. */
export const ENV_SCHEMA = z.object({ ...RUNTIME_NUMBERS });

const SHAPE: Readonly<Record<string, z.ZodType>> = ENV_SCHEMA.shape;

/** The schema's field for a setting, or undefined when the schema does not define the key. */
export function settingField(key: string): z.ZodType | undefined {
    return Object.prototype.hasOwnProperty.call(SHAPE, key) ? SHAPE[key] : undefined;
}

/** The spec of every numeric field, by key, in the schema's order. */
export const SCHEMA_NUMBER_SPECS: Readonly<Record<string, EnvNumberSpec>> = Object.freeze(
    Object.fromEntries(
        Object.entries(SHAPE).flatMap(([key, field]) => {
            const meta = ENV_FIELDS.get(field);
            return meta?.kind === 'number' ? [[key, meta.spec] as const] : [];
        }),
    ),
);
