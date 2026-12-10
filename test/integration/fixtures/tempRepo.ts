// test/integration/fixtures/tempRepo.ts
// Phase 24 plan 24-14 Task 6 (D-54, OD-74): a throwaway repo-like folder for the npm run db:upgrade
// tests, under the OS temp folder only. scripts/db-upgrade.ts backs up the folder that holds
// data/bot.db with scripts/backup-state.ts, which needs that folder to be the top of a git work tree
// with a HEAD commit (git rev-parse --show-toplevel, git rev-parse HEAD, git ls-files) and the files
// it always backs up (contracts/ignition/deployments/chain-1 with its journal, deployed addresses and a
// build-info JSON; .planning/baselines/phase-start.json; data/bot.db). It also writes
// .bot-state.json.bak, which backup-state.ts copies when present (optional since 25-03).
// CHAIN1_JOURNAL_REL is exported so a test can remove a file the backup always requires
// (FIXED_REQUIRED in scripts/backup-state.ts). Since 25-10 (R11, HH-01) the record lives in the
// contracts/ package, so every record path below is under contracts/ignition/deployments.
//
// A test file may not start git (test/unit/rails/spawnSites.test.ts), so the repository is written
// by hand with Node built-ins: .git/HEAD, a minimal config, and two loose objects (the empty tree and
// one commit of it, zlib-deflated, named by their SHA-1) with refs/heads/main pointing at the
// commit. Nothing is tracked, so git ls-files returns nothing and the backup's expected set is the
// walk plus its mandatory files.

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { deflateSync } from 'node:zlib';

/** The chain-1 Ignition journal, relative to the repo root: always required by scripts/backup-state.ts. */
export const CHAIN1_JOURNAL_REL = 'contracts/ignition/deployments/chain-1/journal.jsonl';

function writeObject(gitDir: string, type: string, body: Buffer): string {
    const raw = Buffer.concat([Buffer.from(`${type} ${body.length}\0`, 'utf8'), body]);
    const sha = createHash('sha1').update(raw).digest('hex');
    const dir = path.join(gitDir, 'objects', sha.slice(0, 2));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, sha.slice(2)), deflateSync(raw));
    return sha;
}

function writeRel(root: string, rel: string, data: string | Buffer): void {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
}

/** Make `root` (an existing empty folder) a repo-like folder db:upgrade can back up; data/ is left for the caller. */
export function makeTempRepo(root: string): void {
    const gitDir = path.join(root, '.git');
    fs.mkdirSync(path.join(gitDir, 'refs', 'heads'), { recursive: true });
    fs.mkdirSync(path.join(gitDir, 'refs', 'tags'), { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(gitDir, 'config'), '[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n');
    const tree = writeObject(gitDir, 'tree', Buffer.alloc(0));
    const who = 'db-upgrade test <db-upgrade-test@invalid> 1700000000 +0000';
    const commit = writeObject(gitDir, 'commit', Buffer.from(`tree ${tree}\nauthor ${who}\ncommitter ${who}\n\nfixture\n`, 'utf8'));
    fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'main'), `${commit}\n`);

    writeRel(root, '.planning/baselines/phase-start.json', `${JSON.stringify({ phase_start_sha: 'f'.repeat(40) })}\n`);
    writeRel(root, CHAIN1_JOURNAL_REL, '{"type":"DEPLOYMENT_INITIALIZE","chainId":1}\n');
    writeRel(root, 'contracts/ignition/deployments/chain-1/deployed_addresses.json', '{}\n');
    writeRel(root, 'contracts/ignition/deployments/chain-1/build-info/aaa.json', '{"id":"aaa"}\n');
    writeRel(root, '.bot-state.json.bak', '{"fixture":true}\n');
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
}
