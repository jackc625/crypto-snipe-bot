// test/realpath/triage/AUD-DB-037.test.ts
// Phase 24 plan 24-23 Task 4 (card OD-53, D-120): AUD-DB-037 (24-REVIEW.md IN-29, S3).
//
// The finding: nothing checks that STALE_WARN_SEC is at most STALE_ERROR_SEC
// (src/utils/envNumber.ts). With STALE_WARN_SEC=900 and STALE_ERROR_SEC=600, checkStaleData reports
// every stale row as error-level only after 900 s, which silently drops the warn tier.
//
// How: the reviewer's pair on the real functions, no scenario: collectEnvProblems (the R10
// preflight's settings stage) on test/.env.test's environment plus the pair, and assertEnvNumbers
// (the boot's check, src/bot.ts) on the same environment.
//   Correct:  the pair is reported, and the boot check refuses naming both keys.
//   Observed: nothing is reported, and the boot check accepts it.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { assertEnvNumbers, collectEnvProblems } from '../../../src/utils/envNumber';
import { knownBug } from '../harness/knownBug';

describe('AUD-DB-037: STALE_WARN_SEC above STALE_ERROR_SEC is accepted', () => {
    it('a warn threshold above the error threshold is reported and refused', (ctx) => {
        expect(collectEnvProblems(process.env).errors, 'test/.env.test itself has no settings problem').toEqual([]);
        const env = { ...process.env, STALE_WARN_SEC: '900', STALE_ERROR_SEC: '600' };
        const reported = collectEnvProblems(env).errors.map((e) => e.key);
        let bootRefusal: string | null = null;
        try {
            assertEnvNumbers(env);
        } catch (err) {
            bootRefusal = err instanceof Error ? err.message : String(err);
        }
        knownBug(ctx, 'AUD-DB-037', {
            claim: 'stale-warn-above-error-accepted',
            correct: { reported: ['STALE_WARN_SEC + STALE_ERROR_SEC'], bootRefused: true },
            observed: { reported: [], bootRefused: false },
            actual: { reported, bootRefused: bootRefusal !== null && bootRefusal.includes('STALE_WARN_SEC') && bootRefusal.includes('STALE_ERROR_SEC') },
            expectedPlain: 'STALE_WARN_SEC=900 with STALE_ERROR_SEC=600 is reported by the settings check and refused by the boot check, naming both keys.',
            actualPlain: 'The reversed pair passes both checks, so the warn tier is silently lost.',
        });
    });
});
