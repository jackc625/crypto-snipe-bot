// test/realpath/triage/AUD-SCRIPTS-012.test.ts
// Phase 24 plan 24-22 Task 3 (card OD-75, D-120): AUD-SCRIPTS-012 (24-REVIEW.md WR-54, S2).
//
// The finding: the AC-06 flip gate (scripts/check-knownbug-flips.ts) ignores Vitest's own failure
// signals. classifyReport reads only testResults[].assertionResults and a file-level
// status 'failed'; the report's `success` and `numFailedTestSuites` are never read, and in --head
// mode runRealpath reads only the wrapper's verdict line, never its exit status (the wrapper passes
// Vitest's exit status through). A run that Vitest itself calls failed, with no failed assertion in
// any file, therefore reads FLIPS OK and exits 0.
//
// How: the reviewer's case, on the real classifyReport and judgeFlips with an in-memory report: one
// realpath file, every assertion passed, `success: false`, `numFailedTestSuites: 0`.
//   Correct:  the gate does not pass (judgeFlips exit code 1).
//   Observed: FLIPS OK, exit code 0.
//
// Nothing here runs git, a test runner or the network; the fixture paths are never read.

import { describe, it } from 'vitest';
import * as path from 'node:path';
import { classifyReport, judgeFlips } from '../../../scripts/check-knownbug-flips';
import { knownBug } from '../harness/knownBug';

/** A repository root the classifier only uses to make report paths relative (never read). */
const ROOT = path.resolve(path.sep, 'csb-flips-fixture-root');

const passed = (title: string) => ({ ancestorTitles: ['fixture'], title, fullName: `fixture ${title}`, status: 'passed', failureMessages: [] });

/** The reviewer's report: every assertion passed, yet Vitest says the run failed. */
function report(): Record<string, unknown> {
    return {
        numTotalTestSuites: 2,
        numPassedTestSuites: 2,
        numFailedTestSuites: 0,
        numPendingTestSuites: 0,
        numTotalTests: 2,
        numPassedTests: 2,
        numFailedTests: 0,
        success: false,
        testResults: [
            {
                name: path.join(ROOT, 'test', 'realpath', 'scenarios', 'fixture.test.ts'),
                status: 'passed',
                message: '',
                assertionResults: [passed('first'), passed('second')],
            },
        ],
    };
}

describe('AUD-SCRIPTS-012: the flip gate and a report Vitest marks failed with no failed assertion', () => {
    it('a report with success false, numFailedTestSuites 0 and every assertion passed does not read FLIPS OK', (ctx) => {
        const v = judgeFlips(classifyReport(report(), ROOT), []);
        knownBug(ctx, 'AUD-SCRIPTS-012', {
            claim: 'failed-run-without-failed-assertion-passes',
            correct: { flipsOk: false },
            observed: { flipsOk: true },
            actual: { flipsOk: v.code === 0 },
            expectedPlain: 'A run Vitest reports as failed (success false), with no failed assertion, fails the flip gate.',
            actualPlain: 'The gate reads only the assertions, so it prints FLIPS OK and exits 0.',
        });
    });
});
