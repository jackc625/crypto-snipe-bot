// test/unit/ci/actionPins.test.ts
//
// Phase 26 plan 26-15 (CI-04, SPEC R11): the CI workflow is pinned, read-only and keeps every blocking
// step.
//   - AC-52: every uses: line is owner/repo@<40-hex SHA> # vX.Y.Z (scripts/check-action-pins.ts), and
//     the checker refuses the other forms (a tag, a short SHA, no tag comment).
//   - AC-53: the top-level token is contents: read; only detect-contract-changes adds a scope,
//     pull-requests: read, because dorny/paths-filter lists a pull request's files through the API.
//   - NAC-14: no step is made non-blocking (no continue-on-error, no `|| true`), and the commands of
//     the blocking steps are all still there. AC-54: no version matrix; Node comes from .nvmrc.
//
// The workflow is read as text, as in workflowLimits.test.ts (no YAML dependency).

import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { scanWorkflowText, workflowFiles } from '../../../scripts/check-action-pins.ts';
import { must } from '../../helpers/must.ts';

const WORKFLOWS = path.resolve(import.meta.dirname, '..', '..', '..', '.github', 'workflows');
const TEST_YML = path.join(WORKFLOWS, 'test.yml');
const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';

/** The workflow's lines with comments removed (a whole-line comment, or a ` #` comment after a value). */
function codeLines(text: string): string[] {
    return text.split(/\r?\n/).map((l) => (/^\s*#/.test(l) ? '' : l.replace(/\s+#.*$/, '')));
}

/** The lines of one job (indented four or more spaces under `  <name>:`), comments removed. */
function jobBlock(text: string, name: string): string[] {
    const lines = codeLines(text);
    const start = lines.findIndex((l) => l === `  ${name}:`);
    if (start < 0) throw new Error(`job ${name} not found`);
    const out: string[] = [];
    for (const line of lines.slice(start + 1)) {
        if (/^ {0,2}\S/.test(line)) break;
        out.push(line);
    }
    return out;
}

describe('AC-52: the action pin check', () => {
    it('accepts only owner/repo@<40-hex SHA> # vX.Y.Z in block form and ignores comment lines', () => {
        const sample = [
            `      - uses: actions/checkout@${SHA} # v7.0.1`,
            `      - uses: actions/checkout@v4`,
            `      - uses: actions/checkout@${SHA}`,
            `      - uses: actions/checkout@${SHA.slice(0, 7)} # v7.0.1`,
            `      - uses: actions/checkout@${SHA.toUpperCase()} # v7.0.1`,
            `      - uses: actions/checkout@${SHA} # v7`,
            `      - uses: actions/checkout@${SHA} # v7.0.1 trailing`,
            `      - uses: ./local-action`,
            `    uses: octo/repo/.github/workflows/w.yml@${SHA} # v1.2.3`,
            `      # uses: actions/checkout@v4 (a comment, not a step)`,
            // 26-REVIEW WR-01: a uses key in YAML flow-mapping or quoted-key form is seen and refused.
            `      - { uses: actions/checkout@v4 }`,
            `      - {name: x, uses: owner/repo@main}`,
            `      - "uses": owner/repo@main`,
            `      - 'uses': actions/checkout@${SHA} # v7.0.1`,
            `      - run: echo done # uses: in a comment after a value is not a step`,
        ].join('\n');
        expect(scanWorkflowText('w.yml', sample).map((l) => [l.line, l.pinned])).toEqual([
            [1, true],
            [2, false],
            [3, false],
            [4, false],
            [5, false],
            [6, false],
            [7, false],
            [8, false],
            [9, true],
            [11, false],
            [12, false],
            [13, false],
            [14, false],
        ]);
    });

    it('every uses: line in .github/workflows is pinned, and the scan is not blind', () => {
        const files = workflowFiles(WORKFLOWS);
        expect(files.map((f) => path.basename(f))).toContain('test.yml');
        const lines = files.flatMap((f) => scanWorkflowText(path.basename(f), fs.readFileSync(f, 'utf8')));
        expect(lines.filter((l) => l.file === 'test.yml')).toHaveLength(12);
        expect(lines.filter((l) => !l.pinned).map((l) => `${l.file}:${l.line} ${l.value}`)).toEqual([]);
    });
});

describe('AC-53, AC-54, NAC-14: test.yml permissions and blocking steps', () => {
    const text = fs.readFileSync(TEST_YML, 'utf8');
    const code = codeLines(text);

    it('the top-level token is contents: read and nothing else', () => {
        const at = code.indexOf('permissions:');
        expect(at, 'a top-level permissions: block').toBeGreaterThan(-1);
        const block: string[] = [];
        for (let i = at + 1; i < code.length && /^ {2}\S/.test(must(code[i], 'code line i')); i++) block.push(must(code[i], 'code line i').trim());
        expect(block).toEqual(['contents: read']);
    });

    it('only detect-contract-changes names its own permissions: contents and pull-requests, both read', () => {
        const withOwn = code.filter((l) => /^ {4}permissions:/.test(l));
        expect(withOwn).toHaveLength(1);
        const job = jobBlock(text, 'detect-contract-changes');
        const at = job.findIndex((l) => /^ {4}permissions:\s*$/.test(l));
        expect(at).toBeGreaterThan(-1);
        const scopes: string[] = [];
        for (let i = at + 1; i < job.length && /^ {6}\S/.test(must(job[i], 'job line i')); i++) scopes.push(must(job[i], 'job line i').trim());
        expect(scopes.sort()).toEqual(['contents: read', 'pull-requests: read']);
    });

    it('no step is non-blocking and there is no version matrix; Node comes from .nvmrc', () => {
        expect(code.filter((l) => /continue-on-error|\|\|\s*true|\bmatrix\s*:/.test(l))).toEqual([]);
        expect(code.filter((l) => /node-version:/.test(l))).toEqual([]);
        expect(code.filter((l) => /node-version-file:\s*'\.nvmrc'/.test(l))).toHaveLength(4);
        expect(code.filter((l) => /\bts-node\b/.test(l))).toEqual([]);
    });

    it('the blocking commands are all still run (the TypeScript 7 check replaces the tsc steps)', () => {
        const runs = code.join('\n');
        for (const cmd of [
            'npm run check:pins',
            'npm run test:unit',
            'npm run test:integration',
            'npm run test:realpath',
            'npm run check:recordings-compared -- --sole-run',
            'npm run check:vi-mock',
            'npm run check:realpath-mocks',
            'npm run check:census',
            'npm run check:census -- --check-floor-history',
            'npm run check:commits',
            'npm run typecheck',
            'npm run check:smoke',
            'npm run lint',
            'npm ci --prefix dashboard',
            'npx tsc --noEmit',
            'npx hardhat compile',
            '--fail-medium',
            'myth analyze',
            'node scripts/check-mythril-report.ts reports/mythril-honeypot.json',
        ]) {
            expect(runs, cmd).toContain(cmd);
        }
    });
});
