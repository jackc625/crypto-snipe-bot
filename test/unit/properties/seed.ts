// test/unit/properties/seed.ts
// Phase 28 plan 28-46 (TEST-08, AC-31, D-17): the seed rule of every property test. CI replays one fixed seed; a local
// run gets a fresh one from fast-check. A failure prints its seed, its path and the smallest failing input: it is a
// finding (NAC-7), and that input becomes a permanent case; the test is never run again until it passes.

/** The fast-check parameters of a property: the fixed seed when CI is set, none (a fresh seed) otherwise. */
export function propertyParams(): { seed?: number } {
    return process.env.CI ? { seed: 20261221 } : {};
}
