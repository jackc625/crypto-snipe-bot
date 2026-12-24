// test/realpath/triage/AUD-TESTI-040.test.ts
// Phase 24 plan 24-28 slice 2: AUD-TESTI-040 (S4, test hygiene; moved into Phase 24 from Phase 29).
//
// The finding: test/unit/realpathMockGate.test.ts "the real config passes with exactly the ethers alias, and the
// scan reaches the rails, the setup files and the shared helpers" checks the whole real-path tree with the gate
// scripts/check-realpath-mocks.ts. Its body does that work twice: collectReachedFiles over every real-path file and
// the setup files (parsing each one), then the gate's CLI with no arguments (quietRun([])), which collects and
// parses the same files again and checks them. Its fixed limit is 60 s. In the 24-28 slice 1 run of the full
// unit+integration projects it took 64.2 s and timed out (10.2 s alone at 331 scanned real-path files; it passed in
// the next full run), so the D-260 gate can fail on load alone.
//
// How: the test reads the unit test's own case (the TypeScript AST of test/unit/realpathMockGate.test.ts, the
// subject of this finding: its limit and what its body calls are the defect) and counts the full-tree scans in its
// body: each call of collectReachedFiles, of the gate's CLI with no arguments (run([]) or quietRun([])), or of
// scanRealpathTree is one. It compares the declared limit with the recorded full-run time of one scan (64.2 s for
// the two scans of the run that timed out, so 32.1 s each).
//   Correct:  one full-tree scan per run of the case, and that scan's recorded full-run time fits in half the limit
//             (the margin the case's own comment promises).
//   Observed before the 24-28 fix: two scans, whose recorded full-run time (64.2 s) is over the whole 60 s limit.
// Since the fix, the case makes one scan (scripts/check-realpath-mocks.ts scanRealpathTree, the CLI's own scan, each
// file parsed once and each folder's specifiers resolved once) and checks its report (reportTreeScan) under a 180 s
// limit: the claim below is a fixedBug.
// The time of one scan alone here is measured and logged as a setup fact (the RED evidence's measurement); it is not
// part of the claim, because this project's own load changes it.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing
// here mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { REALPATH_CONFIG, REALPATH_ROOT, scanRealpathTree } from '../../../scripts/check-realpath-mocks.ts';
import { must } from '../../helpers/must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const GATE_TEST = path.join(REPO_ROOT, 'test', 'unit', 'realpathMockGate.test.ts');
// The case's title since plan 26-10; it read "... with exactly the ethers alias" before.
const CASE_TITLE = 'the real config passes with no alias';
/** The recorded full unit+integration run (24-28 slice 1): 64.2 s for the case's two scans. */
const RECORDED_FULL_RUN_PER_SCAN_MS = 64_213 / 2;

interface CaseFacts {
    limitMs: number | null;
    fullTreeScans: number;
}

/** The case's declared limit and the full-tree scans its body makes, read from its AST. */
function caseFacts(): CaseFacts {
    const sf = ts.createSourceFile(GATE_TEST, fs.readFileSync(GATE_TEST, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    let found: ts.CallExpression | null = null;
    const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'it' && n.arguments.length >= 2) {
            const title = must(n.arguments[0], 'title');
            if (ts.isStringLiteralLike(title) && title.text.startsWith(CASE_TITLE)) {
                expect(found, 'one case with that title').toBeNull();
                found = n;
            }
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    const call = found as ts.CallExpression | null;
    expect(call, `the case "${CASE_TITLE}..." in ${GATE_TEST}`).not.toBeNull();
    let limitMs: number | null = null;
    let body: ts.Node | null = null;
    for (const a of must(call, 'call').arguments.slice(1)) {
        if (ts.isObjectLiteralExpression(a)) {
            for (const p of a.properties) {
                if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'timeout' && ts.isNumericLiteral(p.initializer))
                    limitMs = Number(p.initializer.text.replace(/_/g, ''));
            }
        } else if (ts.isArrowFunction(a) || ts.isFunctionExpression(a)) body = a.body;
        else if (ts.isNumericLiteral(a)) limitMs = Number(a.text.replace(/_/g, ''));
    }
    expect(body, 'the case body').not.toBeNull();
    let fullTreeScans = 0;
    const count = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
            const name = n.expression.text;
            const first = n.arguments.length >= 1 ? must(n.arguments[0], 'the first argument') : undefined;
            const noArgs = first !== undefined && ts.isArrayLiteralExpression(first) && first.elements.length === 0;
            if (name === 'collectReachedFiles' || name === 'scanRealpathTree' || ((name === 'run' || name === 'quietRun') && noArgs)) fullTreeScans += 1;
        }
        ts.forEachChild(n, count);
    };
    count(must(body, 'body'));
    return { limitMs, fullTreeScans };
}

describe('AUD-TESTI-040: the real-path mock gate case scans the whole tree twice under a fixed 60 s limit', () => {
    it(
        'gate-case-scans-twice-under-fixed-limit: the case makes one full-tree scan whose recorded full-run time fits in half its limit',
        { timeout: 120_000 },
        (ctx) => {
            const facts = caseFacts();
            expect(facts.limitMs, 'the case declares its limit').not.toBeNull();

            // Setup fact and the RED evidence's measurement: one full-tree scan, alone, as the gate makes it.
            const started = Date.now();
            const scan = scanRealpathTree(REALPATH_ROOT, REALPATH_CONFIG);
            const oneScanMs = Date.now() - started;
            expect(scan.violations).toEqual([]);
            console.log(
                `AUD-TESTI-040: one full-tree scan here took ${oneScanMs} ms over ${scan.files.length} files; the case declares ${String(facts.limitMs)} ms and makes ${facts.fullTreeScans} scans`,
            );

            // closes-finding: AUD-TESTI-040
            fixedBug(ctx, 'AUD-TESTI-040', {
                claim: 'gate-case-scans-twice-under-fixed-limit',
                correct: { fullTreeScans: 1, recordedFullRunWithinHalfLimit: true },
                actual: {
                    fullTreeScans: facts.fullTreeScans,
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    recordedFullRunWithinHalfLimit: facts.fullTreeScans * RECORDED_FULL_RUN_PER_SCAN_MS <= facts.limitMs! / 2,
                },
            });
        },
    );
});
