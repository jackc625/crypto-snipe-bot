// test/realpath/triage/AUD-ANTIRUG-017.test.ts
// Phase 24 plan 24-09 Task 3 (AUDIT-02; card OD-53, rulings D-19 and D-22): AUD-ANTIRUG-017, the
// anti-rug numeric settings are parsed loosely: an empty key becomes 0, the gas multiplier has no
// ceiling, and the watchdog budget reads a unit suffix as a number.
//
// The sites. src/chainRegistry.ts reads each <PREFIX>_ANTIRUG_* number as
// Number(process.env[key] ?? default): `??` keeps an empty string, and Number('') is 0, which the
// LP-removal range check (0..100) accepts, so signal 1 trips on any LP decrease. GAS_MULTIPLIER is
// checked only for >= 1. WATCHDOG_BUDGET_MS is read with Number.parseInt in src/bot.ts (the exit-worker
// watchdog) and src/anti-rug/exitTrigger.ts (the anti-rug exit's own bound), so `60s` is 60 ms.
//
// Proof on the real path, one claim per test:
//   - empty-key-becomes-zero: a scenario whose registry reads ETH_ANTIRUG_LP_REMOVAL_PCT= (empty);
//     correct: the documented default 50 applies (D-19, empty means unset); observed: 0.
//   - gas-multiplier-unbounded: ETH_ANTIRUG_GAS_MULTIPLIER=1000; correct: the registry refuses it
//     (the scenario cannot be built; the error names the key); observed: accepted, 1000.
//   - duration-suffix-misread: WATCHDOG_BUDGET_MS=60s and the real in-process boot
//     (fixtures/AUD-ANTIRUG-017-boot.ts); correct: the boot refuses, naming the key; observed: the bot
//     starts and its exit-worker watchdog is installed with a 60 ms budget.
// Anti-rug live/dry-run state is not touched (every chain stays dry-run).

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario } from '../harness/world';
import { BOOT_OVERRIDES, deployBootContracts } from './fixtures/AUD-API-002-restart';
import { bootOnce } from './fixtures/AUD-ANTIRUG-017-boot';

/** The scenario's build: refused (the error message) or built, with the anti-rug value it read. */
async function buildWith(overrides: Record<string, string>, read: (antiRug: { lpRemovalPct: number; gasMultiplier: number }) => number): Promise<{ refused: string | null; value: number | null }> {
    try {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
        return { refused: null, value: read(sc.ctx.chain.antiRug) };
    } catch (e) {
        return { refused: e instanceof Error ? e.message : String(e), value: null };
    }
}

describe('AUD-ANTIRUG-017: anti-rug numeric settings are parsed loosely', () => {
    it('empty-key-becomes-zero: ETH_ANTIRUG_LP_REMOVAL_PCT= (empty) gives the documented default 50, not 0', { timeout: 60_000 }, async (ctx) => {
        const built = await buildWith({ ETH_ANTIRUG_LP_REMOVAL_PCT: '' }, (a) => a.lpRemovalPct);
        // Setup fact, true under the bug and every fix: an empty value never refuses the build.
        expect(built.refused).toBeNull();
        knownBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'empty-key-becomes-zero',
            correct: { lpRemovalPct: 50 },
            observed: { lpRemovalPct: 0 },
            actual: { lpRemovalPct: built.value },
            expectedPlain: 'An empty ETH_ANTIRUG_LP_REMOVAL_PCT means the key is unset, so the documented default 50 percent applies.',
            actualPlain: 'An empty ETH_ANTIRUG_LP_REMOVAL_PCT was read as 0, so any LP decrease at all trips anti-rug signal 1.',
        });
    });

    it('gas-multiplier-unbounded: ETH_ANTIRUG_GAS_MULTIPLIER=1000 is refused', { timeout: 60_000 }, async (ctx) => {
        const built = await buildWith({ ETH_ANTIRUG_GAS_MULTIPLIER: '1000' }, (a) => a.gasMultiplier);
        const refusedNamingKey = built.refused !== null && /(^|[^A-Z0-9_])ETH_ANTIRUG_GAS_MULTIPLIER([^A-Z0-9_]|$)/.test(built.refused);
        knownBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'gas-multiplier-unbounded',
            correct: { refused: true },
            observed: { refused: false },
            actual: { refused: refusedNamingKey },
            expectedPlain: 'A gas multiplier of 1000 is outside the range the bot accepts, so the chain registry refuses it and the bot does not start.',
            actualPlain: 'ETH_ANTIRUG_GAS_MULTIPLIER=1000 was accepted: an anti-rug sell would bid one thousand times the fee fields.',
        });
        expect(built).toEqual({ refused: null, value: 1000 });
    });

    it('duration-suffix-misread: WATCHDOG_BUDGET_MS=60s refuses the boot instead of a 60 ms watchdog', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_OVERRIDES } });
        deployBootContracts(sc);
        process.env.WATCHDOG_BUDGET_MS = '60s';
        const boot = await bootOnce(sc);
        const refusedNamingKey = boot.refused !== null && /(^|[^A-Z0-9_])WATCHDOG_BUDGET_MS([^A-Z0-9_]|$)/.test(boot.refused);
        knownBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'duration-suffix-misread',
            correct: { bootRefused: true },
            observed: { bootRefused: false },
            actual: { bootRefused: refusedNamingKey },
            expectedPlain: 'WATCHDOG_BUDGET_MS=60s is not a number of milliseconds, so the boot refuses and names the key.',
            actualPlain: 'WATCHDOG_BUDGET_MS=60s was read as 60: the bot started with a 60 ms exit watchdog, so every exit, and every live anti-rug exit, is reported failed at once.',
        });
        expect(boot.refused).toBeNull();
        expect(boot.watchdogBudgetMs).toBe(60);
        expect(boot.exitCalls).toEqual([]);
    });
});
