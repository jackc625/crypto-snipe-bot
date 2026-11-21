// test/realpath/triage/AUD-DB-028.test.ts
// Phase 24 plan 24-23 Task 4 (card OD-53, D-120): AUD-DB-028 (24-REVIEW.md CR-17, S2).
//
// The finding: the timing settings accept values that switch off exits. In
// src/utils/envNumber.ts WATCHDOG_BUDGET_MS has min 1 ms, NONCE_LOCK_PRIORITY_WAIT_MS and
// NONCE_LOCK_WAIT_MS min 1 s. Every anti-rug exit runs under withTimeout(WATCHDOG_BUDGET_MS) and every
// worker exit under the exit-worker watchdog; a queued signing op is dropped at its lane's lock-wait
// bound. With a value under one private attempt plus its confirm window, every exit is abandoned
// before it can land. Nothing checks WATCHDOG_BUDGET_MS against the confirm window and the RPC
// bound it has to cover.
//
// How: the reviewer's case on the real functions.
//   - Settings check (collectEnvProblems, the R10 preflight's settings stage) on test/.env.test's
//     environment plus WATCHDOG_BUDGET_MS=60, NONCE_LOCK_PRIORITY_WAIT_MS=1000 and
//     NONCE_LOCK_WAIT_MS=1000: the keys it reports. And, with WATCHDOG_BUDGET_MS=55000 alone (above
//     any per-key minimum, below MEV_CONFIRM_WINDOW_MS 45000 + RPC_TIMEOUT_MS 15000): the keys
//     collectEnvProblems reports and whether assertEnvNumbers (the boot's check, src/bot.ts) refuses.
//   - Boot: the real in-process boot (fixtures/AUD-ANTIRUG-017-boot.ts bootOnce) with
//     WATCHDOG_BUDGET_MS=60.
//   Correct:  each value is reported and refused; the boot refuses naming WATCHDOG_BUDGET_MS and
//             installs no watchdog.
//   Observed: nothing is reported or refused; the bot starts with a 60 ms exit-worker watchdog.
//
// Anti-rug live/dry-run state is not touched (every chain stays dry-run). Only the harness mocks are
// in use (harness/setup.ts); the boot fixture's process.exit recorder is the AC-02 permitted spy.

import { describe, expect, it } from 'vitest';
import { assertEnvNumbers, collectEnvProblems } from '../../../src/utils/envNumber';
import { knownBug } from '../harness/knownBug';
import { createScenario } from '../harness/world';
import { BOOT_OVERRIDES, deployBootContracts } from './fixtures/AUD-API-002-restart';
import { bootOnce } from './fixtures/AUD-ANTIRUG-017-boot';

function refusal(check: () => void): string | null {
    try {
        check();
        return null;
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

describe('AUD-DB-028: the timing settings accept values that switch off exits', () => {
    it('exit-killing timing values are reported by the settings check and refused by the boot check', (ctx) => {
        expect(collectEnvProblems(process.env).errors, 'test/.env.test itself has no settings problem').toEqual([]);
        const low = collectEnvProblems({ ...process.env, WATCHDOG_BUDGET_MS: '60', NONCE_LOCK_PRIORITY_WAIT_MS: '1000', NONCE_LOCK_WAIT_MS: '1000' }).errors.map((e) => e.key).sort();
        const underWindowEnv = { ...process.env, WATCHDOG_BUDGET_MS: '55000' };
        const underWindow = collectEnvProblems(underWindowEnv).errors.map((e) => e.key);
        const underWindowBootRefusal = refusal(() => assertEnvNumbers(underWindowEnv));
        knownBug(ctx, 'AUD-DB-028', {
            claim: 'timing-bounds-accept-exit-killing-values',
            correct: {
                low: ['NONCE_LOCK_PRIORITY_WAIT_MS', 'NONCE_LOCK_WAIT_MS', 'WATCHDOG_BUDGET_MS'],
                underWindow: ['WATCHDOG_BUDGET_MS + MEV_CONFIRM_WINDOW_MS + RPC_TIMEOUT_MS'],
                underWindowBootRefused: true,
            },
            observed: { low: [], underWindow: [], underWindowBootRefused: false },
            actual: { low, underWindow, underWindowBootRefused: underWindowBootRefusal !== null && underWindowBootRefusal.includes('WATCHDOG_BUDGET_MS') },
            expectedPlain: 'WATCHDOG_BUDGET_MS=60 and both lock waits at 1000 ms are reported, and a 55 s watchdog below the 45 s confirm window plus the 15 s RPC bound is reported and refuses the boot check.',
            actualPlain: 'All of these values pass the settings check and the boot check.',
        });
    });

    it('a 60 ms WATCHDOG_BUDGET_MS refuses the boot instead of starting the bot with a 60 ms watchdog', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_OVERRIDES } });
        deployBootContracts(sc);
        process.env.WATCHDOG_BUDGET_MS = '60';
        const boot = await bootOnce(sc);
        const refusedNamingKey = boot.refused !== null && /(^|[^A-Z0-9_])WATCHDOG_BUDGET_MS([^A-Z0-9_]|$)/.test(boot.refused);
        knownBug(ctx, 'AUD-DB-028', {
            claim: 'boot-starts-with-60ms-watchdog',
            correct: { bootRefused: true, watchdogBudgetMs: null },
            observed: { bootRefused: false, watchdogBudgetMs: 60 },
            actual: { bootRefused: refusedNamingKey, watchdogBudgetMs: boot.watchdogBudgetMs },
            expectedPlain: 'The boot refuses WATCHDOG_BUDGET_MS=60, naming the key, before any watchdog is installed.',
            actualPlain: 'The bot starts and installs its exit-worker watchdog with a 60 ms budget, which abandons every exit.',
        });
        expect(boot.exitCalls).toEqual([]);
    });
});
