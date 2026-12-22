// src/guards/nodeFloor.ts
//
// Phase 26 plan 26-03 (R13, AC-61; D-17 items 1 and 4): the bot's Node floor. src/main.ts imports this
// module first, for its side effect: below BOT_NODE_FLOOR it writes one line to fd 2 and exits 1
// before the env loader, the process lock or any other module loads. It has to be an import: in an ES
// module every import runs before the file's first statement. Node built-ins only.
//
// It compares major, minor and patch; the scripts' floor (scripts/lib/nodeFloor.ts) is the major only.
// src/ must not import scripts/, so this is a second constant; test/unit/botNodeFloor.test.ts pins it
// to .nvmrc. Node older than 22.18 cannot open a .ts file and refuses the start with its own error.

import fs from 'fs';

/** The lowest Node version the bot starts on (.nvmrc). */
export const BOT_NODE_FLOOR = '26.15.0';

/** [major, minor, patch] of a release version such as "26.15.0"; null when it is not one (a pre-release included). */
function releaseParts(version: string): [number, number, number] | null {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** True when `version` is at or above the floor. An unreadable version is below it (fail closed). */
export function isAtBotNodeFloor(version: string): boolean {
    const running = releaseParts(version);
    const floor = releaseParts(BOT_NODE_FLOOR);
    if (running === null || floor === null) return false;
    const [major, minor, patch] = running;
    const [floorMajor, floorMinor, floorPatch] = floor;
    if (major !== floorMajor) return major > floorMajor;
    if (minor !== floorMinor) return minor > floorMinor;
    return patch >= floorPatch;
}

if (!isAtBotNodeFloor(process.versions.node)) {
    fs.writeSync(2, `Refusing to start: the bot requires Node ${BOT_NODE_FLOOR} or newer (.nvmrc); this is Node v${process.versions.node}.\n`);
    process.exit(1);
}
