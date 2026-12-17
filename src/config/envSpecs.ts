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
