// test/unit/botNodeFloor.test.ts
//
// Phase 26 plan 26-03 (R13, AC-61, D-17 items 1 and 4): the bot's Node floor, src/guards/nodeFloor.ts.
// Unlike the scripts' floor (scripts/lib/nodeFloor.ts, the major only) it compares major, minor and
// patch. src/ must not import scripts/, so the floor is a second constant, pinned to .nvmrc here. That
// src/main.ts imports it first is checked by mainEntry.test.ts (4) and env/entryEnvFirst.test.ts (a).

import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import * as path from 'node:path';
import { BOT_NODE_FLOOR, isAtBotNodeFloor } from '../../src/app/nodeFloor.ts';
import { must } from '../helpers/must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const REAL_VERSION = must(Object.getOwnPropertyDescriptor(process.versions, 'node'), 'the process.versions.node descriptor');

/** Load the module fresh, as src/main.ts does, in a process that reports `version`; returns what it did. */
async function loadOn(version: string): Promise<{ exits: unknown[]; written: unknown[][] }> {
    const exits: unknown[] = [];
    const written: unknown[][] = [];
    // The spy records the code and returns, as before (process.exit is typed never, so only the returned undefined is cast).
    vi.spyOn(process, 'exit').mockImplementation((code) => {
        exits.push(code);
        return undefined as never;
    });
    vi.spyOn(fs, 'writeSync').mockImplementation((...args: unknown[]) => written.push(args));
    Object.defineProperty(process.versions, 'node', { ...REAL_VERSION, value: version });
    try {
        vi.resetModules();
        await import('../../src/app/nodeFloor.ts');
    } finally {
        Object.defineProperty(process.versions, 'node', REAL_VERSION);
        vi.restoreAllMocks();
    }
    return { exits, written };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("the bot's Node floor (src/guards/nodeFloor.ts)", () => {
    it('refuses a version below 26.15.0 by major, minor or patch, and accepts 26.15.0 and later', () => {
        const judged = ['24.18.0', '26.14.9', '26.15.0', '26.15.1', '27.0.0'].map((v) => [v, isAtBotNodeFloor(v)]);
        expect(judged).toEqual([
            ['24.18.0', false],
            ['26.14.9', false],
            ['26.15.0', true],
            ['26.15.1', true],
            ['27.0.0', true],
        ]);
    });

    it('treats an unreadable or pre-release version as below the floor', () => {
        const accepted = ['not-a-version', '', '26', '26.15', '26.15.0-nightly', '26.15.0.1'].filter((v) => isAtBotNodeFloor(v));
        expect(accepted).toEqual([]);
    });

    it('the floor equals .nvmrc', () => {
        expect(BOT_NODE_FLOOR).toBe(fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8').trim());
    });

    it('loading it below the floor writes one line naming 26.15.0 to fd 2 and exits 1', async () => {
        const { exits, written } = await loadOn('26.14.9');
        expect(exits).toEqual([1]);
        expect(written).toEqual([[2, 'Refusing to start: the bot requires Node 26.15.0 or newer (.nvmrc); this is Node v26.14.9.\n']]);
    });

    it('loading it at the floor writes nothing and does not exit', async () => {
        expect(await loadOn('26.15.0')).toEqual({ exits: [], written: [] });
    });
});
