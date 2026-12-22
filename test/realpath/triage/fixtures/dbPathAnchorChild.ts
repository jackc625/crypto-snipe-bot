// test/realpath/triage/fixtures/dbPathAnchorChild.ts
//
// Phase 26 plan 26-04: the child process for AUD-DB-007.test.ts, started only through
// spawnRailedChild from a throwaway folder. Not a test file. Prints one RESULT <json> line.
//
// argv: <mode>
//   open      load the real src/utils/db on the DB_PATH the parent set. Opened: the path, schema
//             version, kill-switch and open-buy count, exit 0. Refused: the error's code and message,
//             exit 1.
//   resolve   what the real resolveDbPath makes of an unset DB_PATH and of ./data/bot.db, with the
//             repo root src/utils/db.ts uses. Text only: nothing is opened. Exit 0.

import * as path from 'node:path';
import { initChildDb, initChildLogger } from '../../../rails/initChild.ts';

const DB_MODULE = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'src', 'infra', 'db', 'index.ts');

function result(value: Record<string, unknown>): void {
    console.log(`RESULT ${JSON.stringify(value)}`);
}

async function open(): Promise<void> {
    try {
        const m = await import('../../../../src/infra/db/index.ts');
        await initChildLogger();
        await initChildDb();
        const version = m.requireDb().pragma('user_version', { simple: true });
        const pause = m.getPauseState.get() as { paused: number } | undefined;
        const buys = m.getOpenPositionCount.get() as { count: number };
        result({ opened: m.getDbFilePath(), version, paused: pause ? pause.paused : null, openBuys: buys.count });
        m.closeDb();
    } catch (err) {
        const e = err as { code?: string; message?: string } | undefined;
        result({ refused: e?.code ?? 'UNKNOWN', message: String(e?.message) });
        process.exit(1);
    }
    process.exit(0);
}

async function resolve(): Promise<void> {
    const { resolveDbPath } = await import('../../../../src/infra/db/dbPath.ts');
    const { findRepoRoot } = await import('../../../../src/infra/repoRoot.ts');
    const root = findRepoRoot(DB_MODULE);
    result({
        cwd: process.cwd(),
        unset: resolveDbPath(undefined, root, { vitest: false }),
        shipped: resolveDbPath('./data/bot.db', root, { vitest: false }),
    });
}

async function run(): Promise<void> {
    // .at() reads an argument as string | undefined, as it is (an index read would narrow it to string).
    const mode = process.argv.at(2);
    if (mode === 'open') await open();
    else if (mode === 'resolve') await resolve();
    else throw new Error(`unknown mode ${String(mode)} (open or resolve)`);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
