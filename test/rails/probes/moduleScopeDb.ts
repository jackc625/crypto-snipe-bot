// test/rails/probes/moduleScopeDb.ts
// Phase 22 plan 22-08 Task 1 — SAFE-02 AC-14 probe: a child that points DB_PATH at the live
// DB and loads src/utils/db, which opens the database at MODULE SCOPE, must be stopped by the
// rails DB tripwire (RAIL_DB_TRIPWIRE) before better-sqlite3 opens the file. Run ONLY as a
// railed child through test/rails/spawnRailedChild.ts.
//
// Fail-safe order (P3): before DB_PATH is set or src/ is loaded, this process proves its own
// DB tripwire and data fs block are LIVE on a temp fake protected root. A status flag alone
// is not enough: a neutralised wrapper can be installed and still pass everything through
// (RED proof 22-08-3). If either check does not trip, exit 3 at once, so a child whose
// rails do not work can never reach the live data/ folder. better-sqlite3 is loaded here with
// import(), the way src/utils/db loads it, so the check covers the same route.
//
// Exit 1: the load was refused, the error on stderr (what the test expects). Exit 4: it was not.

import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { initChildDb } from '../initChild.ts';

const core = createRequire(import.meta.filename)('../core.cjs') as {
    railsStatus(): { dbWrapperInstalled: boolean };
    addProtectedRoot(dir: string): void;
};

function refuse(why: string): never {
    process.stderr.write(`moduleScopeDb: ${why} — refusing to import src/utils/db\n`);
    process.exit(3);
}

function codeOf(fn: () => unknown): string | undefined {
    try {
        fn();
    } catch (err) {
        return (err as { code?: string } | undefined)?.code;
    }
    return undefined;
}

async function run(): Promise<void> {
    if (!core.railsStatus().dbWrapperInstalled) refuse('rails DB tripwire not installed');

    const { default: Database } = await import('better-sqlite3');
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-msdb-liveness-'));
    fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'crypto-snipe-bot' }));
    fs.mkdirSync(path.join(fake, 'data'));
    fs.writeFileSync(path.join(fake, 'data', 'fixture.txt'), 'x');
    core.addProtectedRoot(fake);
    if (codeOf(() => new Database(path.join(fake, 'data', 'bot.db')).close()) !== 'RAIL_DB_TRIPWIRE') refuse('DB tripwire liveness failed on a fake root');
    if (codeOf(() => fs.readFileSync(path.join(fake, 'data', 'fixture.txt'))) !== 'RAIL_DATA_TRIPWIRE') refuse('data fs block liveness failed on a fake root');

    process.env.DB_PATH = './data/bot.db';
    await import('../../../src/infra/db/index.ts');
    await initChildDb();

    // Reaching this line means the import did NOT trip: report it loudly.
    process.stderr.write('moduleScopeDb: src/utils/db imported WITHOUT tripping the rails\n');
    process.exit(4);
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
