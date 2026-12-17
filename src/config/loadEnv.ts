// src/config/loadEnv.ts
//
// Phase 25 plan 25-15: CLEAN-04 (env part, SPEC R5, AC-13..AC-15). The one place in src/ that loads
// the .env file.
//
// Phase 27 plan 27-19 (STRUCT-04, QUAL-04; SPEC AC-22 to AC-24, AC-30; CONTEXT D-08): the load runs only
// in the config init, initConfig(), which each entry point calls itself where it imported a side-effect
// loader module before (those two modules, load.ts and loadLegacyLogOrder.ts, are deleted): app/main.ts
// right after its Node floor import, as the first statement of its program block, and each script as the
// first statement of its runCli(). Importing this module loads nothing. Every module an entry imports is
// inert when it loads (AC-21: it reads its settings when it is called or in its own init), so the call
// statement sees the same process.env the first import used to. A second initConfig() throws
// AlreadyInitializedError; loadedEnv() before initConfig() throws NotInitializedError and never loads
// .env by itself.
//
// What it reads: VITEST from process.env, then <cwd>/.env. Today's rules are kept exactly:
// - Under Vitest (VITEST truthy, the same truthiness as the old `if (!process.env.VITEST)` gate in
//   src/config.ts: '' loads; '0', 'abc' and 'true' skip) the file is never read. The SAFE-02 setup
//   layer blocks the read independently.
// - A value already in process.env (the shell) always wins; the file only fills keys the shell
//   left unset. "Already in" is an own property of process.env, as in dotenv's populate.
// - All six options dotenv 18 reads from DOTENV_* / DOTENV_CONFIG_* when they are absent are passed
//   explicitly (25-RESEARCH.md Pitfall 14; 25-REVIEW IN-01, OD-77, D-13), so no shell variable
//   changes the load: PATH (no redirect), OVERRIDE (the file never overrides the shell), QUIET
//   (dotenv prints nothing itself), ENCODING utf8 (a DOTENV_ENCODING cannot make the file yield no
//   keys), DEBUG off (no key names printed) and FAST off (always dotenv's default parser).
// - A failed read is never silent (25-REVIEW WR-01, OD-77, D-13). dotenv returns the read error
//   instead of throwing; the loader writes one stderr line naming the path. ENOENT (no .env, a
//   legitimate shell-only setup) reads `env: no .env at <path>; using the shell environment only`;
//   any other error (EBUSY, EACCES, EISDIR, ...) reads `env: .env at <path> could not be read
//   (<code>); using the shell environment only`. stderr, not the logger: the load runs before the
//   logger's init, and stdout stays clean for --json output.
// - A load that read the file writes one stderr line with the count of keys .env supplied, in place
//   of the `injecting env (N) from .env` line dotenv 17 printed (25-REVIEW WR-30, OD-77, D-13):
//   `env: loaded <n> key(s) from <path> (<m> in the file, <k> already set by the shell, <h> held
//   back)`. Counts only; no key name or value is printed.
//
// Once only (AC-14): the first loadEnvOnce call marks a Symbol.for global, so a second call does nothing,
// also when a second copy of this module is loaded.
//
// holdBack exists only for D-03 (Phase 24 D-53): before this loader, the bot and most scripts read
// LOG_LEVEL in src/utils/logger.ts before .env was loaded, so .env's LOG_LEVEL was ignored there. Those
// entries pass holdBack ['LOG_LEVEL'] to initConfig to keep that until Phase 29 decides LOG_LEVEL (OD-10)
// and deletes the option; the others (preflight, audit-honeypot-checker, recover-sell-ladys,
// telegram-login) pass nothing and honor it, as the plain loader module did.

import * as dotenv from 'dotenv';
import * as path from 'node:path';
import { AlreadyInitializedError, NotInitializedError } from './initErrors.ts';

const MODULE_NAME = 'config';

const ENV_LOADED = Symbol.for('crypto-snipe-bot.envLoaded');

export function loadEnvOnce(opts: { holdBack?: readonly string[] } = {}): void {
    const g = globalThis as Record<symbol, unknown>;
    if (g[ENV_LOADED]) return;
    g[ENV_LOADED] = true;
    if (process.env.VITEST) return;
    const fromFile: Record<string, string> = {};
    const envPath = path.resolve(process.cwd(), '.env');
    const res = dotenv.config({
        path: envPath,
        processEnv: fromFile,
        override: false,
        quiet: true,
        encoding: 'utf8',
        debug: false,
        fast: false,
    });
    if (res.error) {
        const code = res.error.code || res.error.message;
        process.stderr.write(
            code === 'ENOENT'
                ? `env: no .env at ${envPath}; using the shell environment only\n`
                : `env: .env at ${envPath} could not be read (${code}); using the shell environment only\n`,
        );
        return;
    }
    const holdBack = opts.holdBack ?? [];
    const entries = Object.entries(fromFile);
    let loaded = 0;
    let shellSet = 0;
    let heldBack = 0;
    for (const [key, value] of entries) {
        if (holdBack.includes(key)) {
            heldBack++;
            continue;
        }
        // An own-property check, as dotenv's populate makes it: `in` would also match Object.prototype
        // names (constructor, toLocaleString) and skip such a key (25-REVIEW IN-02, OD-77, D-13).
        if (Object.prototype.hasOwnProperty.call(process.env, key)) {
            shellSet++;
            continue;
        }
        process.env[key] = value;
        loaded++;
    }
    process.stderr.write(
        `env: loaded ${loaded} key${loaded === 1 ? '' : 's'} from ${envPath} ` +
            `(${entries.length} in the file, ${shellSet} already set by the shell, ${heldBack} held back)\n`,
    );
}

let initialized = false;

/**
 * Phase 27 plan 27-19 (AC-22, AC-24, AC-30; CONTEXT D-08): the config init. Loads .env once with today's
 * rules (loadEnvOnce: explicit path <cwd>/.env, override false, quiet), holding back the keys in
 * `holdBack` (D-03: ['LOG_LEVEL'] for the entries that ignored .env's LOG_LEVEL). A second call throws
 * AlreadyInitializedError and loads nothing.
 */
export function initConfig(opts: { holdBack?: readonly string[] } = {}): void {
    if (initialized) throw new AlreadyInitializedError(MODULE_NAME);
    loadEnvOnce(opts);
    initialized = true;
}

/** Whether initConfig has run in this module instance. */
export function isConfigInitialized(): boolean {
    return initialized;
}

/**
 * Phase 27 plan 27-16 (QUAL-04, AC-26): the environment the config init filled, for the boot entry. The
 * entry reads its start settings (ENABLED_CHAINS, DB_PATH, PRIVATE_KEY, VITEST) from it before the
 * single-instance lock, when it may load no repo module but the Node floor, this module (and its named
 * init errors) and the lock (NAC-6, test/unit/mainEntry.test.ts), so it cannot use the config readers
 * (envNumber.ts). The live object, read per call, never a copy. Plan 27-19 (AC-23): before initConfig it
 * throws NotInitializedError and loads nothing.
 */
export function loadedEnv(): NodeJS.ProcessEnv {
    if (!initialized) throw new NotInitializedError(MODULE_NAME, 'the loaded environment was read');
    return process.env;
}
