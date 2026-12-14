// test/realpath/triage/AUD-SCRIPTS-011.test.ts
// Phase 24 plan 24-22 Task 1 (card OD-75, D-120): AUD-SCRIPTS-011 (24-REVIEW.md CR-18, S2).
//
// The finding: scripts/revert-proof.ts validateProofRecord judges a `kind: 'finding'` proof record.
// For an ID that no commit in <frozen_at_sha>..HEAD names in a `Fixes:` trailer, a record with
// `fixCommits: []`, no `provedAt` and two clean GREEN runs skips every check that proves anything:
// the fixCommits comparison passes ([] equals []), the consecutiveness and provedAt === last-fix
// checks sit inside `if (want.length)`, and the claims, testFiles, testFileSha256, assertions and
// two labelled RED runs sit inside `if (provedAt is a 40-hex SHA)`. The record validates, so
// check.ts p24Closure (judgeProofFile(..., 'finding')) could close a fixed population entry with
// no proof that its test ever failed. proveFinding never writes such a record (with no fix commit
// it writes kind 'no-fix-commit'), so nothing legitimate needs this path.
//
// How: the reviewer's case, run on the real validator with in-memory repository facts (the same
// ProofFacts interface the validator's own self-tests inject): a range with one non-merge commit
// that carries no Fixes: trailer, HEAD and the frozen SHA known, and the record above.
//   Correct:  the record is INVALID (validateProofRecord returns at least one problem).
//   Observed before the 24-22 fix: it is valid (validateProofRecord returns []).
// Since the fix the validator refuses a finding record with no fix commit in the range and one whose
// provedAt is not a full SHA; the claim below is a fixedBug.
//
// Nothing here runs git, a test runner or the network.

import { describe, expect, it } from 'vitest';
import { validateProofRecord, type ProofFacts } from '../../../scripts/revert-proof.ts';
import { fixedBug } from '../harness/fixedBug.ts';

const FROZEN = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const ID = 'AUD-TX-901';

/** A range whose one non-merge commit carries no Fixes: trailer for ID. */
function facts(): ProofFacts {
    return {
        frozenAtSha: FROZEN,
        headSha: HEAD,
        firstParent: [OTHER, HEAD],
        bodies: new Map([
            [OTHER, 'docs(24-22): a commit that fixes nothing\n'],
            [HEAD, 'test(24-22): another commit that fixes nothing\n'],
        ]),
        isAncestor: (a: string, b: string) => b === HEAD && [FROZEN, OTHER, HEAD].includes(a),
        fileAt: () => null,
        fixedBugFilesAt: () => [],
        changedPathsOf: () => [],
    };
}

const cleanWrapper = { verdict: 'untouched', ledgerOk: true, nonLoopbackAllowed: 0, telegramAllowed: 0, runId: 'vpu-fixture' };
const greenRun = { exitCode: 0, failed: 0, skipped: 0, total: 1, unlabelledFailures: [], labelledClaims: [], wrapper: cleanWrapper };

/** The reviewer's record: kind finding, fixCommits [], no provedAt, two clean GREEN runs. */
function handRecord(): Record<string, unknown> {
    return {
        id: ID,
        kind: 'finding',
        result: 'pass',
        head: HEAD,
        frozenAtSha: FROZEN,
        fixCommits: [],
        startedAt: '2026-11-20T00:00:00.000Z',
        finishedAt: '2026-11-20T00:00:01.000Z',
        green: [greenRun, { ...greenRun, wrapper: { ...cleanWrapper, runId: 'vpu-fixture-2' } }],
    };
}

describe('AUD-SCRIPTS-011: validateProofRecord and a finding record with no fix commit and no provedAt', () => {
    it('a kind finding record with fixCommits [], no provedAt and two clean GREEN runs is INVALID', (ctx) => {
        const problems = validateProofRecord(handRecord(), facts(), ID);
        // closes-finding: AUD-SCRIPTS-011
        fixedBug(ctx, 'AUD-SCRIPTS-011', {
            claim: 'finding-record-without-fix-commit-validates',
            correct: { recordValid: false },
            actual: { recordValid: problems.length === 0 },
        });
        // Correct-behavior details: both refusals the fix adds name their reason.
        expect(problems.some((p) => p.includes(`carries "Fixes: ${ID}"; a finding record needs at least one fix commit`))).toBe(true);
        expect(problems.some((p) => p.startsWith('provedAt undefined must be the full SHA of the last fix commit'))).toBe(true);
    });
});
