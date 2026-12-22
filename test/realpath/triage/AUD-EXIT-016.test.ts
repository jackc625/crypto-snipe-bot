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
//
// Fixed by plan 24-09 Task 4 (OD-46, D-22): every exit setting goes through the one strict parser
// (src/utils/envNumber.ts) with a range; each claim is a fixedBug call with its knownBug `correct`
// byte for byte, and each later pin of the buggy shape has its counterpart.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile } from '../harness/world.ts';
import { reloadAndCheck } from './fixtures/AUD-DB-001-limits.ts';

describe('AUD-EXIT-016: exit settings are not range-checked at boot', () => {
    it('trailing-disabled-by-typo: TRAILING_STOP_PCT=abc refuses the load instead of turning the trailing stop off', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const outcome = await reloadAndCheck(sc, { TRAILING_STOP_PCT: 'abc' }, undefined, 'TRAILING_STOP_PCT');
        // closes-finding: AUD-EXIT-016
        fixedBug(ctx, 'AUD-EXIT-016', {
            claim: 'trailing-disabled-by-typo',
            correct: { loadRefused: true },
            actual: { loadRefused: !outcome.loaded },
        });
        // Counterpart of the old pins (the exit engine loaded with a NaN trailing percentage): the
        // load refused with the parser's message, naming the key and its range.
        expect(outcome).toEqual({
            loaded: false,
            error: expect.stringContaining('TRAILING_STOP_PCT (set to abc) is not valid: expected number from 0 to 99, not 0 (percent)') as unknown,
        });
    });

    it('meaningless-zero-accepted: STOP_LOSS_PCT=0 refuses the load instead of a stop-loss that sells at entry', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const outcome = await reloadAndCheck(sc, { STOP_LOSS_PCT: '0' }, undefined, 'STOP_LOSS_PCT');
        // closes-finding: AUD-EXIT-016
        fixedBug(ctx, 'AUD-EXIT-016', {
            claim: 'meaningless-zero-accepted',
            correct: { loadRefused: true },
            actual: { loadRefused: !outcome.loaded },
        });
        // Counterpart of the old pin (loaded with a 0 % stop-loss): the load refused, naming the key.
        expect(outcome).toEqual({
            loaded: false,
            error: expect.stringContaining('STOP_LOSS_PCT (set to 0) is not valid: expected number from 0 to 99, not 0 (percent)') as unknown,
        });
    });
});
