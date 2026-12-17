// src/env/loadEnv.ts
//
// Phase 25 plan 25-15: CLEAN-04 (env part, SPEC R5, AC-13..AC-15). The one place in src/ that loads
// the .env file. Each entry point loads it as its FIRST import, through one of the two side-effect
// modules beside this file (load.ts, or loadLegacyLogOrder.ts), so every module the entry point
// loads afterwards sees the same process.env.
//
// Why first: an ES module's imports are evaluated in source order, and modules read
// process.env when they load (config validates its required keys, the logger reads LOG_LEVEL, the
// notifier builds its Telegram URL). A load placed anywhere later runs after them. A side-effect
// import (`import './env/load.ts';`) stays first because imports are hoisted; a call statement
// written after an import line would run after every import of the file.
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
//   (<code>); using the shell environment only`. stderr, not the logger: this module runs before
//   src/utils/logger.ts loads, and stdout stays clean for --json output.
// - A load that read the file writes one stderr line with the count of keys .env supplied, in place
//   of the `injecting env (N) from .env` line dotenv 17 printed (25-REVIEW WR-30, OD-77, D-13):
//   `env: loaded <n> key(s) from <path> (<m> in the file, <k> already set by the shell, <h> held
//   back)`. Counts only; no key name or value is printed.
//
// Once only (AC-14): the first call marks a Symbol.for global, so a second call does nothing, also
// when one entry point imports another or a second copy of this module is loaded.
//
// holdBack exists only for D-03 (Phase 24 D-53): before this loader, the bot and most scripts read
// LOG_LEVEL in src/utils/logger.ts before .env was loaded, so .env's LOG_LEVEL was ignored there.
// loadLegacyLogOrder.ts holds LOG_LEVEL back to keep that until Phase 29 decides LOG_LEVEL (OD-10)
// and deletes the option.

import * as dotenv from 'dotenv';
import * as path from 'node:path';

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

/**
 * Phase 27 plan 27-16 (QUAL-04, AC-26): the environment this loader filled, for the boot entry. The
 * entry reads its start settings (ENABLED_CHAINS, DB_PATH, PRIVATE_KEY, VITEST) from it before the
 * single-instance lock, when it may load no repo module but the Node floor, this loader and the lock
 * (NAC-6, test/unit/mainEntry.test.ts), so it cannot use the config readers (envNumber.ts). The live
 * object, read per call, never a copy. 27-19 replaces the loaders with the config init.
 */
export function loadedEnv(): NodeJS.ProcessEnv {
    return process.env;
}
