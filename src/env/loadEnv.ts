// src/env/loadEnv.ts
//
// Phase 25 plan 25-15: CLEAN-04 (env part, SPEC R5, AC-13..AC-15). The one place in src/ that loads
// the .env file. Each entry point loads it as its FIRST import, through one of the two side-effect
// modules beside this file (load.ts, or loadLegacyLogOrder.ts), so every module the entry point
// loads afterwards sees the same process.env.
//
// Why first: TypeScript compiles imports to require calls in source order, and modules read
// process.env when they load (config validates its required keys, the logger reads LOG_LEVEL, the
// notifier builds its Telegram URL). A load placed anywhere later runs after them. A side-effect
// import (`import './env/load';`) stays first under Phase 26's ESM conversion, where imports are
// hoisted; a call statement written after an import line would not.
//
// What it reads: VITEST from process.env, then <cwd>/.env. Today's rules are kept exactly:
// - Under Vitest (VITEST truthy, the same truthiness as the old `if (!process.env.VITEST)` gate in
//   src/config.ts: '' loads; '0', 'abc' and 'true' skip) the file is never read. The SAFE-02 setup
//   layer blocks the read independently.
// - A value already in process.env (the shell) always wins; the file only fills keys the shell
//   left unset. "Already in" is an own property of process.env, as in dotenv's populate.
// - The path, override and quiet options are passed explicitly, so DOTENV_PATH / DOTENV_OVERRIDE
//   in a shell cannot redirect the load or make the file override the shell (dotenv 18 reads them
//   when the options are absent; 25-RESEARCH.md Pitfall 14). dotenv 18 reads six options from
//   DOTENV_* / DOTENV_CONFIG_* when absent: PATH, OVERRIDE and QUIET are pinned here; ENCODING,
//   FAST and DEBUG are NOT, so a shell DOTENV_ENCODING can make the file yield no keys and
//   DOTENV_DEBUG prints key names (25-REVIEW IN-01; pinning them is an operator ruling, because
//   it changes what such a shell loads).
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
    dotenv.config({ path: path.resolve(process.cwd(), '.env'), processEnv: fromFile, override: false, quiet: true });
    const holdBack = opts.holdBack ?? [];
    for (const [key, value] of Object.entries(fromFile)) {
        if (holdBack.includes(key)) continue;
        // An own-property check, as dotenv's populate makes it: `in` would also match Object.prototype
        // names (constructor, toLocaleString) and skip such a key (25-REVIEW IN-02, OD-77, D-13).
        if (!Object.prototype.hasOwnProperty.call(process.env, key)) process.env[key] = value;
    }
}
