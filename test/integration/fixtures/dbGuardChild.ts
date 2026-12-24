// test/integration/fixtures/dbGuardChild.ts
//
// Phase 22 plan 22-09 Task 2 — child process for test/integration/dbGuards.test.ts. Runs
// OUTSIDE Vitest (withVitestEnv: false) under the rails preload, against temp fixtures only.
// argv: <mode> <db path>
//   boot:                  import src/utils/db (the real production module path)
//   race-delete:           the file is deleted between the probe and the write open
//   race-replace-v8/-v0/-other-v7: the file is replaced by the prepared sibling <path>.v8,
//                          <path>.v0 or <path>.other7 in that window (a rename: a new file)
// Prints OPENED <path> v<version> or REFUSED <code> <message>, then for race modes
// AFTER exists=<bool> sha256=<hex|none>. Exit 0 opened, 1 refused.

import { createHash } from 'crypto';
import * as fs from 'fs';
import { openGuardedDb } from '../../../src/infra/db/dbPath.ts';
import { CURRENT_SCHEMA_VERSION } from '../../../src/infra/db/dbSchema.ts';
import { initChildDb, initChildLogger } from '../../rails/initChild.ts';
import { must } from '../../helpers/must.ts';

const mode = must(process.argv[2], 'the mode argument');
const dbPath = must(process.argv[3], 'the database path argument');

function sha(p: string): string {
    return fs.existsSync(p) ? createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'none';
}

function printAfter(): void {
    process.stdout.write(`AFTER exists=${String(fs.existsSync(dbPath))} sha256=${sha(dbPath)}\n`);
}

function refused(err: unknown): never {
    const e = err as { code?: string; message?: string };
    process.stdout.write(`REFUSED ${e.code ?? 'UNKNOWN'} ${e.message ?? String(err)}\n`);
    if (mode !== 'boot') printAfter();
    process.exit(1);
}

const hooks: Record<string, () => void> = {
    'race-delete': () => {
        fs.unlinkSync(dbPath);
    },
    'race-replace-v8': () => {
        fs.renameSync(`${dbPath}.v8`, dbPath);
    },
    'race-replace-v0': () => {
        fs.renameSync(`${dbPath}.v0`, dbPath);
    },
    'race-replace-other-v7': () => {
        fs.renameSync(`${dbPath}.other7`, dbPath);
    },
};

async function run(): Promise<void> {
    if (mode === 'boot') {
        process.env.DB_PATH = dbPath;
        try {
            const m = await import('../../../src/infra/db/index.ts');
            await initChildLogger();
            await initChildDb();
            const version = m.requireDb().pragma('user_version', { simple: true });
            process.stdout.write(`OPENED ${m.getDbFilePath()} v${String(version)}\n`);
            m.closeDb();
            process.exit(0);
        } catch (err) {
            refused(err);
        }
    }

    const hook = hooks[mode];
    if (!hook) {
        process.stdout.write(`REFUSED BAD_MODE unknown mode ${mode}\n`);
        process.exit(2);
    }

    try {
        const db = openGuardedDb(dbPath, { vitest: false, current: CURRENT_SCHEMA_VERSION, raceHookForTests: hook });
        const version = db.pragma('user_version', { simple: true });
        process.stdout.write(`OPENED ${dbPath} v${String(version)}\n`);
        db.close();
        printAfter();
        process.exit(0);
    } catch (err) {
        refused(err);
    }
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
