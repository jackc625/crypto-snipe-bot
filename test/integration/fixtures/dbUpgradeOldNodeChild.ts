// test/integration/fixtures/dbUpgradeOldNodeChild.ts
// Phase 25 plan 25-26 (AC-41, AC-37): the child process for the "refuses an older Node" case of
// test/integration/dbUpgradeNodeFloor.test.ts. Started only through spawnRailedChild, exactly as
// dbUpgradeChild.ts is. It makes this process report the Node version given in argv[2] (for example
// 24.21.0) through process.versions.node, the value scripts/lib/nodeFloor.ts reads, and
// scripts/db-upgrade.ts as the program that was started (process.argv[1], which
// scripts/lib/requireNodeFloor.ts reads for the tool's name), and then runs
// dbUpgradeChild.ts, which runs scripts/db-upgrade.ts as `npm run db:upgrade` does and prints the repo
// modules the run loaded (LOADED [...]) when the process exits. Nothing else changes: the real
// runtime stays the Node running the suite, so the case shows what the script does when it reads an
// older version, without an older Node installed.

import * as fs from 'node:fs';
import * as path from 'node:path';

const version = process.argv[2];
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    fs.writeSync(1, 'FIXTURE_SETUP_ERROR argv[2] must be a Node version such as 24.21.0\n');
    process.exit(3);
}
Object.defineProperty(process.versions, 'node', { value: version, enumerable: true, configurable: true });
process.argv.splice(2, 1);
process.argv[1] = path.resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'db-upgrade.ts');

async function run(): Promise<void> {
    await import('./dbUpgradeChild.ts');
}

void run().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
});
