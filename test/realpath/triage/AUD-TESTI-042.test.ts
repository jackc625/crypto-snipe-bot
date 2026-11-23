// test/realpath/triage/AUD-TESTI-042.test.ts
// Phase 24 plan 24-28 slice 4: AUD-TESTI-042 (S4, test hygiene).
//
// The finding: four realpath cases declare no limit of their own, so each runs under the realpath project's
// testTimeout (15 000 ms, vitest.config.ts), and each reached it under load in the 24-28 slice 3 executor's runs:
//   - test/realpath/triage/AUD-API-001.test.ts "force-sell-skips-failed-held",
//   - test/realpath/triage/AUD-API-016.test.ts "quote-fail-shows-hwm",
//   - test/realpath/triage/AUD-API-017.test.ts "daily-loss-gauge-mixed-units"
//     (these three timed out at 15 054 to 15 170 ms in the pinned set's first run, with tsc runs on the machine),
//   - test/realpath/recordingsGuard.test.ts "every recording under test/realpath/recordings passes ..."
//     (timed out at 16 723 ms in the whole realpath run, with the machine critically low on memory).
// Each passes alone in 3 to 6 s, so the gate runs could fail on load alone.
//
// How: the test reads each case's own declaration (the TypeScript AST of its file, the subject of this finding: its
// limit is the defect) and the realpath project's default from vitest.config.ts.
//   Correct:  the case declares a limit of its own of at least twice its recorded time under load.
//   Observed before the 24-28 fix: no limit of its own; the project default 15 000 ms applies, under that time.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
/** The largest time recorded for the three API cases when they timed out (24-28 slice 3, the pinned set's first run). */
const RECORDED_API_MS = 15_170;
/** The recordings guard case's recorded time in the whole realpath run that timed out (24-28 slice 3). */
const RECORDED_GUARD_MS = 16_723;

/** The realpath project's testTimeout, read from vitest.config.ts. */
function projectDefaultMs(): number {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'vitest.config.ts'), 'utf8');
    const m = /name: 'realpath',\s*include: \['test\/realpath\/\*\*\/\*\.test\.ts'\],\s*testTimeout: (\d[\d_]*)/.exec(text);
    expect(m, "the realpath project's testTimeout in vitest.config.ts").not.toBeNull();
    return Number(m![1].replace(/_/g, ''));
}

/** The limit one case declares itself (an options object's timeout, or a numeric last argument), or null. */
function declaredLimitMs(relFile: string, titlePrefix: string): number | null {
    const file = path.join(REPO_ROOT, relFile);
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const found: ts.CallExpression[] = [];
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'it' && n.arguments.length >= 2) {
            const title = n.arguments[0];
            if (ts.isStringLiteralLike(title) && title.text.startsWith(titlePrefix)) found.push(n);
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(found, `one case "${titlePrefix}..." in ${relFile}`).toHaveLength(1);
    let limit: number | null = null;
    for (const a of found[0].arguments.slice(1)) {
        if (ts.isObjectLiteralExpression(a)) {
            for (const p of a.properties) {
                if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'timeout' && ts.isNumericLiteral(p.initializer)) limit = Number(p.initializer.text.replace(/_/g, ''));
            }
        } else if (ts.isNumericLiteral(a)) limit = Number(a.text.replace(/_/g, ''));
    }
    return limit;
}

/** Whether the case has its own limit, and whether the limit that applies covers twice its recorded time. */
function limitFacts(relFile: string, titlePrefix: string, recordedMs: number): { ownLimit: boolean; limitCoversTwiceRecorded: boolean } {
    const declared = declaredLimitMs(relFile, titlePrefix);
    const applied = declared ?? projectDefaultMs();
    return { ownLimit: declared !== null, limitCoversTwiceRecorded: applied >= 2 * recordedMs };
}

const CORRECT = { ownLimit: true, limitCoversTwiceRecorded: true };
const OBSERVED = { ownLimit: false, limitCoversTwiceRecorded: false };

describe('AUD-TESTI-042: four realpath first cases run under the 15 s project default they reached under load', () => {
    it('force-sell-case-under-project-default: AUD-API-001 "force-sell-skips-failed-held" declares a limit of its own of at least twice its recorded time', (ctx) => {
        const actual = limitFacts('test/realpath/triage/AUD-API-001.test.ts', 'force-sell-skips-failed-held:', RECORDED_API_MS);
        knownBug(ctx, 'AUD-TESTI-042', {
            claim: 'force-sell-case-under-project-default',
            correct: CORRECT,
            observed: OBSERVED,
            actual,
            expectedPlain: 'the case has its own limit, at least twice the 15 s it took under load',
            actualPlain: 'the case runs under the 15 s project default, which it reached under load',
        });
    });

    it('quote-fail-case-under-project-default: AUD-API-016 "quote-fail-shows-hwm" declares a limit of its own of at least twice its recorded time', (ctx) => {
        const actual = limitFacts('test/realpath/triage/AUD-API-016.test.ts', 'quote-fail-shows-hwm:', RECORDED_API_MS);
        knownBug(ctx, 'AUD-TESTI-042', {
            claim: 'quote-fail-case-under-project-default',
            correct: CORRECT,
            observed: OBSERVED,
            actual,
            expectedPlain: 'the case has its own limit, at least twice the 15 s it took under load',
            actualPlain: 'the case runs under the 15 s project default, which it reached under load',
        });
    });

    it('daily-loss-case-under-project-default: AUD-API-017 "daily-loss-gauge-mixed-units" declares a limit of its own of at least twice its recorded time', (ctx) => {
        const actual = limitFacts('test/realpath/triage/AUD-API-017.test.ts', 'daily-loss-gauge-mixed-units:', RECORDED_API_MS);
        knownBug(ctx, 'AUD-TESTI-042', {
            claim: 'daily-loss-case-under-project-default',
            correct: CORRECT,
            observed: OBSERVED,
            actual,
            expectedPlain: 'the case has its own limit, at least twice the 15 s it took under load',
            actualPlain: 'the case runs under the 15 s project default, which it reached under load',
        });
    });

    it('recordings-scan-case-under-project-default: the recordings guard\'s whole-folder case declares a limit of its own of at least twice its recorded time', (ctx) => {
        const actual = limitFacts('test/realpath/recordingsGuard.test.ts', 'every recording under test/realpath/recordings passes', RECORDED_GUARD_MS);
        knownBug(ctx, 'AUD-TESTI-042', {
            claim: 'recordings-scan-case-under-project-default',
            correct: CORRECT,
            observed: OBSERVED,
            actual,
            expectedPlain: 'the case has its own limit, at least twice the 16.7 s it took in the whole realpath run',
            actualPlain: 'the case runs under the 15 s project default, which its whole-run time passed',
        });
    });
});
