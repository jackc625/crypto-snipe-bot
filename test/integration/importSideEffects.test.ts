// test/integration/importSideEffects.test.ts
//
// Phase 27 plan 27-19 (STRUCT-04, SPEC AC-21; CONTEXT D-08, D-15, D-21, D-32; 27-PLACEMENT.md section 7):
// importing any src/ module but src/app/main.ts has no observable effect. One fresh railed child
// (fixtures/importSideEffectsChild.ts, VITEST unset, the inert test env deleted, so the environment is
// empty but for the OS essentials and the rails' keys) imports every src/**/*.ts module except
// src/app/main.ts, in sorted order, and after each import compares what it watches: files opened or
// created, timers and immediates (unref'd ones included, Pitfall 10), sockets, HTTP requests and DNS
// lookups, process.env, process event listeners, stdout and stderr bytes, and process.exit. Any
// difference, and any import that throws, is a finding naming the module. The named import-time
// exceptions (registerSingleton, the inert logger root and its child() calls, bindAntiRugArm, the
// evaluateRugSignals binding, bindExitMonitorArm, the exit worker's allocation, and the Node floor, which on
// the pinned Node does nothing) have no observable effect, so nothing is exempted.
//
// The scan refuses fewer than 100 modules imported, so an empty walk can never pass.

import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import { REPO_ROOT, spawnRailedChild } from '../rails/spawnRailedChild.ts';
import { must } from '../helpers/must.ts';

const CHILD = path.join(REPO_ROOT, 'test', 'integration', 'fixtures', 'importSideEffectsChild.ts');
/** The same text is RESULT_PREFIX in the child. */
const RESULT_PREFIX = 'IMPORT_SIDE_EFFECTS ';
const MODULE_FLOOR = 100;
const CHILD_TIMEOUT_MS = 240_000;

interface ScanResult {
    imported: number;
    modules: number;
    findings: Array<{ module: string; kind: string; detail: string[] }>;
}

describe('import side effects (AC-21)', () => {
    it(
        'one fresh railed child with an empty environment imports every src module but app/main.ts and observes no effect',
        () => {
            const r = spawnRailedChild(process.execPath, [CHILD], { withVitestEnv: false, timeoutMs: CHILD_TIMEOUT_MS });
            const out = `${r.stdout}\n${r.stderr}`;
            expect(r.status, `child status ${String(r.status)}\n${out.slice(-3000)}`).toBe(0);
            const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith(RESULT_PREFIX));
            expect(line, `the child printed its result line:\n${out.slice(-3000)}`).toBeDefined();
            const result = JSON.parse(must(line, 'the result line').slice(RESULT_PREFIX.length)) as ScanResult;
            process.stdout.write(`importSideEffects: ${result.imported} of ${result.modules} modules imported, ${result.findings.length} findings\n`);
            expect(result.findings).toEqual([]);
            expect(result.imported).toBe(result.modules);
            expect(result.imported).toBeGreaterThanOrEqual(MODULE_FLOOR);
        },
        CHILD_TIMEOUT_MS + 30_000,
    );
});
