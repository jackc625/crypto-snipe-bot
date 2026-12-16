// scripts/check-deps.ts
//
// Phase 27 (STRUCT-02; SPEC AC-44, AC-45; NAC-4): the dependency gate. It runs dependency-cruiser over
// src/ and scripts/ with the repository's .dependency-cruiser.cjs and fails on any rule violation.
// dependency-cruiser itself exits 0 when it checks no module at all (RESEARCH Pattern 7: probed with
// an --include-only that matched nothing), so a broken path filter or config would pass silently.
// This wrapper refuses that: a cruise below a module floor is an error, not a pass.
//
// Usage:
//   node scripts/check-deps.ts [--root <dir>] [--min-modules <n>]
//   npm run check:deps
//
// How it decides:
//   - It spawns this Node (process.execPath) on the dependency-cruiser bin installed next to this
//     script (node_modules/dependency-cruiser/bin/dependency-cruiser.mjs, never from --root) with
//     `--config <root>/.dependency-cruiser.cjs --output-type json src scripts`, cwd <root>.
//     --root defaults to the repository root; another root is for fixture trees.
//   - It reads summary.totalCruised, summary.totalDependenciesCruised and summary.violations[] from
//     the JSON. A violation of any severity (error, warn, info) fails, so a rule set to warn can never
//     pass silently, and a violation ignored through a known-violations baseline (summary.ignore)
//     fails too.
//   - --min-modules defaults to 100 (the cruise saw 132 modules at the start of Phase 27).
//
// Behavior:
//   - Enough modules, no violation                 -> summary line, exit 0
//   - Any violation                                -> `<rule name>: <from> -> <to>` per violation,
//                                                     summary line, exit 1
//   - Zero modules, fewer than the floor, bad
//     arguments, wrong Node, no config under the
//     root, or dependency-cruiser output that is
//     not the expected JSON                        -> error to stderr, exit 2
//
// Runs on Node 26 or newer (.nvmrc); the floor is scripts/lib/nodeFloor.ts.
// Zero new npm deps: Node built-ins plus the installed dependency-cruiser.

import './lib/requireNodeFloor.ts';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

/** A bad argument, an empty or undersized cruise, or an environment the gate cannot run in. Exit 2. */
class UsageError extends Error {}

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const DEPCRUISE_BIN = path.join(REPO_ROOT, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs');
const DEFAULT_MIN_MODULES = 100;

interface GateArgs {
    root: string;
    minModules: number;
}

interface CruiseViolation {
    from: string;
    to: string;
    rule: { name: string; severity: string };
    cycle?: Array<string | { name: string }>;
}

interface CruiseSummary {
    totalCruised: number;
    totalDependenciesCruised: number;
    violations: CruiseViolation[];
    ignore?: number;
}

function parseGateArgs(argv: string[]): GateArgs {
    const usage = 'usage: check-deps.ts [--root <dir>] [--min-modules <n>]';
    let root: string | undefined;
    let minModules: number | undefined;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const value = argv[i + 1];
        if (a === '--root') {
            if (root !== undefined) throw new UsageError(`${usage} (--root given twice)`);
            if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError(`${usage} (--root needs a directory)`);
            root = path.resolve(value);
            i++;
        } else if (a === '--min-modules') {
            if (minModules !== undefined) throw new UsageError(`${usage} (--min-modules given twice)`);
            if (value === undefined || !/^[1-9][0-9]*$/.test(value)) throw new UsageError(`${usage} (--min-modules needs a whole number of at least 1)`);
            minModules = Number(value);
            i++;
        } else {
            throw new UsageError(`${usage} (unknown argument ${JSON.stringify(a)})`);
        }
    }
    return { root: root ?? REPO_ROOT, minModules: minModules ?? DEFAULT_MIN_MODULES };
}

function isSummary(v: unknown): v is CruiseSummary {
    if (typeof v !== 'object' || v === null) return false;
    const s = v as Record<string, unknown>;
    return typeof s.totalCruised === 'number' && typeof s.totalDependenciesCruised === 'number' && Array.isArray(s.violations);
}

function cruise(root: string): CruiseSummary {
    if (!fs.existsSync(DEPCRUISE_BIN)) throw new UsageError(`dependency-cruiser bin not found at ${DEPCRUISE_BIN}`);
    const config = path.join(root, '.dependency-cruiser.cjs');
    if (!fs.existsSync(config)) throw new UsageError(`no .dependency-cruiser.cjs under ${root}`);
    const run = cp.spawnSync(process.execPath, [DEPCRUISE_BIN, '--config', config, '--output-type', 'json', 'src', 'scripts'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 512 * 1024 * 1024,
        windowsHide: true,
    });
    if (run.error !== undefined) throw new UsageError(`dependency-cruiser did not run: ${run.error.message}`);
    let parsed: unknown;
    try {
        parsed = JSON.parse(run.stdout);
    } catch {
        const stderr = run.stderr.trim();
        throw new UsageError(`dependency-cruiser exited ${String(run.status)} without JSON output${stderr === '' ? '' : `: ${stderr}`}`);
    }
    const summary = (parsed as { summary?: unknown }).summary;
    if (!isSummary(summary)) throw new UsageError('dependency-cruiser JSON has no summary with totalCruised, totalDependenciesCruised and violations');
    return summary;
}

function describe(v: CruiseViolation): string {
    const line = `${v.rule.name}: ${v.from} -> ${v.to}`;
    if (v.cycle === undefined || v.cycle.length === 0) return line;
    const steps = v.cycle.map((c) => (typeof c === 'string' ? c : c.name));
    return `${line} (cycle: ${[v.from, ...steps].join(' -> ')})`;
}

function main(): void {
    try {
        const args = parseGateArgs(process.argv.slice(2));
        const summary = cruise(args.root);
        const modules = summary.totalCruised;
        if (modules === 0) throw new UsageError('checked zero modules');
        if (modules < args.minModules) throw new UsageError(`checked ${modules} modules, below the floor ${args.minModules}`);
        const ignored = summary.ignore ?? 0;
        for (const v of summary.violations) console.log(describe(v));
        if (ignored > 0) console.log(`${ignored} violations hidden by a known-violations baseline; a baseline is not allowed (NAC-4)`);
        const failures = summary.violations.length + ignored;
        console.log(`check-deps: ${modules} modules, ${summary.totalDependenciesCruised} dependencies cruised, ${failures} violations`);
        process.exit(failures === 0 ? 0 : 1);
    } catch (e) {
        console.error(`check-deps: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(2);
    }
}

if (import.meta.main) main();
