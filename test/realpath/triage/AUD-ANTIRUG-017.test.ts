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
//
// Fixed by plan 24-09 Task 3 (OD-53, D-19, D-22): every anti-rug number and WATCHDOG_BUDGET_MS goes
// through the one strict parser (src/utils/envNumber.ts); each claim is a fixedBug call with its
// knownBug `correct` byte for byte, and each later pin of the buggy shape has its counterpart.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { BOOT_OVERRIDES, deployBootContracts } from './fixtures/AUD-API-002-restart.ts';
import { bootOnce } from './fixtures/AUD-ANTIRUG-017-boot.ts';
import { bootRefusal } from './fixtures/AUD-DB-001-limits.ts';
import { must } from '../../helpers/must.ts';

/**
 * The scenario's build: refused (the refusal text) or built, with the anti-rug value it read. Plan 27-22
 * (OD-63): since 27-17 a bad anti-rug number is refused by the boot's settings validation (one fatal
 * 'Invalid environment variables' line naming the key, then exit 1) before the registry parses it, so the
 * refusal is that line's text, recognised by the AUD-DB-001 fixture's bootRefusal for `key`; any other
 * failure or exit is rethrown.
 */
async function buildWith(
    overrides: Record<string, string>,
    key: string,
    read: (antiRug: { lpRemovalPct: number; gasMultiplier: number }) => number,
): Promise<{ refused: string | null; value: number | null }> {
    let sc: Scenario | undefined;
    const refused = await bootRefusal(async () => {
        sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    }, [key]);
    return refused !== null ? { refused, value: null } : { refused: null, value: read(must(sc, 'sc').ctx.chain.antiRug) };
}

describe('AUD-ANTIRUG-017: anti-rug numeric settings are parsed loosely', () => {
    it('empty-key-becomes-zero: ETH_ANTIRUG_LP_REMOVAL_PCT= (empty) gives the documented default 50, not 0', { timeout: 60_000 }, async (ctx) => {
        const built = await buildWith({ ETH_ANTIRUG_LP_REMOVAL_PCT: '' }, 'ETH_ANTIRUG_LP_REMOVAL_PCT', (a) => a.lpRemovalPct);
        // Setup fact, true under the bug and every fix: an empty value never refuses the build.
        expect(built.refused).toBeNull();
        // closes-finding: AUD-ANTIRUG-017
        fixedBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'empty-key-becomes-zero',
            correct: { lpRemovalPct: 50 },
            actual: { lpRemovalPct: built.value },
        });
    });

    it('gas-multiplier-unbounded: ETH_ANTIRUG_GAS_MULTIPLIER=1000 is refused', { timeout: 60_000 }, async (ctx) => {
        const built = await buildWith({ ETH_ANTIRUG_GAS_MULTIPLIER: '1000' }, 'ETH_ANTIRUG_GAS_MULTIPLIER', (a) => a.gasMultiplier);
        const refusedNamingKey = built.refused !== null && /(^|[^A-Z0-9_])ETH_ANTIRUG_GAS_MULTIPLIER([^A-Z0-9_]|$)/.test(built.refused);
        // closes-finding: AUD-ANTIRUG-017
        fixedBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'gas-multiplier-unbounded',
            correct: { refused: true },
            actual: { refused: refusedNamingKey },
        });
        // Counterpart of the old pin (built with gasMultiplier 1000): refused with the parser's range.
        expect(built).toEqual({
            refused: expect.stringContaining('ETH_ANTIRUG_GAS_MULTIPLIER (set to 1000) is not valid: expected number from 1 to 5') as unknown,
            value: null,
        });
    });

    it('duration-suffix-misread: WATCHDOG_BUDGET_MS=60s refuses the boot instead of a 60 ms watchdog', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...BOOT_OVERRIDES } });
        deployBootContracts(sc);
        process.env.WATCHDOG_BUDGET_MS = '60s';
        const boot = await bootOnce(sc);
        const refusedNamingKey = boot.refused !== null && /(^|[^A-Z0-9_])WATCHDOG_BUDGET_MS([^A-Z0-9_]|$)/.test(boot.refused);
        // closes-finding: AUD-ANTIRUG-017
        fixedBug(ctx, 'AUD-ANTIRUG-017', {
            claim: 'duration-suffix-misread',
            correct: { bootRefused: true },
            actual: { bootRefused: refusedNamingKey },
        });
        // Counterparts of the old pins (the bot started, its watchdog at 60 ms): the boot refused with
        // the parser's message before any watchdog was installed, and called no process.exit.
        expect(boot.refused).toContain('WATCHDOG_BUDGET_MS (set to 60s) is not valid: expected integer from 50000 to 2147483647');
        expect(boot.watchdogBudgetMs).toBeNull();
        expect(boot.exitCalls).toEqual([]);
    });
});
