// test/realpath/triage/AUD-DB-029.test.ts
// Phase 24 plan 24-23 Task 5 (card OD-53, D-120): AUD-DB-029 (24-REVIEW.md WR-30, S2).
//
// The finding: src/utils/envNumber.ts ANTIRUG_LP_REMOVAL_PCT allows max 100. The detector trips
// signal 1 on lpRemovedPct > lpRemovalPct (src/anti-rug/detector.ts), and lpRemovedPct is at most
// 100, so <CHAIN>_ANTIRUG_LP_REMOVAL_PCT=100 means signal 1 can never fire, even when all the LP is
// pulled. The exit percentages in the same file are capped at 99 for exactly this reason.
//
// How: the reviewer's value on the real functions, no scenario: readChainEnvNumber (what
// src/chainRegistry.ts reads the per-chain anti-rug settings through) and collectEnvProblems (the
// R10 preflight's settings stage) on test/.env.test's environment plus ETH_ANTIRUG_LP_REMOVAL_PCT=100.
//   Correct:  the value is refused naming the key, and the settings check reports it.
//   Observed: it is read as 100, and nothing is reported.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { collectEnvProblems, readChainEnvNumber } from '../../../src/utils/envNumber';
import { knownBug } from '../harness/knownBug';

describe('AUD-DB-029: ANTIRUG_LP_REMOVAL_PCT=100 is accepted and turns off anti-rug signal 1', () => {
    it('an LP-removal threshold of 100 is refused and reported', (ctx) => {
        expect(collectEnvProblems(process.env).errors, 'test/.env.test itself has no settings problem').toEqual([]);
        const env = { ...process.env, ETH_ANTIRUG_LP_REMOVAL_PCT: '100' };
        let read: string;
        try {
            read = String(readChainEnvNumber('ETH', 'ANTIRUG_LP_REMOVAL_PCT', env));
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            read = message.includes('ETH_ANTIRUG_LP_REMOVAL_PCT') ? 'refused naming the key' : `threw: ${message}`;
        }
        const reported = collectEnvProblems(env).errors.map((e) => e.key);
        knownBug(ctx, 'AUD-DB-029', {
            claim: 'lp-removal-100-accepted',
            correct: { read: 'refused naming the key', reported: ['ETH_ANTIRUG_LP_REMOVAL_PCT'] },
            observed: { read: '100', reported: [] },
            actual: { read, reported },
            expectedPlain: 'ETH_ANTIRUG_LP_REMOVAL_PCT=100 is refused by the parser and reported by the settings check, because a threshold of 100 can never be exceeded.',
            actualPlain: 'The value 100 is accepted, so anti-rug signal 1 can never fire on that chain.',
        });
    });
});
