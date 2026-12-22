// scripts/check-action-pins.ts
//
// Phase 26 plan 26-15 (CI-04, SPEC R11, AC-52): every GitHub Actions `uses:` line names a full commit
// SHA, so a tag that is moved later cannot run new code in CI. The accepted form is
//
//   uses: owner/repo@<40 lowercase hex> # vX.Y.Z          (owner/repo/sub/path@... too)
//
// where the comment names the tag the SHA was read from. The check is offline: it reads the workflow
// files and nothing else. Whether the SHA is the commit the tag points to is checked when a pin is
// written (gh api repos/<owner>/<repo>/git/ref/tags/<tag>), not here.
//
// Only the block form above is accepted. A uses key written any other way YAML allows (a flow
// mapping such as `- { uses: x }` or `- {name: x, uses: y}`, or a quoted key such as `"uses":`) is
// still seen and refused, so it cannot slip past the gate (26-REVIEW WR-01). A uses: inside a comment
// is not a key and is ignored.
//
// Usage (Node 26 or newer by absolute path, .nvmrc):
//   node scripts/check-action-pins.ts [--dir <workflows folder>]      (npm run check:pins)
// Exit 0 when every uses: line is pinned; 1 when any is not, when the folder holds no workflow file,
// or when the files hold no uses: line at all (a scan that sees nothing must not pass); 2 when the
// folder cannot be read.

import './lib/requireNodeFloor.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { must } from './lib/must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_DIR = path.join(REPO_ROOT, '.github', 'workflows');

/** A `uses:` key, as a step key (`- uses:`) or a job key (`uses:` for a reusable workflow), in block form. */
const USES_LINE = /^\s*(?:-\s+)?uses:\s*(.*)$/;
/** A uses key in any form YAML allows: block, inside a flow mapping, or quoted (26-REVIEW WR-01). */
const ANY_USES_KEY = /(?:^|[\s{,])["']?uses["']?\s*:/;
/** The one accepted value: owner/repo[/path]@<40 hex> # vX.Y.Z, nothing after the version. */
const PINNED = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_./-]+)?@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;

export interface UsesLine {
    file: string;
    line: number;
    value: string;
    pinned: boolean;
}

/**
 * Every line that holds a uses key in one workflow file's text, with whether it has the pinned form.
 * Comments are removed first (a whole-line comment, or a ` #` comment after a value). A uses key that
 * is not in the block form is reported unpinned, whatever its value.
 */
export function scanWorkflowText(file: string, text: string): UsesLine[] {
    const out: UsesLine[] = [];
    text.split(/\r?\n/).forEach((l, i) => {
        if (/^\s*#/.test(l)) return;
        const code = l.replace(/\s+#.*$/, '');
        if (!ANY_USES_KEY.test(code)) return;
        const m = USES_LINE.exec(l);
        const value = m ? must(m[1], 'the value group of USES_LINE').trimEnd() : code.trim();
        out.push({ file, line: i + 1, value, pinned: m !== null && PINNED.test(value) });
    });
    return out;
}

/** The .yml and .yaml files in a folder, sorted by name. */
export function workflowFiles(dir: string): string[] {
    return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.ya?ml$/.test(e.name))
        .map((e) => path.join(dir, e.name))
        .sort();
}

function main(argv: string[]): number {
    const at = argv.indexOf('--dir');
    const given = at >= 0 ? argv[at + 1] : undefined;
    const dir = given ? path.resolve(given) : DEFAULT_DIR;
    let files: string[];
    try {
        files = workflowFiles(dir);
    } catch (e) {
        console.error(`check-action-pins: cannot read ${dir}: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
    }
    if (files.length === 0) {
        console.error(`check-action-pins: FAIL no workflow file (.yml or .yaml) in ${dir}`);
        return 1;
    }
    const lines = files.flatMap((f) => scanWorkflowText(path.relative(REPO_ROOT, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')));
    if (lines.length === 0) {
        console.error(`check-action-pins: FAIL no uses: line in ${files.length} workflow file(s); the scan saw nothing`);
        return 1;
    }
    const bad = lines.filter((l) => !l.pinned);
    for (const l of bad) console.error(`check-action-pins: NOT PINNED ${l.file}:${l.line}: uses: ${l.value}`);
    if (bad.length > 0) {
        console.error(`check-action-pins: FAIL ${bad.length} of ${lines.length} uses: lines are not owner/repo@<40-hex SHA> # vX.Y.Z`);
        return 1;
    }
    console.log(`check-action-pins: PASS ${lines.length} uses: lines in ${files.length} workflow file(s), each a full SHA with its tag`);
    return 0;
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    process.exitCode = main(process.argv.slice(2));
}

if (import.meta.main) runCli();
