// test/realpath/triage/AUD-SCRIPTS-019.test.ts
// Phase 24 plan 24-22 Task 5 (card OD-75, D-120): AUD-SCRIPTS-019 (24-REVIEW.md IN-58, S3).
//
// The finding: before it copies the backup, R9 (and the R10 rehearsal) sweeps every r9-work-* folder
// under the backup root (scripts/check-real-db-migration.ts sweep). Each folder is named
// r9-work-<pid>-<hex> by the run that made it, but the sweep never looks at that pid: when two runs
// share a backup root (an R9 run and a rehearsal, or two R9 runs), the second deletes the first one's
// working copy in the middle of its run.
//
// How: the reviewer's case on the real runR9, with a synthetic copy in a fake backup folder under the
// OS temp folder (allowTempRoot, the seam R9's own self-test uses). Beside the dated folder sits
// r9-work-<live pid>-abcd holding a file, named for a live process (this test runner's parent, so
// a different process that is certainly running), standing in for a concurrent run's work folder.
//   Correct:  the live run's folder is still there after runR9, which passes.
//   Observed: runR9 deletes it.
//
// Nothing here touches the network, data/ or the real baseline backup; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import { runR9 } from '../../../scripts/check-real-db-migration';
import { CURRENT_SCHEMA_VERSION, migrateSchema } from '../../../src/utils/dbSchema';
import { knownBug } from '../harness/knownBug';
import { tempFolder } from './fixtures/childCase';

describe('AUD-SCRIPTS-019: the R9 work-folder sweep and a concurrent run', () => {
    it("R9 leaves alone a work folder whose pid is a live process (another run's working copy)", (ctx) => {
        const root = path.join(tempFolder('scripts-019'), 'backups');
        const folder = path.join(root, '2026-01-01');
        fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
        const db = new Database(path.join(folder, 'data', 'bot.db'));
        try {
            migrateSchema(db);
        } finally {
            db.close();
        }
        const livePid = process.ppid;
        expect(livePid > 0 && livePid !== process.pid, 'the parent process is another live process').toBe(true);
        expect(() => process.kill(livePid, 0), 'the parent process is running').not.toThrow();
        const live = path.join(root, `r9-work-${livePid}-abcd`);
        fs.mkdirSync(live);
        fs.writeFileSync(path.join(live, 'bot.db'), 'a concurrent run working copy');
        const r = runR9(folder, CURRENT_SCHEMA_VERSION, { allowTempRoot: true, verifyBackup: () => ({ ok: true, detail: 'fixture: verified' }) }, () => undefined);
        knownBug(ctx, 'AUD-SCRIPTS-019', {
            claim: 'sweep-deletes-live-run-folder',
            correct: { liveFolderKept: true },
            observed: { liveFolderKept: false },
            actual: { liveFolderKept: fs.existsSync(path.join(live, 'bot.db')) },
            expectedPlain: 'The sweep removes only work folders whose run has ended (its pid is no longer a live process), so a concurrent run keeps its working copy.',
            actualPlain: 'The sweep removes every r9-work folder under the backup root, including the working copy of a run still in progress.',
        });
        expect(r.result, JSON.stringify(r.failures)).toBe('pass');
    });
});
