// scripts/check-empty-files-selftest.ts
//
// Phase 25 plan 25-04 (HYG-01, SPEC R9, AC-26, AUD-SCRIPTS-010): self-test of
// scripts/check-empty-files.sh. The check must judge what will be committed: the size of the
// staged blob, read from the repo root, so a run from a subfolder gives the same answer.
//
// Each case builds its own throwaway git repository under the OS temp folder (own local
// user.name / user.email, core.autocrlf false, no system or global git config, no GIT_*
// variables from the caller) and runs the real script in it with bash. The real repository is
// never an input and is never written; the temp folder is removed in finally.
//
// It is a script, not a test, because git may only be started from scripts/
// (test/unit/rails/spawnSites.test.ts); test/unit/checkEmptyFiles.test.ts runs it as a railed
// child. Node built-ins only: no dotenv, no src/ import.
//
// Usage: node scripts/check-empty-files-selftest.ts
// Prints one `PASS (<letter>) ...` or `FAIL (<letter>) ...` line per case, then `SELFTEST PASS`
// (exit 0) when every case behaves, else `SELFTEST FAIL <n> of <m> cases` (exit 1). A failure
// outside the cases (no git, no bash) exits 2.

import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { mayBeMissing } from '../src/infra/guardReads.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const posix = (p: string) => p.split(path.sep).join('/');
const SCRIPT = posix(path.join(REPO_ROOT, 'scripts', 'check-empty-files.sh'));
const RUN_TIMEOUT_MS = 60_000;

interface RunResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

/** The caller's environment without any GIT_* variable, with no system or global git config. */
function gitEnv(emptyGlobal: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
    env.GIT_CONFIG_NOSYSTEM = '1';
    env.GIT_CONFIG_GLOBAL = emptyGlobal;
    env.GIT_TERMINAL_PROMPT = '0';
    env.GIT_OPTIONAL_LOCKS = '0';
    return env;
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): RunResult {
    const r = cp.spawnSync(cmd, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: RUN_TIMEOUT_MS });
    if (r.error) throw new Error(`${cmd} ${args.join(' ')} could not run: ${r.error.message}`);
    return { status: r.status, stdout: mayBeMissing(r.stdout) ?? '', stderr: mayBeMissing(r.stderr) ?? '' };
}

/**
 * The bash that runs the script. On Windows this is Git for Windows' own bash, found next to the
 * git on PATH: a bare `bash` can resolve to the WSL launcher in System32, which would run the
 * script against Linux paths and say nothing about the hook git actually runs.
 */
function findBash(env: NodeJS.ProcessEnv): string {
    if (process.platform !== 'win32') return 'bash';
    const exec = run('git', ['--exec-path'], os.tmpdir(), env);
    if (exec.status !== 0) throw new Error(`git --exec-path failed (exit ${String(exec.status)}): ${exec.stderr.trim()}`);
    // <git root>/<mingw64|ucrt64|...>/libexec/git-core
    const gitRoot = path.resolve(exec.stdout.trim(), '..', '..', '..');
    for (const rel of [
        ['usr', 'bin', 'bash.exe'],
        ['bin', 'bash.exe'],
    ]) {
        const candidate = path.join(gitRoot, ...rel);
        if (fs.existsSync(candidate)) return candidate;
    }
    throw new Error(`no Git for Windows bash found under ${gitRoot}`);
}

class Repo {
    readonly dir: string;
    private readonly env: NodeJS.ProcessEnv;
    constructor(dir: string, env: NodeJS.ProcessEnv) {
        this.dir = dir;
        this.env = env;
        fs.mkdirSync(dir, { recursive: true });
        this.git('-c', 'init.defaultBranch=main', 'init', '-q');
        this.git('config', '--local', 'user.name', 'check-empty-files-selftest');
        this.git('config', '--local', 'user.email', 'check-empty-files-selftest@example.invalid');
        this.git('config', '--local', 'commit.gpgsign', 'false');
        this.git('config', '--local', 'core.autocrlf', 'false');
        this.put('README.md', 'seed\n');
        this.git('add', 'README.md');
        this.git('commit', '--no-verify', '-q', '-m', 'seed');
    }

    git(...args: string[]): string {
        const r = run('git', ['-C', this.dir, ...args], this.dir, this.env);
        if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed (exit ${String(r.status)}): ${r.stderr.trim()}`);
        return r.stdout;
    }

    put(rel: string, text: string): void {
        const p = path.join(this.dir, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
    }

    /** Stage `rel` with `staged` as its content, then leave `working` in the working tree. */
    stageThenWrite(rel: string, staged: string, working: string): void {
        this.put(rel, staged);
        this.git('add', '--', rel);
        this.put(rel, working);
    }

    mkdir(rel: string): string {
        const p = path.join(this.dir, rel);
        fs.mkdirSync(p, { recursive: true });
        return p;
    }
}

interface Case {
    letter: string;
    title: string;
    /** Returns null when the case behaves, else what went wrong. */
    check(repo: Repo, runCheck: (cwd: string) => RunResult): string | null;
}

const describeRun = (r: RunResult) => `exit ${String(r.status)}; stderr: ${JSON.stringify(r.stderr.trim())}`;
const names = (r: RunResult, file: string) => r.stderr.split(/\r?\n/).includes(`  - ${file}`);

function expectReported(r: RunResult, file: string, where: string): string | null {
    if (r.status === 1 && names(r, file)) return null;
    return `from ${where}: expected exit 1 naming ${file}, got ${describeRun(r)}`;
}

function expectPassed(r: RunResult, where: string): string | null {
    if (r.status === 0) return null;
    return `from ${where}: expected exit 0, got ${describeRun(r)}`;
}

const CASES: Case[] = [
    {
        letter: 'a',
        title: 'a file staged as an empty blob with a non-empty working copy is reported (run from the repo root)',
        check(repo, runCheck) {
            repo.stageThenWrite('empty.txt', '', 'not empty in the working tree\n');
            return expectReported(runCheck(repo.dir), 'empty.txt', 'the repo root');
        },
    },
    {
        letter: 'b',
        title: 'the same from a subfolder gives the same result as from the repo root',
        check(repo, runCheck) {
            repo.stageThenWrite('sub/empty.txt', '', 'not empty in the working tree\n');
            const fromRoot = runCheck(repo.dir);
            const fromSub = runCheck(path.join(repo.dir, 'sub'));
            const problem = expectReported(fromSub, 'sub/empty.txt', 'the subfolder sub/') ?? expectReported(fromRoot, 'sub/empty.txt', 'the repo root');
            if (problem) return problem;
            if (fromSub.stderr !== fromRoot.stderr)
                return `subfolder and root reports differ: ${JSON.stringify(fromSub.stderr)} vs ${JSON.stringify(fromRoot.stderr)}`;
            return null;
        },
    },
    {
        letter: 'c',
        title: 'a file staged non-empty whose working copy is then emptied passes',
        check(repo, runCheck) {
            repo.stageThenWrite('full.txt', 'staged content\n', '');
            return expectPassed(runCheck(repo.dir), 'the repo root');
        },
    },
    {
        letter: 'd',
        title: 'staged empty .gitkeep, .keep and .gitignore pass (allow-listed placeholders)',
        check(repo, runCheck) {
            repo.stageThenWrite('.gitkeep', '', '');
            repo.stageThenWrite('sub/.keep', '', '');
            repo.stageThenWrite('.gitignore', '', '');
            return expectPassed(runCheck(repo.dir), 'the repo root');
        },
    },
    {
        letter: 'e',
        title: 'a file empty in the index and the working tree is reported when run from a subfolder',
        check(repo, runCheck) {
            repo.stageThenWrite('blank.txt', '', '');
            return expectReported(runCheck(repo.mkdir('sub')), 'blank.txt', 'the subfolder sub/');
        },
    },
    {
        letter: 'f',
        title: 'a staged empty file whose name has a space and a non-ASCII letter is reported by its real name',
        check(repo, runCheck) {
            const file = 'odd dir/café note.txt';
            repo.stageThenWrite(file, '', '');
            return expectReported(runCheck(repo.dir), file, 'the repo root');
        },
    },
    {
        letter: 'g',
        title: 'a staged gitlink (a submodule commit, mode 160000) is skipped, not read as a blob',
        check(repo, runCheck) {
            // A commit ID this repository does not hold, as a submodule entry would carry.
            repo.git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},vendor/mod`);
            return expectPassed(runCheck(repo.dir), 'the repo root');
        },
    },
    {
        letter: 'h',
        title: 'a staged blob whose size cannot be read refuses the commit (25-REVIEW IN-30: fail closed)',
        check(repo, runCheck) {
            // A regular-file entry naming a blob that is not in the object store: cat-file fails.
            repo.git('update-index', '--add', '--cacheinfo', `100644,${'2'.repeat(40)},ghost.txt`);
            const r = runCheck(repo.dir);
            if (r.status === 1 && r.stderr.includes('could not read the staged size of ghost.txt')) return null;
            return `from the repo root: expected exit 1 saying the size of ghost.txt could not be read, got ${describeRun(r)}`;
        },
    },
];

function main(): number {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-check-empty-files-'));
    try {
        const emptyGlobal = path.join(parent, 'empty.gitconfig');
        fs.writeFileSync(emptyGlobal, '');
        const env = gitEnv(emptyGlobal);
        const bash = findBash(env);
        console.log(`check-empty-files self-test: script ${SCRIPT}; bash ${bash}`);
        const runCheck = (cwd: string) => run(bash, [SCRIPT], cwd, env);

        let failed = 0;
        for (const c of CASES) {
            let problem: string | null;
            try {
                problem = c.check(new Repo(path.join(parent, `case-${c.letter}`), env), runCheck);
            } catch (err) {
                problem = `setup error: ${(err as Error).message}`;
            }
            if (problem === null) {
                console.log(`PASS (${c.letter}) ${c.title}`);
            } else {
                failed += 1;
                console.log(`FAIL (${c.letter}) ${c.title}: ${problem}`);
            }
        }
        if (failed > 0) {
            console.log(`SELFTEST FAIL ${failed} of ${CASES.length} cases`);
            return 1;
        }
        console.log('SELFTEST PASS');
        return 0;
    } finally {
        fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
    }
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    try {
        process.exitCode = main();
    } catch (err) {
        console.error(`check-empty-files self-test: ${(err as Error).message}`);
        process.exitCode = 2;
    }
}

if (import.meta.main) runCli();
