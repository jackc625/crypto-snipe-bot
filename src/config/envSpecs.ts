import type { EnvNumberSpec } from './schema/base.ts';
import { SCHEMA_ENTRIES } from './schema.ts';

/**
 * Every numeric key read through the parser, by full key: the zod schema's numeric fields with their
 * specs, in the schema's order (plan 27-15, D-05). Each key is defined, with its spec, in a part under
 * src/config/schema/.
 */
export const ENV_NUMBER_SPECS: Readonly<Record<string, EnvNumberSpec>> = Object.freeze(
    Object.fromEntries(SCHEMA_ENTRIES.flatMap((e) => (e.meta.kind === 'number' ? [[e.key, e.meta.spec] as const] : []))),
);

/**
 * Plan 27-15 (D-05, STRUCT-02): the settings the boot refuses to start without, in the schema's order,
 * each with its description: the schema's text settings marked required (the required-key list's
 * `required: true` entries, unchanged). The boot's presence check (src/config/requiredEnv.ts) reads it.
 */
export const REQUIRED_SETTINGS: ReadonlyArray<Readonly<{ name: string; description: string }>> = Object.freeze(
    SCHEMA_ENTRIES.flatMap((e) =>
        e.meta.kind === 'string' && e.meta.spec.required ? [Object.freeze({ name: e.key, description: e.meta.spec.description })] : [],
    ),
);
