// test/realpath/triage/AUD-EXIT-016.test.ts
// Phase 24 plan 24-09 Task 4 (AUDIT-02; card OD-46, ruling D-22): AUD-EXIT-016, the exit settings
// are not range-checked: a typo silently disables the trailing stop, and a meaningless 0 sells at
// once.
//
// The sites. src/config.ts builds CONFIG when it loads: trailingStopPct, trailingMinPct and
// trailingMaxPct are parseFloat(env || default) with no NaN guard, and stopLossPercent keeps any
// number (only NaN falls back to 25). src/exitEngine.ts copies them into exitConfig at load;
// computeEffectiveTrailingPct is Math.max(min, Math.min(max, NaN)) = NaN, so the trailing trigger
// price is NaN and `currentPrice <= NaN` never fires; a stop-loss of 0 sells at the first tick at
// or below entry.
//
// Proof on the real path, one claim per test: a scenario on a temp database file, then a whole-graph
// reload under the bad value (fixtures/AUD-DB-001-limits.ts reloadAndCheck, which returns a refusal
// only when the new graph's load failed naming the variable, and rethrows every other failure).
//   - trailing-disabled-by-typo: TRAILING_STOP_PCT=abc; correct: the load refuses, naming the key;
//     observed: it loads and the exit engine's effective trailing percentage is NaN (trailing off).
//   - meaningless-zero-accepted: STOP_LOSS_PCT=0; correct: the load refuses, naming the key;
//     observed: it loads with a 0 % stop-loss (the position sells at the first tick at entry).

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile } from '../harness/world';
import { reloadAndCheck } from './fixtures/AUD-DB-001-limits';

type ExitEngine = typeof import('../../../src/exitEngine');

/** The reloaded graph's own src/exitEngine (the module the bot's exit monitor runs). */
async function graphExitEngine(): Promise<ExitEngine> {
    return import('../../../src/exitEngine');
}

describe('AUD-EXIT-016: exit settings are not range-checked at boot', () => {
    it('trailing-disabled-by-typo: TRAILING_STOP_PCT=abc refuses the load instead of turning the trailing stop off', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const outcome = await reloadAndCheck(sc, { TRAILING_STOP_PCT: 'abc' }, undefined, 'TRAILING_STOP_PCT');
        knownBug(ctx, 'AUD-EXIT-016', {
            claim: 'trailing-disabled-by-typo',
            correct: { loadRefused: true },
            observed: { loadRefused: false },
            actual: { loadRefused: !outcome.loaded },
            expectedPlain: 'TRAILING_STOP_PCT=abc is not a percentage, so the bot refuses to load and names the key.',
            actualPlain: 'TRAILING_STOP_PCT=abc loaded: the trailing percentage is NaN, so the trailing stop can never fire (and the stop-loss is off once trailing activates).',
        });
        const engine = await graphExitEngine();
        expect(Number.isNaN(engine.exitConfig.trailingStopPct)).toBe(true);
        expect(Number.isNaN(engine.computeEffectiveTrailingPct(engine.exitConfig.trailingStopPct, 1, 1))).toBe(true);
    });

    it('meaningless-zero-accepted: STOP_LOSS_PCT=0 refuses the load instead of a stop-loss that sells at entry', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const outcome = await reloadAndCheck(sc, { STOP_LOSS_PCT: '0' }, undefined, 'STOP_LOSS_PCT');
        knownBug(ctx, 'AUD-EXIT-016', {
            claim: 'meaningless-zero-accepted',
            correct: { loadRefused: true },
            observed: { loadRefused: false },
            actual: { loadRefused: !outcome.loaded },
            expectedPlain: 'A stop-loss of 0 % has no meaning (it sells at the first price tick at or below entry), so the bot refuses to load and names the key.',
            actualPlain: 'STOP_LOSS_PCT=0 loaded with a 0 % stop-loss: the fixed stop price equals the entry price.',
        });
        const engine = await graphExitEngine();
        expect(engine.exitConfig.stopLossPct).toBe(0);
    });
});
