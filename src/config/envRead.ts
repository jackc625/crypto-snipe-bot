// src/config/envRead.ts
//
// Phase 27 plan 27-16 (QUAL-04, AC-26, AC-30; 27-RESEARCH.md Pattern 6): the config module's readers of
// a setting's raw text. src/config/ is the only place in src/ that touches process.env
// (test/unit/envBan.test.ts); every other module reads a setting through these readers or the numeric
// ones (envParse.ts), from the config surface envNumber.ts, which re-exports them.
//
// Each reads process.env on every call, so a key read per call stays per call and a module that reads
// a key when it loads still reads it then, through the same call (27-19 moves those reads into init,
// AC-30). They import nothing and never load .env: inert on import (Phase 25 D-11).

/** A setting's raw text, read from process.env (or `env`) on this call: undefined when it is unset. */
export function readEnvText(key: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
    return env[key];
}

/**
 * A setting an earlier check has already required, as text: the boot's presence check (the schema's
 * required settings), or the caller's own configured check just before the read. It does not check
 * again: an unset key reads as undefined, exactly as the non-null assertion on a direct read it replaces did,
 * so the missing-value behavior is unchanged (plan 27-16, AC-26).
 */
export function readTextAssumedSet(key: string, env: NodeJS.ProcessEnv = process.env): string {
    return env[key] as string;
}

/** D-19: unset, '' and whitespace-only all mean "not set" (moved here from envParse.ts in plan 27-17). */
export function isUnset(raw: string | undefined): raw is undefined {
    return raw === undefined || raw.trim() === '';
}

/**
 * Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): a setting that has an alias: the key's text when it
 * is set, else the alias's text when that is set, else undefined (blank means unset for both, D-19).
 * Both keys are read on every call, whichever one gives the value.
 */
export function readEnvTextWithAlias(key: string, alias: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
    const primary = env[key];
    const fallback = env[alias];
    if (!isUnset(primary)) return primary;
    return isUnset(fallback) ? undefined : fallback;
}

/**
 * Phase 27 plan 27-17 (AC-28, OD-63, AUD-DB-011): the eth HTTP RPC URL, the one resolver every reader
 * uses (the chain registry, the preflight and the scripts): ETH_RPC_URL, or its alias ALCHEMY_URL when
 * ETH_RPC_URL is unset or blank. When both are set and differ, ETH_RPC_URL wins (the preflight warns).
 */
export function resolveEthRpcUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
    return readEnvTextWithAlias('ETH_RPC_URL', 'ALCHEMY_URL', env);
}

/** True while the process runs under Vitest: the test runner's VITEST flag, any non-empty value (the env loader's truthiness), read on this call. */
export function isVitest(): boolean {
    return !!process.env.VITEST;
}

/**
 * The live process environment, for a reader that takes a whole env map (the secret redaction scans
 * every name; the rule checks and the reconcile settings read several keys from one map): the object
 * itself, read as it is when the reader reads it, never a copy.
 */
export function settingsEnv(): NodeJS.ProcessEnv {
    return process.env;
}
