// test/unit/domainLayout.test.ts
//
// Phase 27 plan 27-14 (STRUCT-01; SPEC AC-1, AC-2, AC-3): the finished 13-domain layout of src/,
// checked on every CI run.
//   AC-1  every .ts file under src/ sits in one of the 13 domain folders; no file sits directly in
//         src/; src/utils, src/env and src/guards do not exist.
//   AC-2  each domain folder exists and holds at least one module with a statement of its own (not
//         only imports and re-exports), and no other top-level folder exists under src/.
//   AC-3  no function body exists twice under src/. Each function-like node with a block body of at
//         least two statements is normalized to its token text (comments and whitespace dropped,
//         identifiers kept), so a one-statement wrapper cannot collide. A shared helper lives once,
//         in the lowest domain its callers may import.
// A walk that finds fewer than MIN_TS_FILES .ts files fails, so a wrong root cannot pass by finding
// nothing. src/ is read by directory listing only (no file is named), the form the AC-37 source-text
// gate (test/unit/sourceTextGate.test.ts) accepts; sources are parsed with the TypeScript compiler
// API (the TS 6 alias), never executed.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const DOMAINS = ['infra', 'config', 'chain', 'safety', 'risk', 'submission', 'exit', 'anti-rug', 'execution', 'detection', 'ops', 'api', 'app'];
const GONE = ['utils', 'env', 'guards'];
const MIN_TS_FILES = 100;
const MIN_BODY_STATEMENTS = 2;
// Plan 28-50: the scan below takes about 2.4 s in a full run and more than the unit project's 5 s with coverage on.
const SCAN_TIMEOUT_MS = 30_000;

interface Entry {
    /** Path below src/, forward slashes. */
    rel: string;
    abs: string;
}

/** Every file below `dir` (any extension), by directory listing. */
function walk(dir: string, prefix: string, out: Entry[]): void {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
        if (e.isDirectory()) walk(join(dir, e.name), rel, out);
        else out.push({ rel, abs: join(dir, e.name) });
    }
}

const files: Entry[] = [];
walk(SRC, '', files);
const tsFiles = files.filter((f) => f.rel.endsWith('.ts'));
const topFolders = readdirSync(SRC, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

const parsed = new Map<string, ts.SourceFile>();
function sourceOf(f: Entry): ts.SourceFile {
    let sf = parsed.get(f.rel);
    if (sf === undefined) {
        sf = ts.createSourceFile(f.rel, readFileSync(f.abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        parsed.set(f.rel, sf);
    }
    return sf;
}

/** A statement that only imports or re-exports: import, `export ... from`, `export { a, b }`, `export * from`. */
function onlyWiring(s: ts.Statement): boolean {
    return ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s) || ts.isExportDeclaration(s);
}

const isJsDoc = (n: ts.Node): boolean => n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;

/** The leaf token texts of `n` in source order (trivia, so comments and whitespace, excluded). */
function tokens(n: ts.Node, sf: ts.SourceFile, out: string[]): void {
    if (isJsDoc(n)) return;
    const kids = n.getChildren(sf);
    if (kids.length === 0) {
        const t = n.getText(sf);
        if (t !== '') out.push(t);
        return;
    }
    for (const k of kids) tokens(k, sf, out);
}

describe('STRUCT-01: the 13-domain layout of src/ (AC-1, AC-2, AC-3)', () => {
    it(`the walk of src/ finds at least ${String(MIN_TS_FILES)} .ts files (a scan that finds nothing checked nothing)`, () => {
        expect(tsFiles.length).toBeGreaterThanOrEqual(MIN_TS_FILES);
    });

    it('AC-1: every .ts file is in one of the 13 domain folders, none sits directly in src/, and src/utils, src/env and src/guards are gone', () => {
        const direct = files.filter((f) => !f.rel.includes('/')).map((f) => `src/${f.rel} sits directly in src/`);
        const outside = tsFiles
            .filter((f) => f.rel.includes('/') && !DOMAINS.includes(must(f.rel.split('/')[0], 'the top folder')))
            .map((f) => `src/${f.rel} is outside the 13 domains`);
        const gone = GONE.filter((g) => topFolders.includes(g)).map((g) => `src/${g} still exists`);
        expect([...direct, ...outside, ...gone]).toEqual([]);
    });

    it('AC-2: each of the 13 domain folders exists and holds a module that is not only re-exports, and no other top-level folder exists', () => {
        const problems: string[] = [];
        for (const folder of topFolders) if (!DOMAINS.includes(folder)) problems.push(`src/${folder} is not one of the 13 domains`);
        for (const d of DOMAINS) {
            const mine = tsFiles.filter((f) => f.rel.startsWith(`${d}/`));
            if (mine.length === 0) {
                problems.push(`src/${d} is missing or holds no .ts file`);
                continue;
            }
            if (!mine.some((f) => sourceOf(f).statements.some((s) => !onlyWiring(s))))
                problems.push(`src/${d}: every module only imports and re-exports (${mine.map((f) => f.rel).join(', ')})`);
        }
        expect(problems).toEqual([]);
    });

    it(`AC-3: no function body of ${String(MIN_BODY_STATEMENTS)} or more statements exists twice under src/`, { timeout: SCAN_TIMEOUT_MS }, () => {
        const seen = new Map<string, string[]>();
        let bodies = 0;
        for (const f of tsFiles) {
            const sf = sourceOf(f);
            const visit = (n: ts.Node): void => {
                if (ts.isFunctionLike(n) && 'body' in n && n.body !== undefined && ts.isBlock(n.body) && n.body.statements.length >= MIN_BODY_STATEMENTS) {
                    bodies++;
                    const out: string[] = [];
                    tokens(n.body, sf, out);
                    const key = out.join('\u0001');
                    const where = `src/${f.rel}:${String(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1)}`;
                    seen.set(key, [...(seen.get(key) ?? []), where]);
                }
                ts.forEachChild(n, visit);
            };
            visit(sf);
        }
        const twice = [...seen.values()].filter((w) => w.length > 1).map((w) => `the same body at ${w.join(' and ')}`);
        // The comparison ran over real functions, not an empty set.
        expect(bodies).toBeGreaterThan(MIN_TS_FILES);
        expect(twice).toEqual([]);
    });
});
