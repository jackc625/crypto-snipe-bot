// test/unit/checkEmptyFiles.test.ts
//
// Phase 25 plan 25-04 (HYG-01, SPEC R9, AC-26, AUD-SCRIPTS-010): regression wrapper of the
// empty-file check's self-test. scripts/check-empty-files.sh must judge the staged blob, from the
// repo root, so a file staged empty is refused even when its working copy is not, a file staged
// non-empty passes even when its working copy was emptied, and a run from a subfolder gives the
// same answer. The self-test builds throwaway git repos under the OS temp folder and runs the real
// script in them with bash, so this repository is never an input. It runs in a railed child
// because git may only be started from scripts/ (test/unit/rails/spawnSites.test.ts).

import { describe, it, expect } from 'vitest';
import { spawnRailedChild } from '../rails/spawnRailedChild.ts';

const CASE_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

// Limits: six throwaway repos, about 40 git calls and seven bash runs of the script, a few
// seconds alone. The child gets 120 s and the test 130 s so a full parallel run has headroom.
const CHILD_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 130_000;

describe('check-empty-files.sh checks the staged blob from the repo root (AC-26)', () => {
    it(
        'every self-test case passes on throwaway repos',
        () => {
            const result = spawnRailedChild(process.execPath, ['scripts/check-empty-files-selftest.ts'], { timeoutMs: CHILD_TIMEOUT_MS });
            const output = `${result.stdout}\n${result.stderr}`;

            expect(result.status, output).toBe(0);
            for (const letter of CASE_LETTERS) {
                expect(result.stdout, `case (${letter})\n${output}`).toMatch(new RegExp(`^PASS \\(${letter}\\) `, 'm'));
            }
            expect(output).not.toMatch(/^FAIL/m);
            expect(result.stdout, output).toMatch(/^SELFTEST PASS$/m);
        },
        TEST_TIMEOUT_MS,
    );
});
