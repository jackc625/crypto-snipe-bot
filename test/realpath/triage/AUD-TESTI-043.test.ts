// test/realpath/triage/AUD-TESTI-043.test.ts
// Phase 24 plan 24-28 slice 4: AUD-TESTI-043 (S4, test hygiene).
//
// The finding: test/realpath/exitAttemptKillPoints.test.ts KP-E3 (fullMinedThenKilled with point 'balance') checks the
// child's stdout for the exit.receipt.decoded line as soon as the child's post-sell balanceOf read is parked on the
// simulated node. The child writes that line before it sends the read, but the line travels on the child's stdout pipe
// and the read on its loopback RPC socket, with no order between the two: the parent can see the parked read before
// the line. In the 24-28 slice 3 executor's whole realpath run (the machine critically low on memory) the case failed
// there with 'expected false to be true' (line 260) while the code under test was right (alone: 6/6).
//
// How: the test reads the case's own source (the TypeScript AST of exitAttemptKillPoints.test.ts, the subject of this
// finding: the order of its statements is the defect). In fullMinedThenKilled, between the statement that waits for
// the parked read (untilReal(() => hold.parkedNow === 1, ...)) and the expectation on exit.receipt.decoded:
//   Correct:  an awaited wait for the exit.receipt.decoded line itself (bounded, so a missing line still fails the
//             expectation that follows).
//   Observed before the 24-28 fix: no statement between them; the expectation reads the log at once.
// Since the fix, the case waits up to 10 s for each line it then expects (untilChildOp, which ends early when the
// child ends and never throws; the expectations are unchanged): the claim below is a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { must } from '../../helpers/must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const SUBJECT = path.join(REPO_ROOT, 'test', 'realpath', 'exitAttemptKillPoints.test.ts');
const DECODED = "'exit.receipt.decoded'";

/** The statements of fullMinedThenKilled's body, as source text. */
function helperStatements(): string[] {
    const sf = ts.createSourceFile(SUBJECT, fs.readFileSync(SUBJECT, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const found: ts.FunctionDeclaration[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === 'fullMinedThenKilled' && n.body) found.push(n);
        ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(found, `one fullMinedThenKilled in ${SUBJECT}`).toHaveLength(1);
    return must(must(found[0], 'found[0]').body, 'found[0].body').statements.map((s) => s.getText(sf));
}

describe("AUD-TESTI-043: KP-E3 reads the child's log before its exit.receipt.decoded line can arrive", () => {
    it('kp-e3-reads-log-before-line: between the parked balance read and the decoded expectation the case waits for the decoded line itself', (ctx) => {
        const stmts = helperStatements();
        const parked = stmts.findIndex((s) => s.startsWith('await untilReal(') && s.includes('hold.parkedNow === 1'));
        const check = stmts.findIndex((s) => s.startsWith('expect(childOp(child, ' + DECODED + '))'));
        expect(parked, 'the wait for the parked read').toBeGreaterThanOrEqual(0);
        expect(check, 'the expectation on exit.receipt.decoded').toBeGreaterThan(parked);
        const between = stmts.slice(parked + 1, check);

        // closes-finding: AUD-TESTI-043
        fixedBug(ctx, 'AUD-TESTI-043', {
            claim: 'kp-e3-reads-log-before-line',
            correct: { waitsForDecodedLine: true },
            actual: { waitsForDecodedLine: between.some((s) => s.includes('await ') && s.includes(DECODED)) },
        });
    });
});
