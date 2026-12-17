import type { ChainEnvNumberSpec } from './schema/base.ts';
import { SCHEMA_ENTRIES } from './schema.ts';

/** Each per-chain suffix's spec, in the order the schema first defines the suffix. */
function chainSpecsBySuffix(): Record<string, ChainEnvNumberSpec> {
    const out: Record<string, ChainEnvNumberSpec> = {};
    for (const { meta } of SCHEMA_ENTRIES)
        if (meta.kind === 'chainNumber' && !Object.prototype.hasOwnProperty.call(out, meta.suffix)) out[meta.suffix] = meta.spec;
    return out;
}

/**
 * Every per-chain numeric key, by suffix: the zod schema's per-chain fields with their specs, in the
 * schema's order (plan 27-15, D-05). Each suffix is defined once, with its per-chain defaults, in
 * src/config/schema/chain.ts; the schema holds one field per chain prefix.
 */
export const CHAIN_ENV_NUMBER_SPECS: Readonly<Record<string, ChainEnvNumberSpec>> = Object.freeze(chainSpecsBySuffix());
