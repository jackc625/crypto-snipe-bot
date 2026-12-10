// scripts/lib/nodeFloor.ts
//
// Phase 25 plan 25-24 (R13, AC-41, OD-13, D-10): the one Node-version floor for every script under
// scripts/ and every audit tool under .planning/audit/tools/. Until this plan each of them refused
// any Node but the one native-module ABI the better-sqlite3 12 binary was built for (the Phase 22
// runtime). better-sqlite3 13 (plan 25-22) is N-API, so the ABI no longer decides anything;
// the floor is the Node major the project runs on. NODE_FLOOR_MAJOR equals .nvmrc's major and the
// floor of package.json engines.node (test/unit/nodeFloor.test.ts pins all three equal).
//
// Node built-ins only and no side effect at import. A tool imports this module first and calls
// assertNodeFloor before its other imports (TypeScript's CommonJS output keeps statement order), so
// a Node below the floor is refused before any other module loads. Below the floor it writes one
// line to fd 2 and exits with the tool's own exit code:
//   <tool>: refused: [<CODE>: ]requires Node 26 or newer (.nvmrc); this is Node v<version>

import * as fs from 'fs';

/** The lowest Node major any script or audit tool runs on (.nvmrc's major, engines.node's floor). */
export const NODE_FLOOR_MAJOR = 26;

interface NodeFloorOptions {
    /** The tool's refusal code, printed after "refused:" (for example DB_UPGRADE_BAD_RUNTIME). */
    code?: string;
    /** The tool's own exit code for a refusal; default 1. */
    exitCode?: number;
}

/** The major of a Node version such as "26.15.0" or "v26.15.0"; NaN when it cannot be read. */
export function nodeMajor(version: string = process.versions.node): number {
    const m = /^v?(\d+)(?:\.|$)/.exec(version);
    return m === null ? Number.NaN : Number(m[1]);
}

/** True when the version is at or above the floor. An unreadable version is below it (fail closed). */
export function isAtNodeFloor(version: string = process.versions.node): boolean {
    return nodeMajor(version) >= NODE_FLOOR_MAJOR;
}

/** The refusal line for `version` (without the newline), or null when the version is at or above the floor. */
export function nodeFloorRefusal(tool: string, opts: NodeFloorOptions = {}, version: string = process.versions.node): string | null {
    if (isAtNodeFloor(version)) return null;
    const code = opts.code === undefined ? '' : `${opts.code}: `;
    return `${tool}: refused: ${code}requires Node ${NODE_FLOOR_MAJOR} or newer (.nvmrc); this is Node v${version.replace(/^v/, '')}`;
}

/** Refuses (fd 2 line, then process.exit) when the running Node is below the floor; returns otherwise. */
export function assertNodeFloor(tool: string, opts: NodeFloorOptions = {}): void {
    const refusal = nodeFloorRefusal(tool, opts);
    if (refusal === null) return;
    fs.writeSync(2, `${refusal}\n`);
    process.exit(opts.exitCode ?? 1);
}
