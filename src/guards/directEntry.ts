// src/guards/directEntry.ts
//
// Phase 22 plan 22-13: SAFE-04 / D-07. src/bot.ts must only be started through src/main.ts,
// which takes the single-instance lock first.
//
// This module must stay the FIRST statement of src/bot.ts. An ES module's imports run in
// source order, and every later import of bot.ts has side effects when it
// loads (config, the DB open and migration, the notifier). A refusal placed anywhere else runs
// after them. Importing bot.ts from anything else (src/main.ts, a test, a script) is not a
// direct start and is left alone.
//
// It reads no environment variable and imports only fs and path, so it can run before
// anything else exists. The process entry point is read from process.argv[1]: import.meta.main
// is about this module, never about the file that imports it (Phase 26 plan 26-09).

import fs from 'fs';
import path from 'path';

const REFUSAL =
    "Refusing to start: start the bot with Node 26's node.exe on src/main.ts (docs/operations/going-live.md section 8; not npm start), which takes the single-instance process lock first (SAFE-04).\n";

function canonical(file: string): string {
    let resolved = path.resolve(file);
    try {
        const real = fs.realpathSync.native(resolved);
        if (typeof real === 'string') resolved = real;
    } catch {
        // A file that cannot be resolved still compares by its full path.
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** True when mainFile (the process entry point) is the same file as entryFile. */
export function isDirectEntry(entryFile: string, mainFile: string | undefined): boolean {
    if (mainFile === undefined) return false;
    return canonical(entryFile) === canonical(mainFile);
}

/** Exits the process with code 1 when entryFile is the file the process was started from. */
export function refuseIfDirectEntry(entryFile: string): void {
    if (isDirectEntry(entryFile, process.argv[1])) {
        process.stderr.write(REFUSAL);
        process.exit(1);
    }
}

refuseIfDirectEntry(path.join(import.meta.dirname, '..', 'bot.ts'));
