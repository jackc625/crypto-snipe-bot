// test/fork/helpers/hardhatChildEnv.ts
// Phase 22 plan 22-11 — SAFE-02 D-03 / AC-17: the sanitized environment for the one exempt
// child, the Hardhat processes started by test/fork/setup.ts.
//
// Closure safety and child-process safety are separate claims:
//   - The Vitest main-process import-closure scan (test/unit/rails/forkShellOnly.test.ts) proves
//     the MAIN process loads no .env. It cannot see what a spawned process reads.
//   - contracts/hardhat.config.ts calls dotenv.config() on the root .env, so a Hardhat child given
//     the parent env (or no rails) would load the real deploy key and RPC values from .env.
//
// So every Hardhat child gets this env, built from scratch: every key of test/.env.test (inert
// sentinels) except PRIVATE_KEY, DEPLOY_PRIVATE_KEY and ALCHEMY_URL; the OS essentials;
// ETH_FORK_RPC_URL and ALLOW_REAL_MAINNET from the shell when non-empty (the child's own
// fork-mode rails capture and re-apply them); and, last, NODE_OPTIONS loading
// test/rails/setup-fork.cjs (env scrub, .env block, data fs block, DB tripwire, Telegram deny; the
// network stays open so Hardhat can fork). The parent env is never spread in and no other key is
// copied. Nothing here adds a bypass or a new env var (D-ROLLBACK).
//
// Phase 25 plan 25-05 (R10, AC-27, AUD-TESTI-017): the three secret-shaped keys are removed from
// the built env, sentinel or not, so no Hardhat child is handed a key-shaped value or an RPC
// fallback. Inside the child the unchanged fork rails still install the inert test/.env.test
// sentinels; contracts/hardhat.config.ts skips dotenv when the rails state is present and forks
// from ETH_FORK_RPC_URL only.
//
// Phase 25 plan 25-10 (R11, HH-01): Hardhat lives in the contracts/ package, and setup.ts starts
// both Hardhat children (compile and node) with cwd contracts/ and this env.
//
// The first real Hardhat launch under this env is obligation UFV-04 (owner Phase 25): Phase 22
// starts no Hardhat, so test/unit/rails/hardhatChildEnv.test.ts proves it without one.

import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'dotenv';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const OS_ESSENTIAL_KEYS = Object.freeze([
    'SystemRoot',
    'ComSpec',
    'PATHEXT',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOME',
    'TEMP',
    'TMP',
    'TMPDIR',
    'PATH',
]);
const SHELL_KEYS = Object.freeze(['ETH_FORK_RPC_URL', 'ALLOW_REAL_MAINNET']);
// AC-27: never present in a Hardhat child env, whatever test/.env.test or the parent holds.
const DROPPED_KEYS = Object.freeze(['PRIVATE_KEY', 'DEPLOY_PRIVATE_KEY', 'ALCHEMY_URL']);

/** The env for a Hardhat child: sentinels minus the three secret-shaped keys, OS essentials, the two shell keys, the fork rails. */
export function buildHardhatChildEnv(parentEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...parse(fs.readFileSync(path.join(REPO_ROOT, 'test', '.env.test'))) };
    // Removed after the sentinels are copied and before any parent key is applied; none of the
    // keys applied below can bring them back.
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- test/unit/rails/forkShellOnly.test.ts (a) accepts the fallback variable's name only inside a DROPPED_KEYS list whose sole use is this delete loop
    for (const key of DROPPED_KEYS) delete env[key];
    for (const key of OS_ESSENTIAL_KEYS) {
        const value = parentEnv[key];
        if (typeof value === 'string') env[key] = value;
    }
    for (const key of SHELL_KEYS) {
        const value = parentEnv[key];
        if (typeof value === 'string' && value !== '') env[key] = value;
    }
    // Applied last: nothing above can remove the rails preload.
    env.NODE_OPTIONS = `--require ${JSON.stringify(path.join(REPO_ROOT, 'test', 'rails', 'setup-fork.cjs'))}`;
    return env;
}
