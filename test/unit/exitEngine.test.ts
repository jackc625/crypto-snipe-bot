// test/unit/exitEngine.test.ts
// Unit tests for the exit engine's pure functions (TEST-04 partial): src/exit/exitEngine.ts, which re-exports them
// from src/exit/config.ts (parsePartialSellTargets, exitConfig) and src/exit/strategyMath.ts (the rest).
//
// Phase 28 plan 28-15 (TEST-06, D-07): pure logic, so the file stays in the unit suite with its fakes removed. It
// faked the database, the exit manager, the tx manager, the boot's settings validation, the logger and the
// notifier only because importing the exit engine loaded them; every module is real now, on the fresh temporary
// database test/rails/initSetup.ts gives the file.

import { describe, it, expect, vi, afterAll } from 'vitest';
import {
    parsePartialSellTargets,
    computeUrgencyMultiplier,
    computeEffectiveTrailingPct,
    getUnfilledTiers,
    calculatePartialSellAmount,
    VolatilityTracker,
    serializeExitState,
    deserializeExitState,
    exitConfig,
    type ExitStateData,
    type ExitStateRow,
} from '../../src/exit/exitEngine.ts';
import { markTargetsCompleted } from '../../src/exit/strategyMath.ts';
import { createMockExitState, createMockTiers, priceSequences, createMockExitStateRow } from '../fixtures/exitEngine.fixtures.ts';
import { must } from '../helpers/must.ts';

// The partial-sell targets the exit config reads when test/rails/initSetup.ts initializes it (once, before the
// first test of the file), stubbed before any import and restored after the file.
vi.hoisted(() => {
    vi.stubEnv('PARTIAL_SELL_TARGETS', '2x:50,5x:25');
});
afterAll(() => {
    vi.unstubAllEnvs();
});

// ============================================================
// parsePartialSellTargets
// ============================================================
describe('parsePartialSellTargets', () => {
    it('parses "2x:50,5x:25" into sorted PartialTier array', () => {
        const result = parsePartialSellTargets('2x:50,5x:25');
        expect(result).toEqual([
            { multiple: 2, percent: 50 },
            { multiple: 5, percent: 25 },
        ]);
    });

    it('returns empty array for empty string', () => {
        expect(parsePartialSellTargets('')).toEqual([]);
    });

    it('returns empty array for undefined', () => {
        expect(parsePartialSellTargets(undefined)).toEqual([]);
    });

    it('throws on total percentage >= 100%', () => {
        expect(() => parsePartialSellTargets('2x:60,5x:50')).toThrow(/must be < 100%/);
    });

    it('sorts tiers by multiple ascending', () => {
        const result = parsePartialSellTargets('5x:25,2x:50');
        expect(must(result[0], 'tier 0').multiple).toBe(2);
        expect(must(result[1], 'tier 1').multiple).toBe(5);
    });

    // Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): strict entries.
    it('refuses a tier multiple of 1 or below (it would sell at the first tick)', () => {
        expect(() => parsePartialSellTargets('0.5x:50')).toThrow(/Invalid PARTIAL_SELL_TARGETS entry: "0.5x:50"/);
        expect(() => parsePartialSellTargets('1x:50')).toThrow(/Invalid PARTIAL_SELL_TARGETS entry/);
    });

    it('refuses a malformed entry instead of reading its numeric prefix', () => {
        expect(() => parsePartialSellTargets('2abc:50')).toThrow(/Invalid PARTIAL_SELL_TARGETS entry/);
        expect(() => parsePartialSellTargets('2x:50pct')).toThrow(/Invalid PARTIAL_SELL_TARGETS entry/);
        expect(() => parsePartialSellTargets('2x:12.5')).toThrow(/Invalid PARTIAL_SELL_TARGETS entry/);
        expect(parsePartialSellTargets('2.5x:30')).toEqual([{ multiple: 2.5, percent: 30 }]);
        expect(parsePartialSellTargets('3:20')).toEqual([{ multiple: 3, percent: 20 }]);
    });
});

// ============================================================
// computeUrgencyMultiplier
// ============================================================
describe('computeUrgencyMultiplier', () => {
    const windowMs = 30 * 60 * 1000; // 30 minutes

    it('returns 1.0 at t=0 (urgencyStartTs === nowMs)', () => {
        const result = computeUrgencyMultiplier(1000, 1000, windowMs);
        expect(result).toBe(1.0);
    });

    it('returns ~0.5 at half the urgency window', () => {
        const result = computeUrgencyMultiplier(1000, 1000 + windowMs / 2, windowMs);
        expect(result).toBeCloseTo(0.5, 2);
    });

    it('returns 0.0 at the urgency window end', () => {
        const result = computeUrgencyMultiplier(1000, 1000 + windowMs, windowMs);
        expect(result).toBe(0.0);
    });

    it('returns 0.0 past the urgency window', () => {
        const result = computeUrgencyMultiplier(1000, 1000 + windowMs * 2, windowMs);
        expect(result).toBe(0.0);
    });

    it('returns 1.0 when nowMs is before urgencyStartTs', () => {
        const result = computeUrgencyMultiplier(2000, 1000, windowMs);
        expect(result).toBe(1.0);
    });
});

// ============================================================
// computeEffectiveTrailingPct
// ============================================================
describe('computeEffectiveTrailingPct', () => {
    it('returns base pct when vol=1.0 and urgency=1.0', () => {
        const result = computeEffectiveTrailingPct(15, 1.0, 1.0, 5, 40);
        expect(result).toBe(15);
    });

    it('widens trailing stop with high volatility multiplier', () => {
        const result = computeEffectiveTrailingPct(15, 2.0, 1.0, 5, 40);
        expect(result).toBe(30); // 15 * 2.0 * 1.0 = 30
    });

    it('tightens trailing stop with low urgency multiplier', () => {
        const result = computeEffectiveTrailingPct(15, 1.0, 0.5, 5, 40);
        expect(result).toBe(7.5); // 15 * 1.0 * 0.5 = 7.5
    });

    it('clamps to min pct', () => {
        const result = computeEffectiveTrailingPct(15, 1.0, 0.1, 5, 40);
        expect(result).toBe(5); // 15 * 0.1 = 1.5, clamped to min 5
    });

    it('clamps to max pct', () => {
        const result = computeEffectiveTrailingPct(15, 3.0, 1.0, 5, 40);
        expect(result).toBe(40); // 15 * 3.0 = 45, clamped to max 40
    });
});

// ============================================================
// getUnfilledTiers
// ============================================================
describe('getUnfilledTiers', () => {
    const tiers = createMockTiers(); // [{multiple:2,percent:50},{multiple:5,percent:25}]

    it('returns tiers reached by currentMultiple but not in completedIndices', () => {
        const result = getUnfilledTiers(tiers, new Set(), 3.0);
        expect(result).toHaveLength(1);
        expect(must(result[0], 'tier 0').tier.multiple).toBe(2.0);
        expect(must(result[0], 'tier 0').index).toBe(0);
    });

    it('returns empty when all tiers completed', () => {
        const result = getUnfilledTiers(tiers, new Set([0, 1]), 6.0);
        expect(result).toHaveLength(0);
    });

    it('returns all missed tiers on price gap (currentMultiple=6, both 2x and 5x)', () => {
        const result = getUnfilledTiers(tiers, new Set(), 6.0);
        expect(result).toHaveLength(2);
        expect(must(result[0], 'tier 0').tier.multiple).toBe(2.0);
        expect(must(result[1], 'tier 1').tier.multiple).toBe(5.0);
    });

    it('excludes already-completed tiers', () => {
        const result = getUnfilledTiers(tiers, new Set([0]), 6.0);
        expect(result).toHaveLength(1);
        expect(must(result[0], 'tier 0').tier.multiple).toBe(5.0);
    });

    it('returns empty when price below all tiers', () => {
        const result = getUnfilledTiers(tiers, new Set(), 1.5);
        expect(result).toHaveLength(0);
    });

    it('returns a tier at exactly its multiple', () => {
        expect(getUnfilledTiers(tiers, new Set(), 5.0).map((t) => t.index)).toEqual([0, 1]);
    });
});

// ============================================================
// calculatePartialSellAmount
// ============================================================
describe('calculatePartialSellAmount', () => {
    it('calculates amount from original buy amount using BigInt math', () => {
        const original = 1000000000000000000n; // 1e18
        const tiers = [{ tier: { multiple: 2, percent: 50 }, index: 0 }];
        const result = calculatePartialSellAmount(original, tiers);
        expect(result).toBe(500000000000000000n); // 50% of 1e18
    });

    it('combines percentages for multi-tier gap sell', () => {
        const original = 1000000000000000000n; // 1e18
        const tiers = [
            { tier: { multiple: 2, percent: 50 }, index: 0 },
            { tier: { multiple: 5, percent: 25 }, index: 1 },
        ];
        const result = calculatePartialSellAmount(original, tiers);
        expect(result).toBe(750000000000000000n); // 75% of 1e18
    });

    it('returns 0n for empty tiers array', () => {
        const original = 1000000000000000000n;
        const result = calculatePartialSellAmount(original, []);
        expect(result).toBe(0n);
    });
});

// ============================================================
// VolatilityTracker
// ============================================================
describe('VolatilityTracker', () => {
    it('returns multiplier 1.0 with insufficient samples', () => {
        const tracker = new VolatilityTracker(60, 12, 0.03);
        for (let i = 0; i < 5; i++) tracker.addSample(1000);
        expect(tracker.getMultiplier()).toBe(1.0);
    });

    it('returns > 1.0 for high volatility price sequence', () => {
        const tracker = new VolatilityTracker(60, 5, 0.03);
        for (const price of priceSequences.highVolatility) {
            tracker.addSample(price);
        }
        // High volatility should produce multiplier > 1.0
        expect(tracker.getMultiplier()).toBeGreaterThan(1.0);
    });

    it('returns ~1.0 for low volatility price sequence', () => {
        const tracker = new VolatilityTracker(60, 5, 0.03);
        for (const price of priceSequences.lowVolatility) {
            tracker.addSample(price);
        }
        const mult = tracker.getMultiplier();
        // Low volatility should be close to 1.0
        expect(mult).toBeGreaterThanOrEqual(1.0);
        expect(mult).toBeLessThan(1.5);
    });

    it('respects maxSamples circular buffer limit', () => {
        const maxSamples = 5;
        const tracker = new VolatilityTracker(maxSamples, 3, 0.03);
        for (let i = 0; i < 10; i++) {
            tracker.addSample(1000 + i);
        }
        // After 10 samples with max 5, only last 5 should be kept
        const serialized: unknown = JSON.parse(tracker.toJSON());
        expect(serialized).toHaveLength(maxSamples);
    });

    it('serializes to JSON and deserializes correctly', () => {
        const tracker = new VolatilityTracker(60, 5, 0.03);
        for (const price of priceSequences.highVolatility) {
            tracker.addSample(price);
        }
        const json = tracker.toJSON();
        const restored = VolatilityTracker.fromJSON(json, 60, 5, 0.03);
        expect(restored.getMultiplier()).toBe(tracker.getMultiplier());
    });

    it('computes from exactly the minimum number of samples on, and gives 1.0 for prices of 0', () => {
        const tracker = new VolatilityTracker(60, 3, 0.03);
        tracker.addSample(1000);
        tracker.addSample(2000);
        expect(tracker.getMultiplier()).toBe(1.0);
        tracker.addSample(1000);
        expect(tracker.getMultiplier()).toBeCloseTo(11.785, 3); // stddev 471.40 / mean 1333.33 / 0.03
        expect(VolatilityTracker.fromJSON('[0,0,0]', 60, 3, 0.03).getMultiplier()).toBe(1.0);
    });

    it('restores the newest samples up to the limit, and none from a stored value that is not a list', () => {
        expect(VolatilityTracker.fromJSON('[1,2,3,4,5]', 3).toJSON()).toBe('[3,4,5]');
        expect(VolatilityTracker.fromJSON('"123"', 3).toJSON()).toBe('[]');
    });
});

// ============================================================
// serializeExitState / deserializeExitState
// ============================================================
describe('State persistence', () => {
    it('round-trips ExitStateData through serialize/deserialize', () => {
        const tracker = new VolatilityTracker(60, 5, 0.03);
        for (const price of [1000, 1200, 1100]) {
            tracker.addSample(price);
        }

        const state = {
            tradeId: 42,
            entryPrice: 1000,
            highWaterMark: 2500,
            trailingActivated: true,
            completedTierIndices: new Set([0]),
            originalTokenAmount: 1000000000000000000n,
            urgencyStartTs: Date.now() - 10 * 60 * 1000,
            volatilityTracker: tracker,
        };

        // Plan 24-17 Task 9 (AUD-EXIT-025, D-36): completed tiers are stored by target value against the
        // targets in force, so this test runs with one tier configured (2x) and restores the list after.
        // Plan 27-19 (D-16): exitConfig is a read-only stand-in, so the list is changed in place and restored.
        const savedTiers = [...exitConfig.partialSellTiers];
        exitConfig.partialSellTiers.splice(0, exitConfig.partialSellTiers.length, { multiple: 2, percent: 50 });
        try {
            const serialized = serializeExitState(state);
            expect(serialized.tradeId).toBe(42);
            expect(serialized.trailingActivated).toBe(1);
            expect(serialized.partialTiersCompleted).toBe('[]');
            expect(serialized.partialTiersCompletedTargets).toBe('["2"]');
            expect(serialized.tiersLegacy).toBe(0);
            expect(serialized.originalTokenAmount).toBe('1000000000000000000');

            // Deserialize as if from DB
            const row = {
                trade_id: serialized.tradeId,
                entry_price: serialized.entryPrice,
                high_water_mark: serialized.highWaterMark,
                trailing_activated: serialized.trailingActivated,
                partial_tiers_completed: serialized.partialTiersCompleted,
                partial_tiers_completed_targets: serialized.partialTiersCompletedTargets,
                tiers_legacy: serialized.tiersLegacy,
                original_token_amount: serialized.originalTokenAmount,
                urgency_start_ts: serialized.urgencyStartTs,
                volatility_samples: serialized.volatilitySamples,
            };

            const deserialized = deserializeExitState(row);
            expect(deserialized.tradeId).toBe(42);
            expect(deserialized.entryPrice).toBe(1000);
            expect(deserialized.highWaterMark).toBe(2500);
            expect(deserialized.trailingActivated).toBe(true);
            expect(deserialized.completedTierIndices.has(0)).toBe(true);
            expect(deserialized.completedTierIndices.size).toBe(1);
            expect(deserialized.tiersLegacy).toBe(false);
            expect(deserialized.originalTokenAmount).toBe(1000000000000000000n);
        } finally {
            exitConfig.partialSellTiers.splice(0, exitConfig.partialSellTiers.length, ...savedTiers);
        }
    });

    it('handles empty completedTierIndices', () => {
        const row = createMockExitStateRow();
        row.partial_tiers_completed = '[]';
        row.partial_tiers_completed_targets = '[]'; // plan 24-17 Task 9 (D-36): completed tiers are read by target value
        const deserialized = deserializeExitState(row);
        expect(deserialized.completedTierIndices.size).toBe(0);
    });

    it('preserves BigInt originalTokenAmount', () => {
        const row = createMockExitStateRow();
        const deserialized = deserializeExitState(row);
        expect(typeof deserialized.originalTokenAmount).toBe('bigint');
        expect(deserialized.originalTokenAmount).toBe(1000000000000000000n);
    });

    it('handles corrupt JSON gracefully in partial_tiers_completed', () => {
        // Plan 24-17 Task 9 (D-36): completed tiers are read from the target list; a corrupt one reads as
        // none. A corrupt legacy list on a row with no target list (pre-upgrade) is never read as indices:
        // the row's partial tiers are suspended.
        const row = createMockExitStateRow();
        row.partial_tiers_completed_targets = 'not-json';
        const deserialized = deserializeExitState(row);
        expect(deserialized.completedTierIndices.size).toBe(0);
        const legacy = createMockExitStateRow();
        legacy.partial_tiers_completed = 'not-json';
        legacy.partial_tiers_completed_targets = null;
        const fromLegacy = deserializeExitState(legacy);
        expect(fromLegacy.completedTierIndices.size).toBe(0);
        expect(fromLegacy.tiersLegacy).toBe(true);
    });

    // Phase 28 plan 28-49 (TEST-09): the targets in force below are 2x and 5x (PARTIAL_SELL_TARGETS above).
    const stateWith = (overrides: Partial<ExitStateData>): ExitStateData => ({
        ...createMockExitState(),
        volatilityTracker: new VolatilityTracker(),
        ...overrides,
    });
    const rowWith = (overrides: Partial<ExitStateRow>): ExitStateRow => ({ ...createMockExitStateRow(), ...overrides });

    it('refuses to serialize a position known only by its buy intent', () => {
        expect(() => serializeExitState(stateWith({ ref: { kind: 'intent', intentId: 7 } }))).toThrow(/has no trades row/);
    });

    it('stores and restores the token decimals and the sell tax, and keeps them unknown when they were not measured', () => {
        const stored = serializeExitState(stateWith({ tokenDecimals: 9, sellTaxBps: 500 }));
        expect([stored.tokenDecimals, stored.sellTaxBps]).toEqual([9, 500]);
        const none = serializeExitState(stateWith({}));
        expect([none.tokenDecimals, none.sellTaxBps]).toEqual([null, null]);

        const restored = deserializeExitState(rowWith({ token_decimals: 9, sell_tax_bps: 500 }));
        expect([restored.tokenDecimals, restored.sellTaxBps]).toEqual([9, 500]);
        const older = createMockExitStateRow();
        Reflect.deleteProperty(older, 'token_decimals');
        Reflect.deleteProperty(older, 'sell_tax_bps');
        for (const row of [createMockExitStateRow(), older]) {
            const state = deserializeExitState(row);
            expect('tokenDecimals' in state || 'sellTaxBps' in state).toBe(false);
        }
    });

    it('keeps a sold target that is no longer configured, both when stored and when restored', () => {
        // Index 7 names no configured tier, so it stores nothing.
        const stored = serializeExitState(stateWith({ completedTierIndices: new Set([0, 7]), extraCompletedTargets: ['3'] }));
        expect(stored.partialTiersCompletedTargets).toBe('["3","2"]');

        const restored = deserializeExitState(rowWith({ trailing_activated: 0, partial_tiers_completed_targets: '["2","3"]' }));
        expect([...restored.completedTierIndices]).toEqual([0]);
        expect(restored.extraCompletedTargets).toEqual(['3']);
        expect(restored.trailingActivated).toBe(false);
        // A stored value that is not a list names no target.
        expect(deserializeExitState(rowWith({ partial_tiers_completed_targets: '"2"' })).completedTierIndices.size).toBe(0);
    });

    it('suspends the partial tiers of a flagged row and of a non-empty index list without targets, and of no other row', () => {
        const flagged = deserializeExitState(rowWith({ tiers_legacy: 1, partial_tiers_completed_targets: '["2"]' }));
        expect([flagged.tiersLegacy, flagged.completedTierIndices.size, flagged.extraCompletedTargets]).toEqual([true, 0, ['2']]);

        const noTargets = createMockExitStateRow();
        Reflect.deleteProperty(noTargets, 'partial_tiers_completed_targets');
        expect(deserializeExitState({ ...noTargets, partial_tiers_completed: '[0]' }).tiersLegacy).toBe(true);
        // With a target list the index list is not read; an empty or missing one names no sold tier.
        expect(deserializeExitState(rowWith({ partial_tiers_completed: '[0]' })).tiersLegacy).toBe(false);
        const empty = deserializeExitState(rowWith({ partial_tiers_completed: ' [] ', partial_tiers_completed_targets: null }));
        expect([empty.tiersLegacy, empty.extraCompletedTargets]).toEqual([false, []]);
        const noList = createMockExitStateRow();
        Reflect.deleteProperty(noList, 'partial_tiers_completed');
        expect(deserializeExitState(noList).legacyTierList).toBe('[]');
    });

    it('marks a sold target by its configured tier, and keeps one that is not configured once', () => {
        const state = stateWith({});
        markTargetsCompleted(state, ['2', '3', '3']);
        expect([...state.completedTierIndices]).toEqual([0]);
        expect(state.extraCompletedTargets).toEqual(['3']);
    });
});

// ============================================================
// Fixture smoke test
// ============================================================
describe('Fixtures', () => {
    it('fixture factories produce valid objects', () => {
        const state = createMockExitState();
        expect(state.tradeId).toBe(1);
        expect(state.entryPrice).toBe(1000);

        const tiers = createMockTiers();
        expect(tiers).toHaveLength(2);
        expect(must(tiers[0], 'tier 0').multiple).toBe(2.0);

        const row = createMockExitStateRow();
        expect(row.trade_id).toBe(1);

        expect(priceSequences.trailingStopTrigger).toHaveLength(8);
    });
});
