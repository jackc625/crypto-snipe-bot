// test/rails/spawnRailedChild.ts
//
// Phase 22 plan 22-08 Task 1 — SAFE-02 D-03: the ONLY sanctioned way for a test to start a
// child process (review concerns L194@e2e59f6 and L202@e2e59f6).
//
// Every child gets the same setup-layer rails as a Vitest worker: its env is built from
// scratch out of the committed inert sentinels (test/.env.test) plus a fixed list of OS
// essentials (the parent env is never spread into it), and NODE_OPTIONS loads the rails entry
// (test/rails/preload.cjs, or test/rails/setup-fork.cjs for the fork-entry proof) with
// `--require ${JSON.stringify(absPath)}`. NODE_OPTIONS is applied LAST, so no option can
// remove the preload. Node reads NODE_OPTIONS before any user code, so the rails are in
// place before the child's first module-scope import.
//
// Fail-closed limits, all checked BEFORE anything is spawned (each error names its limit):
//   [limit: command]      cmd must be process.execPath, 'node' or 'npx'. Any other program
//                         would not be a Node process and would get no preload at all.
//                         'node' runs as process.execPath (Node 22.16.0, D-21); 'npx' runs as
//                         npx.cmd with shell: true on win32 and always with `--no`, so npx can
//                         never contact the registry (RESEARCH Pattern 4).
//   [limit: envOverrides] keys must be test/.env.test app keys and values strings. The child
//                         re-validates them in core.applyChildOverrides (a generated temp
//                         module loaded by a second --require AFTER the rails entry).
//   [limit: homeOverride] HOME/USERPROFILE may only point at an absolute path under
//                         os.tmpdir() (a fake home can never be the operator's real one).
//   [limit: nodeOptions]  only --expose-gc, --preserve-symlinks, --preserve-symlinks-main,
//                         --no-warnings, --max-old-space-size=<n>, --stack-size=<n>.
//   [limit: env-file]     no argument may be or start with --env-file (covers
//                         --env-file-if-exists): Node reads an env file BEFORE any JS
//                         preload runs, so it would load values the rails never scrub.
//   [limit: require]      -r / --require only for ts-node/register or
//                         ts-node/register/transpile-only; --import / --loader /
//                         --experimental-loader are refused (another module loaded ahead of
//                         or beside the rails could undo them).
//   [limit: path]         no path-like argument (contains / or \ or starts with .), and no
//                         cwd, may canonicalise inside <repo>/data/ or to <repo>/.env /
//                         <repo>/.env.* other than .env.example.
//   [limit: inheritedEnv] inheritedEnv may not name NODE_OPTIONS, PATH/Path, VITEST or any
//                         VITEST_* key, any CSB_RAIL_* key, any NODE_* key, or any OS essential
//                         below. Its values are only the literals the test passes (it is never
//                         filled from process.env); the child's own rails then scrub or
//                         preserve them exactly as a worker's rails would.
//   [limit: ledgerRunId]  must match ^case-[a-z0-9-]+$. It replaces the parent's CSB_RAIL_RUN_ID
//                         so one case's ledger can be read in isolation even through npx, whose
//                         wrapper process has a different pid. It only chooses a ledger folder
//                         and decides no enforcement.
//
// Child env, in order: every key of test/.env.test; then inheritedEnv; then only these OS
// essentials copied from process.env: SystemRoot, ComSpec, PATHEXT, APPDATA, LOCALAPPDATA,
// USERPROFILE, HOME, TEMP, TMP, TMPDIR, and PATH with path.dirname(process.execPath) first;
// HOME and USERPROFILE replaced by homeOverride when given; CSB_RAIL_RUN_ID copied from
// process.env when set (ledger location only); VITEST=true unless withVitestEnv === false;
// and last NODE_OPTIONS = --require <rails entry> [--require <overrides module>] [nodeOptions].
//
// killProcessTree(pid) is the only sanctioned force-kill (taskkill /F /T on win32, SIGKILL
// elsewhere); it lives here because the 22-11 spawn gate allows no child_process use in any
// other test file. watchProcessTree(pid, ms) (plan 25-08) lives here for the same reason: taken
// just before killProcessTree, it lets a caller wait until every process of the tree has fully
// exited (on win32 a force-killed process closes its files before its mapped views are released). test/fork/setup.ts is the single exempt spawner: it starts Hardhat and
// needs the network (22-11 sanitises its child env).
//
// No option removes a rail (P5 / NAC-05): options only change the child's app-key values,
// its home folder, an enumerated set of harmless Node flags, and which rails entry preloads.

import { spawn, spawnSync, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseDotenv } from 'dotenv';

export interface CliResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

export interface SpawnRailedOptions {
    cwd?: string;
    envOverrides?: Record<string, string>;
    homeOverride?: string;
    withVitestEnv?: boolean;
    railsEntry?: 'preload' | 'setup-fork';
    nodeOptions?: string[];
    timeoutMs?: number;
    inheritedEnv?: Record<string, string>;
    input?: string;
    ledgerRunId?: string;
}

const IS_WIN = process.platform === 'win32';

const OS_ESSENTIAL_KEYS = Object.freeze(['SystemRoot', 'ComSpec', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']);
const ALLOWED_NODE_OPTIONS = Object.freeze(['--expose-gc', '--preserve-symlinks', '--preserve-symlinks-main', '--no-warnings']);
const ALLOWED_NODE_OPTION_RES = Object.freeze([/^--max-old-space-size=\d+$/, /^--stack-size=\d+$/]);
const ALLOWED_REQUIRES = Object.freeze(['ts-node/register', 'ts-node/register/transpile-only']);
const LEDGER_RUN_ID_RE = /^case-[a-z0-9-]+$/;

function findRepoRoot(start: string): string {
    let dir = start;
    for (;;) {
        const pkg = path.join(dir, 'package.json');
        if (fs.existsSync(pkg)) {
            try {
                if (JSON.parse(fs.readFileSync(pkg, 'utf8')).name === 'crypto-snipe-bot') return dir;
            } catch {
                /* keep walking */
            }
        }
        const parent = path.dirname(dir);
        if (parent === dir) throw new Error(`spawnRailedChild: no package.json named crypto-snipe-bot above ${start}`);
        dir = parent;
    }
}

export const REPO_ROOT = findRepoRoot(__dirname);
const RAILS_DIR = path.join(REPO_ROOT, 'test', 'rails');
const RAILS_ENTRIES = Object.freeze({
    preload: path.join(RAILS_DIR, 'preload.cjs'),
    'setup-fork': path.join(RAILS_DIR, 'setup-fork.cjs'),
});
const CORE_PATH = path.join(RAILS_DIR, 'core.cjs');

/** The committed inert sentinels (test/.env.test), parsed exactly as core.cjs parses them. */
export function readSentinels(): Record<string, string> {
    return parseDotenv(fs.readFileSync(path.join(REPO_ROOT, 'test', '.env.test')));
}

function refuse(limit: string, detail: string): never {
    throw new Error(`spawnRailedChild refused [limit: ${limit}]: ${detail}`);
}

function keyIs(k: string, name: string): boolean {
    return IS_WIN ? k.toUpperCase() === name.toUpperCase() : k === name;
}

// ---------------------------------------------------------------------------
// Path canonicalisation (directories through realpath; files keep their name, never opened)
// ---------------------------------------------------------------------------

function normalizeWin(p: string): string {
    if (!IS_WIN) return p;
    let s = p;
    if (/^\\\\[?.]\\UNC\\/i.test(s)) s = '\\\\' + s.slice(8);
    else if (/^\\\\[?.]\\[A-Za-z]:/.test(s)) s = s.slice(4);
    const root = path.parse(s).root;
    const segs = s
        .slice(root.length)
        .split(/[\\/]+/)
        .map((x) => x.replace(/:.*$/, '').replace(/[. ]+$/, ''))
        .filter((x) => x !== '');
    return (root + segs.join('\\')).toLowerCase();
}

function canonPath(p: string, base: string): string {
    let cur = path.resolve(base, p);
    const tail: string[] = [];
    for (;;) {
        let isDir = false;
        try {
            isDir = fs.lstatSync(cur).isDirectory();
        } catch {
            isDir = false;
        }
        if (isDir) {
            try {
                cur = fs.realpathSync.native(cur);
            } catch {
                /* keep lexical */
            }
            break;
        }
        const parent = path.dirname(cur);
        if (parent === cur) break;
        tail.unshift(path.basename(cur));
        cur = parent;
    }
    return normalizeWin(path.join(cur, ...tail));
}

const CANON_ROOT = canonPath(REPO_ROOT, REPO_ROOT);
const CANON_DATA = canonPath(path.join(REPO_ROOT, 'data'), REPO_ROOT);
const CANON_TMP = canonPath(os.tmpdir(), REPO_ROOT);

function isInside(child: string, parent: string): boolean {
    return child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
}

function envBasenameBlocked(base: string): boolean {
    const b = IS_WIN
        ? base
              .replace(/:.*$/, '')
              .replace(/[. ]+$/, '')
              .toLowerCase()
        : base;
    return b === '.env' || (b.startsWith('.env.') && b !== '.env.example');
}

function checkPathLike(raw: string, base: string, what: string): void {
    const cands = [raw];
    const eq = raw.indexOf('=');
    if (eq > 0) cands.push(raw.slice(eq + 1));
    for (const c of cands) {
        if (c === '') continue;
        if (!(c.includes('/') || c.includes('\\') || c.startsWith('.'))) continue;
        let s = c;
        if (/^file:/i.test(s)) {
            try {
                s = new URL(s).pathname;
                if (IS_WIN && /^\/[A-Za-z]:/.test(s)) s = s.slice(1);
                s = decodeURIComponent(s);
            } catch {
                continue;
            }
        }
        const can = canonPath(s, base);
        if (can === CANON_DATA || isInside(can, CANON_DATA))
            refuse('path', `${what} ${JSON.stringify(raw)} points inside the live data folder (${CANON_DATA})`);
        if (path.dirname(can) === CANON_ROOT && envBasenameBlocked(path.basename(can))) {
            refuse('path', `${what} ${JSON.stringify(raw)} names the repo .env file`);
        }
    }
}

// ---------------------------------------------------------------------------
// Validation (fail closed, before spawning)
// ---------------------------------------------------------------------------

interface Plan {
    file: string;
    args: string[];
    shell: boolean;
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    overridesDir: string | null;
}

/**
 * Every fail-closed limit, as a pure check: it never spawns and never writes anything.
 * spawnRailedChild / spawnRailedChildAsync call it first; the 'spawn limits' tests call it
 * directly, so even a neutralised check (RED proof 22-08-8) can never start a forbidden child.
 */
export function checkSpawnLimits(cmd: string, args: string[], opts: SpawnRailedOptions = {}): void {
    const o = opts || {};
    // [limit: command]
    if (cmd !== process.execPath && cmd !== 'node' && cmd !== 'npx') {
        refuse('command', `${JSON.stringify(cmd)} is not process.execPath, 'node' or 'npx' (a non-Node program would get no rails preload)`);
    }
    if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) refuse('args', 'args must be an array of strings');
    const cwd = o.cwd === undefined ? REPO_ROOT : o.cwd;
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) refuse('path', `cwd must be an absolute path, got ${JSON.stringify(cwd)}`);
    const canCwd = canonPath(cwd, REPO_ROOT);
    if (canCwd === CANON_DATA || isInside(canCwd, CANON_DATA)) refuse('path', `cwd ${JSON.stringify(cwd)} is inside the live data folder`);

    // [limit: env-file] / [limit: require] / [limit: path]
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('--env-file')) refuse('env-file', `${JSON.stringify(a)} — Node reads an env file before any JS preload runs`);
        if (a === '-r' || a === '--require') {
            const v = args[i + 1];
            if (v === undefined || !ALLOWED_REQUIRES.includes(v))
                refuse('require', `${a} ${JSON.stringify(v)} — only ${ALLOWED_REQUIRES.join(' / ')} may be required`);
            i += 1;
            continue;
        }
        const reqEq = a.match(/^(?:-r|--require)=(.*)$/);
        if (reqEq) {
            if (!ALLOWED_REQUIRES.includes(reqEq[1])) refuse('require', `${JSON.stringify(a)} — only ${ALLOWED_REQUIRES.join(' / ')} may be required`);
            continue;
        }
        if (/^(?:--import|--loader|--experimental-loader)(?:=|$)/.test(a))
            refuse('require', `${JSON.stringify(a)} — no module may be loaded beside the rails entry`);
        checkPathLike(a, cwd, 'argument');
    }

    // [limit: nodeOptions]
    const nodeOptions = o.nodeOptions || [];
    if (!Array.isArray(nodeOptions)) refuse('nodeOptions', 'nodeOptions must be an array');
    for (const n of nodeOptions) {
        if (typeof n !== 'string' || !(ALLOWED_NODE_OPTIONS.includes(n) || ALLOWED_NODE_OPTION_RES.some((re) => re.test(n)))) {
            refuse('nodeOptions', `${JSON.stringify(n)} is not one of ${ALLOWED_NODE_OPTIONS.join(', ')}, --max-old-space-size=<n>, --stack-size=<n>`);
        }
    }

    const sentinels = readSentinels();
    const sentinelKeys = Object.keys(sentinels);

    // [limit: envOverrides]
    const overrides = o.envOverrides;
    if (overrides !== undefined) {
        if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) refuse('envOverrides', 'envOverrides must be a plain object');
        for (const [k, v] of Object.entries(overrides)) {
            if (!sentinelKeys.includes(k)) refuse('envOverrides', `${k} is not a test/.env.test app key`);
            if (typeof v !== 'string') refuse('envOverrides', `value for ${k} must be a string`);
        }
    }

    // [limit: homeOverride]
    if (o.homeOverride !== undefined) {
        const h = o.homeOverride;
        if (typeof h !== 'string' || !path.isAbsolute(h)) refuse('homeOverride', `${JSON.stringify(h)} is not an absolute path`);
        const canH = canonPath(h, REPO_ROOT);
        if (!isInside(canH, CANON_TMP)) refuse('homeOverride', `${JSON.stringify(h)} is not under os.tmpdir() (${os.tmpdir()})`);
    }

    // [limit: inheritedEnv]
    const inherited = o.inheritedEnv;
    if (inherited !== undefined) {
        if (!inherited || typeof inherited !== 'object' || Array.isArray(inherited)) refuse('inheritedEnv', 'inheritedEnv must be a plain object');
        for (const [k, v] of Object.entries(inherited)) {
            const up = k.toUpperCase();
            const bad =
                keyIs(k, 'NODE_OPTIONS') ||
                keyIs(k, 'PATH') ||
                (IS_WIN ? up : k).startsWith('VITEST') ||
                (IS_WIN ? up : k).startsWith('CSB_RAIL_') ||
                (IS_WIN ? up : k).startsWith('NODE_') ||
                OS_ESSENTIAL_KEYS.some((e) => keyIs(k, e));
            if (bad) refuse('inheritedEnv', `${k} may not be planted (it controls the rails, the preload or the OS environment)`);
            if (typeof v !== 'string') refuse('inheritedEnv', `value for ${k} must be a string literal`);
        }
    }

    // [limit: railsEntry] / [limit: timeoutMs]
    if (o.railsEntry !== undefined && o.railsEntry !== 'preload' && o.railsEntry !== 'setup-fork') {
        refuse('railsEntry', `${JSON.stringify(o.railsEntry)} is not 'preload' or 'setup-fork'`);
    }
    if (o.timeoutMs !== undefined && (!Number.isInteger(o.timeoutMs) || o.timeoutMs <= 0)) refuse('timeoutMs', 'timeoutMs must be a positive integer');

    // [limit: ledgerRunId]
    if (o.ledgerRunId !== undefined && (typeof o.ledgerRunId !== 'string' || !LEDGER_RUN_ID_RE.test(o.ledgerRunId))) {
        refuse('ledgerRunId', `${JSON.stringify(o.ledgerRunId)} does not match ${LEDGER_RUN_ID_RE}`);
    }
}

function buildPlan(cmd: string, args: string[], opts: SpawnRailedOptions): Plan {
    checkSpawnLimits(cmd, args, opts);
    const o = opts || {};
    const cwd = o.cwd === undefined ? REPO_ROOT : o.cwd;
    const nodeOptions = o.nodeOptions || [];
    const sentinels = readSentinels();
    const overrides = o.envOverrides;
    const inherited = o.inheritedEnv;

    // ---- build the child env from scratch (the parent env is never spread in) ----
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(sentinels)) env[k] = v;
    if (inherited) for (const [k, v] of Object.entries(inherited)) env[k] = v;
    const parentKeys = Object.keys(process.env);
    for (const e of OS_ESSENTIAL_KEYS) {
        const pk = parentKeys.find((k) => keyIs(k, e));
        const v = pk === undefined ? undefined : process.env[pk];
        if (typeof v === 'string') env[e] = v;
    }
    const parentPathKey = parentKeys.find((k) => k.toUpperCase() === 'PATH');
    const parentPath = parentPathKey ? process.env[parentPathKey] || '' : '';
    env.PATH = path.dirname(process.execPath) + path.delimiter + parentPath;
    if (o.homeOverride !== undefined) {
        env.HOME = o.homeOverride;
        env.USERPROFILE = o.homeOverride;
    }
    const runId = o.ledgerRunId !== undefined ? o.ledgerRunId : process.env.CSB_RAIL_RUN_ID;
    if (typeof runId === 'string' && runId !== '') env.CSB_RAIL_RUN_ID = runId;
    if (o.withVitestEnv !== false) env.VITEST = 'true';

    const entry = RAILS_ENTRIES[o.railsEntry || 'preload'];
    if (!entry) refuse('railsEntry', `${JSON.stringify(o.railsEntry)} is not 'preload' or 'setup-fork'`);
    const parts = [`--require ${JSON.stringify(entry)}`];
    let overridesDir: string | null = null;
    if (overrides !== undefined) {
        overridesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-child-overrides-'));
        const mod = path.join(overridesDir, 'overrides.cjs');
        fs.writeFileSync(mod, `'use strict';\nrequire(${JSON.stringify(CORE_PATH)}).applyChildOverrides(${JSON.stringify(overrides)});\n`, 'utf8');
        parts.push(`--require ${JSON.stringify(mod)}`);
    }
    parts.push(...nodeOptions);
    // Applied last: nothing above can remove or reorder the rails preload.
    env.NODE_OPTIONS = parts.join(' ');

    const isNpx = cmd === 'npx';
    const file = isNpx ? (IS_WIN ? 'npx.cmd' : 'npx') : process.execPath;
    const finalArgs = isNpx ? ['--no', ...args] : args.slice();
    const timeoutMs = o.timeoutMs === undefined ? 60_000 : o.timeoutMs;
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) refuse('timeoutMs', 'timeoutMs must be a positive integer');
    return { file, args: finalArgs, shell: isNpx && IS_WIN, cwd, env, timeoutMs, overridesDir };
}

function quoteForCmd(arg: string): string {
    if (/^[A-Za-z0-9_\-+=.,:/\\@]+$/.test(arg)) return arg;
    return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

function cleanup(dir: string | null): void {
    if (!dir) return;
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch {
        /* temp folder; best effort */
    }
}

/** Run a railed child to completion. Throws (before spawning) when any limit is violated. */
export function spawnRailedChild(cmd: string, args: string[], opts: SpawnRailedOptions = {}): CliResult {
    const p = buildPlan(cmd, args, opts);
    try {
        const r = p.shell
            ? spawnSync([p.file, ...p.args].map(quoteForCmd).join(' '), {
                  cwd: p.cwd,
                  env: p.env,
                  shell: true,
                  encoding: 'utf8',
                  timeout: p.timeoutMs,
                  input: opts.input,
                  windowsHide: true,
              })
            : spawnSync(p.file, p.args, { cwd: p.cwd, env: p.env, encoding: 'utf8', timeout: p.timeoutMs, input: opts.input, windowsHide: true });
        const err = r.error ? `\n[spawnRailedChild] spawn error: ${r.error.message}` : '';
        return { status: r.status, stdout: r.stdout ?? '', stderr: (r.stderr ?? '') + err };
    } finally {
        cleanup(p.overridesDir);
    }
}

/** Start a railed child and return it (same limits). The caller owns its lifetime. */
export function spawnRailedChildAsync(cmd: string, args: string[], opts: SpawnRailedOptions = {}): ChildProcess {
    const p = buildPlan(cmd, args, opts);
    let child: ChildProcess;
    try {
        child = p.shell
            ? spawn([p.file, ...p.args].map(quoteForCmd).join(' '), {
                  cwd: p.cwd,
                  env: p.env,
                  shell: true,
                  stdio: 'pipe',
                  windowsHide: true,
                  timeout: p.timeoutMs,
              })
            : spawn(p.file, p.args, { cwd: p.cwd, env: p.env, stdio: 'pipe', windowsHide: true, timeout: p.timeoutMs });
    } catch (e) {
        cleanup(p.overridesDir);
        throw e;
    }
    child.once('close', () => cleanup(p.overridesDir));
    child.once('error', () => cleanup(p.overridesDir));
    if (opts.input !== undefined && child.stdin) child.stdin.end(opts.input);
    return child;
}

/** pid -> its direct children, from one `ps` snapshot (Linux and macOS); null when ps cannot be read. */
function posixChildrenTable(): Map<number, number[]> | null {
    const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', maxBuffer: 16 << 20 });
    if (r.error || r.status !== 0) return null;
    const table = new Map<number, number[]>();
    for (const line of r.stdout.split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
        if (!m) continue;
        const child = Number(m[1]);
        const parent = Number(m[2]);
        const kids = table.get(parent);
        if (kids) kids.push(child);
        else table.set(parent, [child]);
    }
    return table;
}

function signalQuietly(pid: number, sig: NodeJS.Signals): void {
    if (pid === process.pid || pid <= 1) return;
    try {
        process.kill(pid, sig);
    } catch {
        /* already gone */
    }
}

/**
 * The only sanctioned force-kill of a child: the child and every process under it, on every platform.
 *
 * win32: taskkill /F /T. Linux and macOS (CI run 48146835710): SIGKILL reaches only the process it
 * names, so a grandchild (the main bot that scripts/deliberate-buy.ts starts with its stdio inherited)
 * was orphaned and kept running: it held the sentinel wallet's machine-wide lock and the temp
 * database, and it kept the child's inherited stdout and stderr pipes open, so the child's 'close'
 * never fired and every `await ended` after a kill hung (with the sentinel wallet mutex held, which
 * timed out every other test waiting for it). As taskkill /T does, the tree is found from the process
 * table by parent pid (`ps -A -o pid=,ppid=`). Each member is stopped (SIGSTOP) as it is found, so it
 * cannot start another process while the tree is collected; the table is read again until no new
 * member appears (at most 5 reads); then every member is killed. A process table that cannot be read
 * kills the named child and throws, so a partial kill is never silent.
 */
export function killProcessTree(pid: number): void {
    if (!Number.isInteger(pid) || pid <= 0) throw new Error(`killProcessTree: invalid pid ${pid}`);
    if (IS_WIN) {
        spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
        return;
    }
    const members = new Set<number>([pid]);
    signalQuietly(pid, 'SIGSTOP');
    for (let read = 0; read < 5; read++) {
        const table = posixChildrenTable();
        if (table === null) {
            for (const p of members) signalQuietly(p, 'SIGKILL');
            throw new Error(
                `killProcessTree: the process table could not be read (ps -A -o pid=,ppid=), so only ${[...members].join(', ')} was killed and a grandchild of ${pid} may still run`,
            );
        }
        const before = members.size;
        const queue = [...members];
        while (queue.length > 0) {
            for (const c of table.get(queue.shift() as number) ?? []) {
                if (members.has(c)) continue;
                members.add(c);
                signalQuietly(c, 'SIGSTOP');
                queue.push(c);
            }
        }
        if (members.size === before) break;
    }
    for (const p of members) signalQuietly(p, 'SIGKILL');
}

// Real timers, captured when this module loads: a realpath scenario fakes Date, setTimeout and
// performance (test/realpath/harness/world.ts), and the process-tree wait below runs in real time.
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));

/** What ProcessTreeWatch.waitForExit reports. `exited` is true only when every watched process fully exited. */
export interface ProcessTreeExit {
    exited: boolean;
    /** The processes of the tree when the watch started. */
    watched: number[];
    /** The watched processes not known to have fully exited when the wait ended (empty when exited). */
    remaining: number[];
    /** Why the wait did not end with every process fully exited, in words (empty when exited). */
    detail: string;
}

export interface ProcessTreeWatch {
    /** The processes of the tree when the watch started (empty for a watch that could not be set up). */
    readonly watched: number[];
    /** Wait in real time, at most `ms`, until every watched process has fully exited. Never throws. */
    waitForExit(ms: number): Promise<ProcessTreeExit>;
}

function failedWatch(detail: string): ProcessTreeWatch {
    return { watched: [], waitForExit: async () => ({ exited: false, watched: [], remaining: [], detail }) };
}

/**
 * Watch the process `pid` and every process under it, so that after killProcessTree(pid) a caller can
 * wait until each one has FULLY exited, not only closed its handles. Call it while the tree runs, just
 * before killProcessTree.
 *
 * Why (plan 25-08, the W1 gate): on win32 a force-killed process closes its handles (pipes and files)
 * before Windows unmaps its memory-mapped views and marks the process exited. A database file the killed
 * process still has mapped (SQLite's WAL index, `<db>-shm`) can then be opened by another process but not
 * truncated, so a reopen right after the kill can fail at its first read with SQLITE_IOERR_TRUNCATE
 * (src/utils/db.ts:40, the user_version pragma) although an exclusive-mode open of the database file
 * already succeeds.
 *
 * win32: one PowerShell process (the powershell.exe and the Win32_Process read the wrapper's network watch
 * uses, scripts/verify-prod-untouched.ts) reads the tree from Win32_Process (by parent pid, following a
 * child only when it was created after its parent, so a reused parent pid is not followed), opens a
 * handle to each member and keeps it. A held handle keeps the process object, so its pid cannot be reused
 * and the wait is on that very process; a member whose start time differs from the table's (its pid was
 * reused between the read and the open) is dropped, and a member already gone is not waited for.
 * waitForExit then waits on each handle (Process.WaitForExit: the process object is signaled only once
 * Windows has finished tearing the process down, its mapped views included) and reports each exit.
 * Linux and macOS: the tree is read from the process table as killProcessTree reads it, and a member has
 * fully exited when it is gone (kill(pid, 0) fails with ESRCH) or is a zombie (only its reaping is left).
 *
 * Never a silent pass: a watch that cannot be set up within `setupMs` (no READY line from the PowerShell
 * process, or an unreadable process table) still returns, and its waitForExit reports exited false with
 * the reason; a wait that reaches its limit reports exited false and names the processes still running.
 */
export async function watchProcessTree(pid: number, setupMs: number): Promise<ProcessTreeWatch> {
    if (!Number.isInteger(pid) || pid <= 0) throw new Error(`watchProcessTree: invalid pid ${pid}`);
    return IS_WIN ? watchWin32Tree(pid, setupMs) : watchPosixTree(pid);
}

/** The PowerShell program of the win32 watch (see watchProcessTree). Lines: READY <pids>, EXITED <pid>, DONE, ERROR <message>. */
function win32TreeWatchScript(rootPid: number): string {
    return [
        "$ErrorActionPreference = 'Stop'",
        `$root = ${rootPid}`,
        // A cap so the watch can never outlive a lost parent by more than ten minutes: it bounds the
        // wait for the GO line as well as each WaitForExit (25-REVIEW IN-51).
        '$capMs = 600000',
        'function Say([string]$line) { [Console]::Out.WriteLine($line); [Console]::Out.Flush() }',
        'function Inner($e) { while ($e.InnerException) { $e = $e.InnerException }; return $e }',
        'try {',
        '  $all = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate)',
        '  $tree = New-Object System.Collections.Generic.List[object]',
        '  $seen = @{}',
        '  foreach ($p in $all) { if ([int]$p.ProcessId -eq $root) { $tree.Add($p); $seen[$root] = $true } }',
        '  for ($i = 0; $i -lt $tree.Count; $i++) {',
        '    $parent = $tree[$i]',
        '    foreach ($p in $all) {',
        '      $id = [int]$p.ProcessId',
        '      if ($seen.ContainsKey($id) -or [int]$p.ParentProcessId -ne [int]$parent.ProcessId) { continue }',
        '      if ($p.CreationDate -and $parent.CreationDate -and $p.CreationDate -lt $parent.CreationDate) { continue }',
        '      $seen[$id] = $true',
        '      $tree.Add($p)',
        '    }',
        '  }',
        '  $held = New-Object System.Collections.Generic.List[object]',
        '  foreach ($m in $tree) {',
        '    try { $proc = [System.Diagnostics.Process]::GetProcessById([int]$m.ProcessId) }',
        '    catch { if ((Inner $_.Exception) -is [System.ArgumentException]) { continue }; throw }',
        // Opens and keeps the handle. A member that has already exited keeps no handle here; WaitForExit
        // opens one later (and finds the process gone, or waits for it).
        '    try { $null = $proc.Handle } catch { if (-not ((Inner $_.Exception) -is [System.InvalidOperationException])) { throw } }',
        '    $reused = $false',
        '    try { if ($m.CreationDate -and [Math]::Abs($proc.StartTime.ToFileTimeUtc() - $m.CreationDate.ToFileTimeUtc()) -gt 10000) { $reused = $true } } catch { }',
        '    if ($reused) { $proc.Dispose(); continue }',
        '    $held.Add($proc)',
        '  }',
        "  Say ('READY ' + (($held | ForEach-Object { $_.Id }) -join ','))",
        // Stream.ReadAsync on the raw stdin stream runs the blocking read on a pool thread, so Wait
        // can time out ([Console]::In.ReadLine has no limit, and its ReadLineAsync blocks on .NET
        // Framework). Any read result (the GO line, or end of input) proceeds as before.
        '  $stdin = [Console]::OpenStandardInput()',
        '  $goBuf = New-Object byte[] 64',
        '  $goRead = $stdin.ReadAsync($goBuf, 0, $goBuf.Length)',
        "  if (-not $goRead.Wait($capMs)) { Say 'ERROR no GO line within the cap; the watch gives up'; exit 1 }",
        '  foreach ($proc in $held) {',
        "    if ($proc.WaitForExit($capMs)) { Say ('EXITED ' + $proc.Id) }",
        '  }',
        "  Say 'DONE'",
        '} catch {',
        "  Say ('ERROR ' + ((Inner $_.Exception).Message -replace '[\\r\\n]+', ' '))",
        '  exit 1',
        '}',
    ].join('\n');
}

async function watchWin32Tree(pid: number, setupMs: number): Promise<ProcessTreeWatch> {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const encoded = Buffer.from(win32TreeWatchScript(pid), 'utf16le').toString('base64');
    let ps: ChildProcess;
    try {
        ps = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
        });
    } catch (e) {
        return failedWatch(`the PowerShell process-tree watch could not be started: ${e instanceof Error ? e.message : String(e)}`);
    }
    const lines: string[] = [];
    let partial = '';
    let stderr = '';
    let ended = false;
    let endNote = '';
    ps.stdout?.on('data', (c: Buffer) => {
        partial += c.toString('utf8');
        for (let i = partial.indexOf('\n'); i !== -1; i = partial.indexOf('\n')) {
            lines.push(partial.slice(0, i).trim());
            partial = partial.slice(i + 1);
        }
    });
    ps.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    ps.stdin?.on('error', () => undefined);
    ps.once('error', (e) => {
        ended = true;
        endNote = `could not run: ${e.message}`;
    });
    ps.once('close', (code) => {
        ended = true;
        endNote = endNote || `exited with ${String(code)}`;
    });
    const errorLine = (): string | undefined => lines.find((l) => l.startsWith('ERROR '));
    const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
        const end = REAL_DATE_NOW() + ms;
        while (!pred() && REAL_DATE_NOW() < end) await realSleep(50);
        return pred();
    };
    const stop = (): void => {
        if (ended) return;
        try {
            ps.kill();
        } catch {
            /* already gone */
        }
    };
    const why = (): string => {
        const err = errorLine();
        if (err !== undefined) return `the PowerShell process-tree watch failed: ${err.slice('ERROR '.length)}`;
        const tail = stderr.trim().slice(-500);
        if (ended) return `the PowerShell process-tree watch ended (${endNote}) early${tail ? `: ${tail}` : ''}`;
        return '';
    };

    const readyLine = (): string | undefined => lines.find((l) => l.startsWith('READY'));
    await until(() => readyLine() !== undefined || errorLine() !== undefined || ended, setupMs);
    const ready = readyLine();
    if (ready === undefined) {
        const reason = why() || `the PowerShell process-tree watch gave no READY line within ${setupMs} ms`;
        stop();
        return failedWatch(reason);
    }
    const watched = ready
        .slice('READY'.length)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    if (watched.length === 0) {
        // 25-REVIEW IN-51: the root was not in the process table, so its descendants were never looked
        // for; an empty watch would report exited: true for a tree nobody watched.
        stop();
        return failedWatch(`the root process ${pid} was not in the process table, so its process tree is unknown`);
    }
    return {
        watched,
        waitForExit: async (ms) => {
            try {
                ps.stdin?.write('GO\n');
            } catch {
                /* a watch that ended is reported below */
            }
            await until(() => lines.includes('DONE') || errorLine() !== undefined || ended, ms);
            const exitedPids = new Set(lines.filter((l) => l.startsWith('EXITED ')).map((l) => Number(l.slice('EXITED '.length))));
            const remaining = watched.filter((p) => !exitedPids.has(p));
            const done = lines.includes('DONE');
            stop();
            if (done && remaining.length === 0) return { exited: true, watched, remaining: [], detail: '' };
            const reason =
                why() || (done ? 'the PowerShell process-tree watch reported DONE without an exit for every process' : `not fully exited within ${ms} ms`);
            return { exited: false, watched, remaining, detail: `${reason}; not known to have fully exited: ${remaining.join(', ') || '(none named)'}` };
        },
    };
}

/** Linux and macOS: true while `pid` exists and is not a zombie (see watchProcessTree). */
function posixRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
    } catch (e) {
        return (e as NodeJS.ErrnoException).code !== 'ESRCH';
    }
    const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
    if (r.error) return true;
    const stat = r.stdout.trim();
    if (r.status !== 0) return stat !== '';
    return !stat.startsWith('Z');
}

function watchPosixTree(pid: number): ProcessTreeWatch {
    const table = posixChildrenTable();
    if (table === null) return failedWatch('the process table could not be read (ps -A -o pid=,ppid=), so the process tree is unknown');
    const watched = [pid];
    for (let i = 0; i < watched.length; i++) {
        for (const c of table.get(watched[i]) ?? []) if (!watched.includes(c)) watched.push(c);
    }
    return {
        watched,
        waitForExit: async (ms) => {
            const end = REAL_DATE_NOW() + ms;
            let remaining = watched.filter(posixRunning);
            while (remaining.length > 0 && REAL_DATE_NOW() < end) {
                await realSleep(100);
                remaining = remaining.filter(posixRunning);
            }
            if (remaining.length === 0) return { exited: true, watched, remaining: [], detail: '' };
            return { exited: false, watched, remaining, detail: `not fully exited within ${ms} ms: ${remaining.join(', ')}` };
        },
    };
}
