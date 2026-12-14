// test/unit/rails/envExampleSync.test.ts
// Phase 22 plan 22-08 Task 2 — SAFE-02 D-02 / D-ENV-EXAMPLE: the committed sentinel env file
// test/.env.test stays in lock-step with .env.example, its values stay inert, and the one-path
// .gitignore negation that keeps it committed is in place.
//
// Read with fs only. A test may not run git: the 22-11 spawn gate allows no child process
// outside spawnRailedChild, whose commands are Node / npx only. The plan-level verify in
// 22-05 proved with `git check-ignore` that the file stays committed.
//
// Plan 25-11 (AC-25): the key set is .env.example's keys, less the rails' essential keys (NODE_ENV,
// which core.cjs applyEnv refuses from test/.env.test), plus exactly TEST_ONLY_KEYS: the keys only
// tests read, which .env.example no longer lists (test/unit/envExampleReadSync.test.ts).

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import * as dotenv from 'dotenv';
import { TEST_ONLY_KEYS } from '../../helpers/testOnlyEnvKeys.ts';
import { lockStepProblems } from '../../helpers/envLockStep.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const exampleText = fs.readFileSync(path.join(REPO, '.env.example'), 'utf8');
const sentinelText = fs.readFileSync(path.join(REPO, 'test', '.env.test'), 'utf8');
const example = dotenv.parse(exampleText);
const sentinels = dotenv.parse(sentinelText);
const req = createRequire(import.meta.url);
const ESSENTIAL_ENV_KEYS = (req('../../rails/core.cjs') as { ESSENTIAL_ENV_KEYS: readonly string[] }).ESSENTIAL_ENV_KEYS;

// Hardhat account #0 — a public, well-known key. A sentinel must never equal it (D-02).
const HARDHAT_0 = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

function bitsPerChar(s: string): number {
    if (s.length === 0) return 0;
    const counts = new Map<string, number>();
    for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
    let h = 0;
    for (const n of counts.values()) {
        const p = n / s.length;
        h -= p * Math.log2(p);
    }
    return h;
}

const isSecretLikeName = (k: string) => /TOKEN|SESSION|HASH|SECRET|PASSWORD|AUTH|API_KEY/.test(k) || /_KEY$/.test(k);
const isPrivateKeyShaped = (k: string, v: string) => /PRIVATE_KEY|FLASHBOTS_AUTH_KEY/.test(k) || /^(0x)?[0-9a-fA-F]{64}$/.test(v);

describe('test/.env.test is in sync with .env.example (D-02, D-ENV-EXAMPLE)', () => {
    it('test/.env.test holds the .env.example keys (less the rails essential keys) plus exactly TEST_ONLY_KEYS', () => {
        const a = Object.keys(example);
        const b = Object.keys(sentinels).sort();
        expect(a.length).toBeGreaterThan(100);
        const testOnly = Object.keys(TEST_ONLY_KEYS);
        expect(testOnly.length).toBeGreaterThan(0);
        // The one lock-step rule (test/helpers/envLockStep.ts; essential keys matched as the rails
        // match them, case-insensitively on win32; 25-REVIEW IN-56).
        expect(lockStepProblems(exampleText, sentinelText, TEST_ONLY_KEYS, ESSENTIAL_ENV_KEYS)).toEqual([]);
        expect(a).toContain('NODE_ENV');
        expect(b).toContain('ETH_FORK_RPC_URL');
    });

    it('every private-key-shaped sentinel is a distinct small-integer key, never Hardhat #0', () => {
        const pk = Object.entries(sentinels).filter(([k, v]) => isPrivateKeyShaped(k, v));
        expect(pk.length).toBeGreaterThanOrEqual(4);
        const seen = new Set<string>();
        for (const [k, v] of pk) {
            expect(v, k).toMatch(/^0x[0-9a-fA-F]{64}$/);
            const n = BigInt(v);
            expect(n > 0n && n <= 0xffffn, `${k} is not a small-integer key`).toBe(true);
            expect(v.slice(2).toLowerCase(), k).not.toBe(HARDHAT_0);
            expect(seen.has(v), `${k} reuses another sentinel key`).toBe(false);
            seen.add(v);
        }
    });

    it('every secret-like sentinel is at most 3.0 bits per character', () => {
        const secretLike = Object.entries(sentinels).filter(([k]) => isSecretLikeName(k));
        expect(secretLike.length).toBeGreaterThanOrEqual(10);
        const tooHigh = secretLike.filter(([, v]) => bitsPerChar(v) > 3.0).map(([k]) => k);
        expect(tooHigh).toEqual([]);
    });
});

describe('.gitignore keeps the sentinel file committed (one-path negation)', () => {
    it('the !test/.env.test negation is the next rule directly after !.env.example', () => {
        const lines = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').split(/\r?\n/);
        const i = lines.findIndex((l) => l.trim() === '!.env.example');
        expect(i).toBeGreaterThanOrEqual(0);
        const next = lines.slice(i + 1).find((l) => l.trim() !== '' && !l.trim().startsWith('#'));
        expect(next?.trim()).toBe('!test/.env.test');
        // A one-path negation only: no broader un-ignore of test env files.
        expect(
            lines
                .filter((l) => /^!.*\.env/.test(l.trim()))
                .map((l) => l.trim())
                .sort(),
        ).toEqual(['!.env.example', '!test/.env.test']);
    });
});
