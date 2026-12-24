// test/unit/nodeFloor.test.ts
//
// Phase 25 plan 25-24 (R13, AC-41, Pitfall 10): the shared Node-version floor every script and audit
// tool calls (scripts/lib/nodeFloor.ts). It pins the floor's predicate and refusal line, and pins
// NODE_FLOOR_MAJOR to the two other places the project names its Node: .nvmrc's major (what CI's
// setup-node reads) and the floor of package.json engines.node. A Node bump that edits one of the
// three and not the others fails here.

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { assertNodeFloor, isAtNodeFloor, NODE_FLOOR_MAJOR, nodeFloorRefusal, nodeMajor } from '../../scripts/lib/nodeFloor.ts';
import { must } from '../helpers/must.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

afterEach(() => {
    vi.restoreAllMocks();
});

describe('Node floor helper (scripts/lib/nodeFloor.ts)', () => {
    it('isAtNodeFloor refuses Node 22 and 24 and accepts 26 and later', () => {
        expect(isAtNodeFloor('22.16.0')).toBe(false);
        expect(isAtNodeFloor('24.21.0')).toBe(false);
        expect(isAtNodeFloor('25.9.0')).toBe(false);
        expect(isAtNodeFloor('26.14.0')).toBe(true);
        expect(isAtNodeFloor('26.15.0')).toBe(true);
        expect(isAtNodeFloor('27.0.0')).toBe(true);
    });

    it('reads the major with or without a leading v, and treats an unreadable version as below the floor', () => {
        expect(nodeMajor('v26.15.0')).toBe(26);
        expect(nodeMajor('26.15.0')).toBe(26);
        expect(Number.isNaN(nodeMajor('not-a-version'))).toBe(true);
        expect(isAtNodeFloor('not-a-version')).toBe(false);
        expect(isAtNodeFloor('')).toBe(false);
    });

    it('NODE_FLOOR_MAJOR equals the major of .nvmrc and the floor major of package.json engines.node', () => {
        const nvmrc = fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8').trim();
        expect(nvmrc).toMatch(/^\d+\.\d+\.\d+$/);
        expect(Number(nvmrc.split('.')[0])).toBe(NODE_FLOOR_MAJOR);

        const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { engines?: { node?: string } };
        const floor = /^>=(\d+)\.\d+\.\d+$/.exec(pkg.engines?.node ?? '');
        expect(floor, `engines.node is ${JSON.stringify(pkg.engines?.node)}`).not.toBeNull();
        expect(Number(must(floor, 'the engines.node floor')[1])).toBe(NODE_FLOOR_MAJOR);
        expect(NODE_FLOOR_MAJOR).toBe(26);
    });

    it('the refusal line keeps the tool prefix and refusal code and names the running version', () => {
        expect(nodeFloorRefusal('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }, '24.21.0')).toBe(
            'db-upgrade: refused: DB_UPGRADE_BAD_RUNTIME: requires Node 26 or newer (.nvmrc); this is Node v24.21.0',
        );
        expect(nodeFloorRefusal('check-vi-mock-paths', { exitCode: 2 }, 'v22.16.0')).toBe(
            'check-vi-mock-paths: refused: requires Node 26 or newer (.nvmrc); this is Node v22.16.0',
        );
        expect(nodeFloorRefusal('db-upgrade', { code: 'DB_UPGRADE_BAD_RUNTIME' }, '26.15.0')).toBeNull();
    });

    it('assertNodeFloor returns on the running Node (at or above the floor) without exiting', () => {
        expect(isAtNodeFloor(process.versions.node), `this suite runs on Node ${process.version}`).toBe(true);
        const exit = vi.spyOn(process, 'exit').mockImplementation((): never => {
            throw new Error('process.exit called');
        });
        expect(() => {
            assertNodeFloor('nodeFloor.test', { code: 'X', exitCode: 2 });
        }).not.toThrow();
        expect(exit).not.toHaveBeenCalled();
    });
});
