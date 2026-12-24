// test/realpath/triage/AUD-TESTI-041.test.ts
// Phase 24 plan 24-28 slice 2: AUD-TESTI-041 (S4, test hygiene).
//
// The finding: test/realpath/triage/AUD-ANTIRUG-005.test.ts "failed-backfill-gap-skipped" declares no limit of its own,
// so it runs under the realpath project's testTimeout (15 000 ms, vitest.config.ts) while it takes 8.5 to 10.5 s alone.
// In the 24-28 slice 2 executor's two whole realpath runs it timed out both times (the second at 15 045 ms), so the
// whole-realpath gate can fail on load alone.
//
// How: the test reads the case's own declaration (the TypeScript AST of AUD-ANTIRUG-005.test.ts, the subject of this
// finding: its limit is the defect) and the realpath project's default from vitest.config.ts.
//   Correct:  the case declares a limit of its own of at least twice its recorded whole-run time (15 045 ms).
//   Observed before the 24-28 fix: no limit of its own; the project default 15 000 ms applies, under its recorded
//             whole-run time.
// Since the fix, the case declares { timeout: 60_000 } with its measurements in a comment: the claim below is a fixedBug.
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
const SUBJECT = path.join(REPO_ROOT, 'test', 'realpath', 'triage', 'AUD-ANTIRUG-005.test.ts');
const CASE_TITLE = 'failed-backfill-gap-skipped:';
/** The case's recorded time in the whole realpath run that timed out (24-28 slice 2, the second run). */
const RECORDED_WHOLE_RUN_MS = 15_045;

/** The realpath project's testTimeout, read from vitest.config.ts. */
function projectDefaultMs(): number {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'vitest.config.ts'), 'utf8');
    const m = /name: 'realpath',\s*include: \['test\/realpath\/\*\*\/\*\.test\.ts'\],\s*testTimeout: (\d[\d_]*)/.exec(text);
    expect(m, "the realpath project's testTimeout in vitest.config.ts").not.toBeNull();
    return Number(must(must(m, 'm')[1], 'm[1]').replace(/_/g, ''));
}

/** The limit the case declares itself (an options object's timeout, or a numeric last argument), or null. */
function declaredLimitMs(): number | null {
    const sf = ts.createSourceFile(SUBJECT, fs.readFileSync(SUBJECT, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const found: ts.CallExpression[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'it' && n.arguments.length >= 2) {
            const title = must(n.arguments[0], 'title');
            if (ts.isStringLiteralLike(title) && title.text.startsWith(CASE_TITLE)) found.push(n);
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(found, `one case "${CASE_TITLE}..." in ${SUBJECT}`).toHaveLength(1);
    let limit: number | null = null;
    for (const a of must(found[0], 'found[0]').arguments.slice(1)) {
        if (ts.isObjectLiteralExpression(a)) {
            for (const p of a.properties) {
                if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'timeout' && ts.isNumericLiteral(p.initializer))
                    limit = Number(p.initializer.text.replace(/_/g, ''));
            }
        } else if (ts.isNumericLiteral(a)) limit = Number(a.text.replace(/_/g, ''));
    }
    return limit;
}

describe('AUD-TESTI-041: the anti-rug backfill-gap case runs under the 15 s project default it outgrew', () => {
    it('gap-case-under-project-default: the case declares a limit of its own of at least twice its recorded whole-run time', (ctx) => {
        const declared = declaredLimitMs();
        const applied = declared ?? projectDefaultMs();

        // closes-finding: AUD-TESTI-041
        fixedBug(ctx, 'AUD-TESTI-041', {
            claim: 'gap-case-under-project-default',
            correct: { ownLimit: true, limitCoversTwiceRecorded: true },
            actual: { ownLimit: declared !== null, limitCoversTwiceRecorded: applied >= 2 * RECORDED_WHOLE_RUN_MS },
        });
    });
});
