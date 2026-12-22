// scripts/check-coverage-floors.ts
//
// Phase 28 plan 28-50 (TEST-10; AC-35, AC-36, AC-37): the per-area branch-coverage gate. It judges one
// merged coverage report (unit, integration and real-path) and replaces the global 70% floor that
// vitest.config.ts held. Each area is judged alone, so no area makes up for another:
//   buy src/execution/, exit src/exit/, anti-rug src/anti-rug/, nonce src/infra/concurrency/,
//   submission src/submission/
//
// What is counted: branch arms (each side of an if, ?:, && || ??, switch or default value). An area's
// percent is covered arms over all its arms, compared unrounded, after leaving out the arms the operator
// approved as unreachable. src/ carries no coverage-ignore comment (NAC-3): the approved arms are data in
// scripts/coverage-unreachable.json, a list of { key, reason, status }:
//   key     <file>#<enclosing function>#<branch source text>#<arm index>. For an if or a switch the text is
//           its condition. When the same text occurs again in the same function, the second one's text ends
//           in " [2]", and so on. Arm 0 of an if is the then side, arm 1 the else side.
//   status  "approved" (the operator's answer) is left out of the count; "proposed" is counted as uncovered.
//
// What fails it:
//   - an area below 90% (exactly 90% passes), or below its floor in scripts/coverage-floors.json (keyed by
//     the area's folder; whole percents, 90 to 100; D-18);
//   - an area whose folder matches no file in the report, or whose files have no branch;
//   - a list entry, approved or proposed, that matches no branch of the five areas or whose arm is covered.
// A floor is lowered, and an entry approved, only by an operator decision named in the commit.
//
// Usage (Node 26 or newer by absolute path, .nvmrc):
//   node scripts/check-coverage-floors.ts <coverage-final.json>     (npm run check:coverage-floors -- <file>)
//
// Exit codes:
//   0  every area at or above 90% and its floor, and every list entry still matches an uncovered arm.
//   1  the report was sound but one of the failures above was found.
//   2  the check did not happen properly: no report named, an unreadable or malformed report, list or
//      floors file, or a report that does not match the source in the working tree.

import './lib/requireNodeFloor.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { z } from 'zod';
import { functionName } from './check-sizes.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const UNREACHABLE_FILE = path.join(REPO_ROOT, 'scripts', 'coverage-unreachable.json');
const FLOORS_FILE = path.join(REPO_ROOT, 'scripts', 'coverage-floors.json');
/** The five money-path areas (SPEC R12) and the folder each one covers. */
export const AREAS = {
    buy: 'src/execution/',
    exit: 'src/exit/',
    'anti-rug': 'src/anti-rug/',
    nonce: 'src/infra/concurrency/',
    submission: 'src/submission/',
} as const;
export type Area = keyof typeof AREAS;
const AREA_NAMES = Object.keys(AREAS) as Area[];
/** The minimum for every area, in percent (TEST-10). */
export const MIN_PERCENT = 90;

/** A check that did not happen properly (exit 2). */
class ToolError extends Error {}

const Position = z.object({ line: z.number(), column: z.number() });
const FileCoverage = z.object({
    branchMap: z.record(z.string(), z.object({ type: z.string(), loc: z.object({ start: Position }), locations: z.array(z.unknown()) })),
    b: z.record(z.string(), z.array(z.number())),
});
const Report = z.record(z.string(), FileCoverage);
const Unreachable = z.array(z.strictObject({ key: z.string().min(1), reason: z.string().min(1), status: z.enum(['approved', 'proposed']) }));
const Percent = z.int().min(MIN_PERCENT).max(100);
const Floors = z.object({
    floors: z.strictObject({
        [AREAS.buy]: Percent,
        [AREAS.exit]: Percent,
        [AREAS['anti-rug']]: Percent,
        [AREAS.nonce]: Percent,
        [AREAS.submission]: Percent,
    }),
});

type FileCoverage = z.infer<typeof FileCoverage>;
export type UnreachableEntry = z.infer<typeof Unreachable>[number];

export interface Arm {
    key: string;
    /** 1-based line the branch starts on. */
    line: number;
    type: string;
    covered: boolean;
}

export interface AreaCount {
    /** Files of the area in the report. */
    files: number;
    covered: number;
    /** Every arm of the area except the approved unreachable ones. */
    total: number;
}

function readJson<T>(file: string, schema: z.ZodType<T>): T {
    try {
        return schema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (e) {
        const why = e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e);
        throw new ToolError(`${file} could not be read: ${why}`);
    }
}

const LOGICAL = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken]);

const isLogical = (n: ts.Node): boolean => ts.isBinaryExpression(n) && LOGICAL.has(n.operatorToken.kind);

/** The report's branch type for this node, or undefined when it is no branch of its own. */
function branchType(n: ts.Node): string | undefined {
    if (ts.isIfStatement(n)) return 'if';
    if (ts.isSwitchStatement(n)) return 'switch';
    if (ts.isConditionalExpression(n)) return 'cond-expr';
    if ((ts.isParameter(n) || ts.isBindingElement(n)) && n.initializer !== undefined) return 'default-arg';
    if (!isLogical(n)) return undefined;
    // `a && (b || c)` is one branch in the report: an operand that is itself logical is part of the outer one.
    let p = n.parent;
    while (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p)) p = p.parent;
    return isLogical(p) ? undefined : 'binary-expr';
}

function branchText(n: ts.Node, sf: ts.SourceFile): string {
    const text = ts.isIfStatement(n) ? `if (${n.expression.getText(sf)})` : ts.isSwitchStatement(n) ? `switch (${n.expression.getText(sf)})` : n.getText(sf);
    return text.replace(/\s+/g, ' ');
}

/** The nearest function around `n` that has a name; an unnamed callback counts as its parent. */
function enclosingFunction(n: ts.Node): string {
    for (let p = n.parent; !ts.isSourceFile(p); p = p.parent) {
        if (!ts.isFunctionLike(p) || !('body' in p)) continue;
        const name = functionName(p);
        if (name !== '<anonymous>') return name;
    }
    return '<module>';
}

/**
 * Every branch arm of one file, in source order, with its stable key. The report's branches are matched to
 * the source by type and order: its start columns can be off by a parenthesis or a token (its source map is
 * coarser than the syntax tree), so a position alone does not find every branch. A different number of
 * branches, or a start more than one line away, means the report was not measured on this source.
 */
export function armsOf(rel: string, source: string, cov: FileCoverage): Arm[] {
    const sf = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true);
    const nodes = new Map<string, ts.Node[]>();
    const visit = (n: ts.Node): void => {
        const type = branchType(n);
        if (type !== undefined) nodes.set(type, [...(nodes.get(type) ?? []), n]);
        ts.forEachChild(n, visit);
    };
    visit(sf);
    const mismatch = (what: string): ToolError => new ToolError(`${rel}: ${what}; measure this working tree again`);
    const next = new Map<string, number>();
    const branches = Object.entries(cov.branchMap).map(([id, branch]) => {
        const nth = next.get(branch.type) ?? 0;
        next.set(branch.type, nth + 1);
        const node = nodes.get(branch.type)?.[nth];
        const hits = cov.b[id];
        if (!node || hits?.length !== branch.locations.length) throw mismatch(`the report has a ${branch.type} branch the source does not`);
        const pos = node.getStart(sf);
        const line = sf.getLineAndCharacterOfPosition(pos).line + 1;
        if (Math.abs(line - branch.loc.start.line) > 1)
            throw mismatch(`the report's ${branch.type} at line ${String(branch.loc.start.line)} is at line ${String(line)}`);
        return { pos, line, type: branch.type, hits, name: `${rel}#${enclosingFunction(node)}#${branchText(node, sf)}` };
    });
    for (const [type, found] of nodes) {
        if (found.length !== next.get(type)) throw mismatch(`the source has a ${type} branch the report does not`);
    }
    branches.sort((a, b) => a.pos - b.pos);
    const seen = new Map<string, number>();
    return branches.flatMap(({ name, line, type, hits }) => {
        const nth = (seen.get(name) ?? 0) + 1;
        seen.set(name, nth);
        const unique = nth === 1 ? name : `${name} [${String(nth)}]`;
        return hits.map((h, arm) => ({ key: `${unique}#${String(arm)}`, line, type, covered: h > 0 }));
    });
}

/** The arms of each area by file, from the report's files that are in one of the five areas. */
export function readAreas(reportFile: string): Record<Area, Map<string, Arm[]>> {
    const report = readJson(reportFile, Report);
    const out: Record<Area, Map<string, Arm[]>> = { buy: new Map(), exit: new Map(), 'anti-rug': new Map(), nonce: new Map(), submission: new Map() };
    const root = fs.realpathSync.native(REPO_ROOT);
    for (const [file, cov] of Object.entries(report)) {
        const listed = path.relative(REPO_ROOT, file).split(path.sep).join('/');
        const area = AREA_NAMES.find((a) => listed.startsWith(AREAS[a]));
        if (area === undefined) continue;
        let rel: string;
        let source: string;
        try {
            // On Windows a test that imports a module under another letter case (test/unit/guards/singleton.test.ts)
            // puts the same file in the report twice. The name on disk is used, so the file counts once.
            rel = path.relative(root, fs.realpathSync.native(file)).split(path.sep).join('/');
            source = fs.readFileSync(file, 'utf8');
        } catch (e) {
            throw new ToolError(`${listed} is in the report but could not be read: ${e instanceof Error ? e.message : String(e)}`);
        }
        const arms = armsOf(rel, source, cov);
        const covered = new Set((out[area].get(rel) ?? []).filter((a) => a.covered).map((a) => a.key));
        out[area].set(
            rel,
            arms.map((a) => ({ ...a, covered: a.covered || covered.has(a.key) })),
        );
    }
    return out;
}

/**
 * Why an area fails (empty when it passes). Compared in whole numbers, so nothing is rounded:
 * covered / total >= p / 100 is covered * 100 >= p * total.
 */
export function judge(area: Area, c: AreaCount, floor: number): string[] {
    if (c.files === 0) return [`${area}: no file of ${AREAS[area]} in the report`];
    if (c.total === 0) return [`${area}: no branch measured in ${AREAS[area]}`];
    const out: string[] = [];
    const shown = `${((c.covered / c.total) * 100).toFixed(4)}% (${String(c.covered)} / ${String(c.total)})`;
    if (c.covered * 100 < MIN_PERCENT * c.total) out.push(`${area}: ${shown} is below ${String(MIN_PERCENT)}%`);
    if (c.covered * 100 < floor * c.total) out.push(`${area}: ${shown} is below its stored floor ${String(floor)}%`);
    return out;
}

/** The list entries that no longer hold: they match no branch, or a test covers their arm. */
export function staleEntries(list: UnreachableEntry[], arms: Arm[]): string[] {
    const byKey = new Map(arms.map((a) => [a.key, a]));
    return list.flatMap(({ key }) => {
        const arm = byKey.get(key);
        if (!arm) return [`unreachable entry matches no branch: ${key}`];
        return arm.covered ? [`unreachable entry is covered by a test: ${key}`] : [];
    });
}

function main(argv: string[]): number {
    const say = (line: string): void => void process.stdout.write(`check-coverage-floors: ${line}\n`);
    const failures: string[] = [];
    try {
        const [reportFile, ...rest] = argv;
        if (reportFile === undefined || rest.length > 0) throw new ToolError('usage: check-coverage-floors.ts <coverage-final.json>');
        const list = readJson(UNREACHABLE_FILE, Unreachable);
        const { floors } = readJson(FLOORS_FILE, Floors);
        const areas = readAreas(path.resolve(reportFile));
        const approved = new Set(list.filter((e) => e.status === 'approved').map((e) => e.key));
        for (const area of AREA_NAMES) {
            const arms = [...areas[area].values()].flat();
            const counted = arms.filter((a) => !approved.has(a.key));
            const count = { files: areas[area].size, covered: counted.filter((a) => a.covered).length, total: counted.length };
            const floor = floors[AREAS[area]];
            const pct = count.total === 0 ? 'n/a' : `${((count.covered / count.total) * 100).toFixed(4)}%`;
            say(
                `${area.padEnd(10)} ${AREAS[area].padEnd(23)} ${String(count.covered).padStart(5)} / ${String(count.total).padEnd(5)} ${pct}  ` +
                    `${String(count.files)} files, ${String(arms.length - counted.length)} approved unreachable left out, floor ${String(floor)}%`,
            );
            failures.push(...judge(area, count, floor));
        }
        const all = AREA_NAMES.flatMap((a) => [...areas[a].values()].flat());
        failures.push(...staleEntries(list, all));
    } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        process.stderr.write(`check-coverage-floors: FAIL ${e.message}\n`);
        return 2;
    }
    if (failures.length > 0) {
        for (const f of failures) process.stderr.write(`check-coverage-floors: FAIL ${f}\n`);
        return 1;
    }
    say(`PASS every area at or above ${String(MIN_PERCENT)}% and its floor (branch arms, unrounded)`);
    return 0;
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    process.exitCode = main(process.argv.slice(2));
}

if (import.meta.main) runCli();
