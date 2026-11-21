// test/realpath/triage/AUD-SCRIPTS-015.test.ts
// Phase 24 plan 24-22 Task 4 (card OD-75, D-120): AUD-SCRIPTS-015 (24-REVIEW.md WR-57, S3).
//
// The finding: scripts/check-commit-taxonomy.ts says (header, the 34c1020d message, D-225) that every
// Ratifies line other than a valid ratification is a ratification-invalid violation, but judgeHistory
// collects only lines that match `^Ratifies: ([0-9a-f]{40})\s*$` exactly, only on judged non-merge
// behavior: commits. A short SHA, upper-case hex, two spaces, a lower-case key or trailing text is
// dropped silently, a Ratifies line on a non-behavior commit is ignored, and merges are never
// scanned. The gate still fails on the original violation (fail closed), but the operator is never
// told that or why the ratification was rejected.
//
// How: the reviewer's forms on the real judgeHistory, run on a throwaway history built in one railed
// child (fixtures/ratifiesFormsChild.ts, which uses the check's own Fixture because a test may not
// start git; its own rail ledger checked). After R, a re-record under a non-behavior subject, each
// form is one commit carrying one Ratifies-shaped line that names R (see the fixture header).
//   Correct:  every form is reported: a ratification-invalid violation names that commit.
//   Observed before the 24-22 fix: only the side-branch ratifier (well-formed, but not descended
//             from R) is reported; the other seven are dropped silently.
// Since the fix judgeHistory reads every Ratifies-shaped line (any case or spacing) on a judged
// commit or a merge of the range and reports each one that is malformed, on a non-behavior commit or
// on a merge as ratification-invalid with its reason; the claim below is a fixedBug.
// The setup fact before the marker: R keeps its protected-change-not-behavior violation and nothing
// is ratified (true under the bug and the fix).
//
// Nothing here touches the network, data/ or this repository's history.

import { describe, expect, it, onTestFailed } from 'vitest';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild } from '../../rails/spawnRailedChild';
import { fixedBug } from '../harness/fixedBug';
import { describeRun, expectRailedLoopbackOnly, newCaseId, TS_NODE_BIN } from './fixtures/childCase';

const FIXTURE = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'fixtures', 'ratifiesFormsChild.ts');
// About 40 git calls plus ts-node start-up: a few seconds alone, more under the full parallel run.
const CHILD_TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 130_000;

const FORMS = ['short-sha', 'upper-case-hex', 'two-spaces', 'lower-case-key', 'trailing-text', 'non-behavior', 'side-branch', 'behavior-merge'] as const;

interface Judged {
    r: string;
    forms: Record<string, string>;
    violations: { sha: string; code: string; message: string }[];
    ratified: unknown[];
}

describe('AUD-SCRIPTS-015: malformed or misplaced Ratifies lines and the commit check', () => {
    it('every Ratifies-shaped line that does not validly ratify is reported as ratification-invalid', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const ledgerRunId = newCaseId('scripts015');
        const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', FIXTURE], { ledgerRunId, timeoutMs: CHILD_TIMEOUT_MS });
        onTestFailed(() => {
            console.error(`[AUD-SCRIPTS-015] ${describeRun(run)}`);
        });
        expect(run.stdout, 'the fixture reported no setup error').not.toContain('FIXTURE_SETUP_ERROR');
        expect(run.status, 'the child exited 0').toBe(0);
        expectRailedLoopbackOnly(ledgerRunId);
        const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('FORMS_JUDGED '));
        expect(line, 'the child printed FORMS_JUDGED').toBeDefined();
        const j = JSON.parse((line as string).slice('FORMS_JUDGED '.length)) as Judged;

        // Setup fact (bug and fix alike): R keeps its violation and nothing is ratified.
        expect(j.violations.filter((v) => v.sha === j.r).map((v) => v.code)).toEqual(['protected-change-not-behavior']);
        expect(j.ratified).toEqual([]);
        expect(Object.keys(j.forms).sort()).toEqual([...FORMS].sort());

        const reported = Object.fromEntries(FORMS.map((f) => [f, j.violations.some((v) => v.sha === j.forms[f] && v.code === 'ratification-invalid')]));
        // closes-finding: AUD-SCRIPTS-015
        fixedBug(ctx, 'AUD-SCRIPTS-015', {
            claim: 'malformed-ratifies-lines-dropped-silently',
            correct: Object.fromEntries(FORMS.map((f) => [f, true])),
            actual: reported,
        });
        // Correct-behavior detail: each report names its reason.
        const reason = (f: string) => j.violations.find((v) => v.sha === j.forms[f] && v.code === 'ratification-invalid')?.message ?? '';
        for (const f of ['short-sha', 'upper-case-hex', 'two-spaces', 'lower-case-key', 'trailing-text']) expect(reason(f), f).toContain('malformed line');
        expect(reason('non-behavior')).toContain('not behavior:');
        expect(reason('behavior-merge')).toContain('on a merge commit');
        expect(reason('side-branch')).toContain('is not an ancestor of this commit');
    });
});
