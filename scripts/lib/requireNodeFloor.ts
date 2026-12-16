// scripts/lib/requireNodeFloor.ts
//
// Phase 26 plan 26-02 (TOOL-05): the Node floor (scripts/lib/nodeFloor.ts) as a side-effect import. A
// tool imports this module first, or second after the env loader where it loads .env, so a Node below
// the floor is refused before any other module loads. It has to be an import: in an ES module every
// import runs before the file's first statement, so a call written between imports would run last.
//
// The tool is the program that was started: the base name of process.argv[1]. TOOLS holds each tool's
// refusal code and exit code. A program that is not listed (a test runner that imports a tool, say) is
// refused under its own name with exit code 1.

import * as path from 'path';
import { assertNodeFloor, type NodeFloorOptions } from './nodeFloor.ts';

interface Tool extends NodeFloorOptions {
    /** The name in the refusal line when it is not the file's base name. */
    name?: string;
}

const TOOLS: ReadonlyMap<string, Tool> = new Map<string, Tool>([
    // scripts/
    ['backup-state', {}],
    ['capture-baselines', {}],
    ['check-action-pins', { exitCode: 2 }],
    ['check-commit-taxonomy', { exitCode: 2 }],
    ['check-deps', { exitCode: 2 }],
    ['check-knownbug-flips', { exitCode: 2 }],
    ['check-real-db-migration', { exitCode: 2 }],
    ['check-realpath-mocks', { exitCode: 2 }],
    ['check-recordings-compared', { exitCode: 2 }],
    ['check-signing-census', { exitCode: 2 }],
    ['check-sizes', { exitCode: 2 }],
    ['check-vi-mock-paths', { exitCode: 2 }],
    ['db-init', {}],
    ['db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }],
    ['forensic-db', {}],
    ['fork-capture', {}],
    ['fork-results-extract', {}],
    ['import-smoke', {}],
    ['lint-report', {}],
    ['nac01-exact-value-check', {}],
    ['red-proof-bot-wiring', { exitCode: 2 }],
    ['red-proof-conversions', { exitCode: 2 }],
    ['revert-proof', { exitCode: 2 }],
    ['run-fork-suite', {}],
    ['triage-report', { exitCode: 2 }],
    ['update-recordings', { exitCode: 2 }],
    ['verify-prod-untouched', {}],
    // .planning/audit/tools/
    ['assign-cards', { exitCode: 2 }],
    ['check', { exitCode: 2 }],
    ['fixture-check', {}],
    ['lib', { name: 'audit lib', exitCode: 2 }],
    ['relay-probe-tx006', { exitCode: 2 }],
    ['render', { exitCode: 2 }],
    ['seal-verify', { exitCode: 2 }],
    ['set-ruling', { exitCode: 2 }],
    ['set-triage', { exitCode: 2 }],
    // signing-census has no floor import of its own; it gets the floor through lib.ts.
    ['signing-census', { name: 'audit lib', exitCode: 2 }],
    ['slice-files', { exitCode: 2 }],
    ['test-identity', { exitCode: 2 }],
]);

const started = path.basename(process.argv[1] ?? 'node').replace(/\.[cm]?[jt]s$/, '');
const tool = TOOLS.get(started) ?? {};
assertNodeFloor(tool.name ?? started, tool);
