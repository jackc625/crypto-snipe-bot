import type { EnvNumberSpec } from './schema/base.ts';
import { isUnset, readEnvTextWithAlias } from './envRead.ts';
import { ENV_SCHEMA, SCHEMA_ENTRIES } from './schema.ts';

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
 * `required: true` entries). The boot's presence check (src/config/requiredEnv.ts) reads it.
 * Plan 27-17 (AC-28, OD-63): ALCHEMY_URL is no longer required on its own; ETH_RPC_URL is required when
 * eth is enabled (REQUIRED_WHEN_SETTINGS).
 */
export const REQUIRED_SETTINGS: ReadonlyArray<Readonly<{ name: string; description: string }>> = Object.freeze(
    SCHEMA_ENTRIES.flatMap((e) =>
        e.meta.kind === 'string' && e.meta.spec.required ? [Object.freeze({ name: e.key, description: e.meta.spec.description })] : [],
    ),
);

/** Every text setting the boot's presence check judges, in the schema's order: always required, or required when its rule holds. */
const PRESENCE_CHECKED = Object.freeze(
    SCHEMA_ENTRIES.flatMap((e) => (e.meta.kind === 'string' && (e.meta.spec.required || e.meta.spec.requiredWhen) ? [{ key: e.key, spec: e.meta.spec }] : [])),
);

/**
 * Plan 27-17 (AC-28, OD-63, AUD-DB-011): the boot's presence check, one `KEY: description` line per
 * missing setting, in the schema's order. An always-required key is missing when it is unset or ''
 * (today's check). A key required only when its rule holds (ETH_RPC_URL: eth is enabled) is missing
 * when the rule holds and neither the key nor its alias is set (blank means unset, D-19). The lines
 * name keys and descriptions only, never a value (NAC-8).
 */
export function missingRequiredSettings(env: NodeJS.ProcessEnv = process.env): string[] {
    return missingRequiredKeys(env).map((m) => `${m.key}: ${m.description}`);
}

/** The settings missingRequiredSettings reports, each with its description (the preflight's settings stage lists them too). */
export function missingRequiredKeys(env: NodeJS.ProcessEnv = process.env): Array<{ key: string; description: string }> {
    const out: Array<{ key: string; description: string }> = [];
    for (const { key, spec } of PRESENCE_CHECKED) {
        if (spec.required) {
            if (!env[key]) out.push({ key, description: spec.description });
            continue;
        }
        if (!spec.requiredWhen?.(env)) continue;
        const value = spec.alias === undefined ? env[key] : readEnvTextWithAlias(key, spec.alias, env);
        if (isUnset(value)) out.push({ key, description: spec.description });
    }
    return out;
}

/**
 * Plan 27-17 (AC-29, NAC-8; OD-63, AUD-DB-016): every refusal of the whole config schema for `env`, in
 * the schema's order: each setting against its type, format and range, each rule key's required-when,
 * and the cross-key rules (one bad value reported once, by its own field). Empty when every setting is
 * valid. The boot's validation (src/config/requiredEnv.ts) runs it after the presence check; the texts
 * are the shared builders' (D-06), and a secret-named key's value is never part of one.
 */
export function invalidSettings(env: NodeJS.ProcessEnv = process.env): string[] {
    const r = ENV_SCHEMA.safeParse(env);
    return r.success ? [] : r.error.issues.map((i) => i.message);
}
