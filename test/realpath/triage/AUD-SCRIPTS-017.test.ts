// test/realpath/triage/AUD-SCRIPTS-017.test.ts
// Phase 24 plan 24-22 Task 3 (card OD-75, D-120): AUD-SCRIPTS-017 (24-REVIEW.md IN-55, S3).
//
// The finding: the flip gate's HEAD-only path (scripts/check-knownbug-flips.ts headBody, used by
// --report and --head without --since) runs `git -C <repo> log -1` with the caller's environment.
// The --since reads drop every GIT_* variable (gitEnv), so a hook's GIT_DIR cannot redirect them;
// headBody does not, so run from a hook (or any shell with GIT_DIR set) it reads ANOTHER repository's
// HEAD message and judges this repository's flips against that commit's Fixes: trailers.
//
// How: the reviewer's case, the real CLI in one railed child (spawnRailedChild, its own rail ledger
// checked): `--report <fixture>` where the fixture's one failed test is the knownBug fix signal of
// AUD-ZZZ-999, with GIT_DIR pointing at a throwaway repository whose HEAD message carries
// `Fixes: AUD-ZZZ-999`. This repository's own HEAD never names AUD-ZZZ-999.
//   Correct:  the gate judges this repository's HEAD: UNNAMED FLIP AUD-ZZZ-999, exit 1.
//   Observed: it reads the throwaway repository's HEAD: FLIPS OK named=AUD-ZZZ-999, exit 0.
// The throwaway repository is written as plain files (a HEAD ref, an empty tree object and one commit
// object, zlib-compressed as git stores loose objects), because a test may not start git itself
// (test/unit/rails/spawnSites.test.ts); only the CLI under test runs git.
//
// Nothing here touches the network, data/ or this repository's history; every file is under the OS
// temp folder and removed after the test.

import { describe, expect, it, onTestFailed } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { deflateSync } from 'node:zlib';
import { REPO_ROOT, spawnRailedChild } from '../../rails/spawnRailedChild';
import { knownBug } from '../harness/knownBug';
import { describeRun, expectRailedLoopbackOnly, newCaseId, outputLines, tempFolder, TS_NODE_BIN } from './fixtures/childCase';

// ts-node start-up of the gate and its taxonomy import, plus one git call: a few seconds alone,
// more under the full parallel run.
const CHILD_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 100_000;

const FLIP_ID = 'AUD-ZZZ-999';

/** Writes one loose git object and returns its SHA-1. */
function writeObject(gitDir: string, type: 'tree' | 'commit', body: Buffer): string {
    const raw = Buffer.concat([Buffer.from(`${type} ${body.length}\0`, 'utf8'), body]);
    const sha = createHash('sha1').update(raw).digest('hex');
    const dir = path.join(gitDir, 'objects', sha.slice(0, 2));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, sha.slice(2)), deflateSync(raw));
    return sha;
}

/** A throwaway repository (git dir only) whose HEAD commit message carries `Fixes: <FLIP_ID>`. */
function throwawayRepo(root: string): string {
    const gitDir = path.join(root, 'other-repo.git');
    fs.mkdirSync(path.join(gitDir, 'refs', 'heads'), { recursive: true });
    fs.mkdirSync(path.join(gitDir, 'refs', 'tags'), { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = true\n');
    const tree = writeObject(gitDir, 'tree', Buffer.alloc(0));
    const who = 'fixture <fixture@invalid> 1700000000 +0000';
    const message = `behavior(24-22): a commit of another repository\n\nFixes: ${FLIP_ID}\n`;
    const commit = writeObject(gitDir, 'commit', Buffer.from(`tree ${tree}\nauthor ${who}\ncommitter ${who}\n\n${message}`, 'utf8'));
    fs.writeFileSync(path.join(gitDir, 'refs', 'heads', 'main'), `${commit}\n`);
    fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/main\n');
    return gitDir;
}

/** A Vitest JSON report whose one failed test is the knownBug fix signal of FLIP_ID. */
function flipReport(root: string): string {
    const file = path.join(root, 'flip-report.json');
    const t = (title: string, status: string, msg?: string) => ({ ancestorTitles: ['fixture'], title, fullName: `fixture ${title}`, status, failureMessages: msg ? [msg] : [] });
    fs.writeFileSync(
        file,
        JSON.stringify({
            numFailedTestSuites: 2,
            numFailedTests: 1,
            success: false,
            testResults: [
                {
                    name: path.join(REPO_ROOT, 'test', 'realpath', 'triage', `${FLIP_ID}.test.ts`),
                    status: 'failed',
                    message: '',
                    assertionResults: [t('flips', 'failed', `Error: ${FLIP_ID} now behaves correctly: remove this marker (it looks fixed)`), t('control', 'passed')],
                },
            ],
        }),
    );
    return file;
}

describe('AUD-SCRIPTS-017: the flip gate HEAD-only path and a caller GIT_DIR', () => {
    it('with GIT_DIR naming another repository, --report judges this repository HEAD (UNNAMED FLIP, exit 1)', { timeout: TEST_TIMEOUT_MS }, (ctx) => {
        const root = tempFolder('scripts-017');
        const gitDir = throwawayRepo(root);
        const report = flipReport(root);
        const ledgerRunId = newCaseId('scripts017');
        const run = spawnRailedChild(process.execPath, [TS_NODE_BIN, '--transpile-only', path.join(REPO_ROOT, 'scripts', 'check-knownbug-flips.ts'), '--report', report], {
            inheritedEnv: { GIT_DIR: gitDir },
            ledgerRunId,
            timeoutMs: CHILD_TIMEOUT_MS,
        });
        onTestFailed(() => {
            console.error(`[AUD-SCRIPTS-017] ${describeRun(run)}`);
        });
        expectRailedLoopbackOnly(ledgerRunId);
        const lines = outputLines(run);
        knownBug(ctx, 'AUD-SCRIPTS-017', {
            claim: 'head-body-reads-caller-git-dir',
            correct: { exit: 1, unnamedFlip: true },
            observed: { exit: 0, unnamedFlip: false },
            actual: { exit: run.status, unnamedFlip: lines.some((l) => l.startsWith(`UNNAMED FLIP ${FLIP_ID} in test/realpath/triage/${FLIP_ID}.test.ts`)) },
            expectedPlain: 'With GIT_DIR set by the caller, the gate still judges the flip against this repository HEAD and reports it unnamed.',
            actualPlain: 'The gate reads the other repository HEAD, takes its Fixes: line as named and prints FLIPS OK.',
        });
        expect(lines.some((l) => l.startsWith(`FLIPS OK named=${FLIP_ID} flipped=${FLIP_ID}`)), 'the gate read the throwaway repository HEAD').toBe(true);
    });
});
