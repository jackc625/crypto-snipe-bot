// test/realpath/triage/fixtures/deliberateLauncher.ts
// Phase 24 plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; D-24): the launcher-driven deliberate buy for
// test/realpath/triage/AUD-SCRIPTS-004.test.ts and test/realpath/triage/AUD-BUY-001.test.ts. Not a test
// file; lives beside its tests (a triage fixture, not the harness). Nothing here mocks anything.
//
// launcherWorld() builds one simulated eth chain (createScenario, eth V2, on a temp-file database)
// served on real loopback ports: the reads a deliberate buy and the anti-rug boot make (the factory's
// getPair, the anti-rug allowlist lockers' and the HoneypotChecker's code), a public transaction mined at
// once (autoMine, three confirmations), the real clock (the scenario's fake clock is set to the real time).
// withLauncher(w, opts, fn) runs the real scripts/deliberate-buy.ts eth <token> <amount> as a railed child
// (sentinel env and key, rails preload, loopback-only network; VITEST unset, since src/main.ts refuses a
// start under VITEST) inside the sentinel wallet's test mutex, hands `fn` a session (the child's output,
// its liveness, its stdin, a bounded real-time wait that keeps the chain moving: a block every 2 s
// stamped with the real time), and kills the child when `fn` returns. Every wait is bounded and never
// throws: the caller reads what happened within it.
//
// Plan 24-27 (AUD-EXIT-044, D-258): these worlds ran on base, whose passthrough MEV strategy needs no
// relay; the boot now refuses base and arb, so they run on eth. Its Flashbots relay URL is hardcoded
// (src/chainRegistry.ts) and the rails refuse it in a railed child, so the bot process the launcher starts
// forwards its non-loopback requests to this process, as test/realpath/fixtures/buyKillChild.ts does in
// its own process: the child's entry is fixtures/deliberateLauncherEntry.ts, which appends one require of
// a temp module (fixtures/launcherForwardSeam.cjs, installed with this process's forwarding URL) after the
// rails entry on NODE_OPTIONS and then runs the real launcher; the forwarding server is
// test/realpath/fixtures/buyKillParent.ts serveThirdParty (the scenario node's relay endpoint and the
// scenario's axios routes). Each block the session mines also holds every bundle the relay accepted for
// that block (each sender's next nonces, in arrival order), as a Flashbots builder would. A block that
// cannot be mined that way is a world fault: it is recorded, and withLauncher throws after the child
// ended (never read as a claim value). The block cadence (2 s, faster than eth's 12 s) only shortens the
// waits.
//
// Plan 24-31 Task 2 (D-636, AUD-SCRIPTS-020): the bot's boot refuses while another process has its
// database open (src/main.ts runMain, refuseIfDatabaseOpenElsewhere), and this process's scenario graph
// keeps the temp database open. withLauncher therefore closes the graph's connection before it starts
// the child and loads the graph again on the same file once the child has ended (restartGraph: the
// file, the node and the scenario stay), so the test reads what the child wrote through sc.graph as
// before. Nothing in this process touches the database while the child runs. The launcher starts the
// bot as its own child, which can still be releasing the database when the launcher has ended (a
// force-kill), so the graph reopens only once the real exclusive-mode probe (openDatabaseExclusively)
// opens the file, bounded in real time; a database still held then is a world fault.
//
// Plan 25-08 (the W1 gate): under the full suite the reopen after a force-kill failed at its first read
// (src/utils/db.ts:40, the user_version pragma) with SQLITE_IOERR_TRUNCATE although the exclusive-mode
// probe had already opened the file (AUD-SCRIPTS-004, cases no-typed-confirmation and
// guard-changed-during-confirmation). Inferred, not
// proven: taskkill /F /T makes the killed bot close its handles (so the probe of the main file passes)
// before Windows unmaps its view of the WAL index (<db>-shm), and SQLite cannot truncate a file another
// process still maps. So when withLauncher force-kills the launcher, it first watches the launcher's
// process tree (watchProcessTree) and, after the kill, waits until every process of it has fully exited
// (bounded in real time); only then does it run the probe and reopen. A tree not fully exited in time is a
// world fault naming the processes, never a pass. A launcher that ends on its own needs no such wait: it
// exits only on its bot child's exit event, which on Windows fires once that process has fully exited.

import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { vi } from 'vitest';
import { REVERT_EMPTY, encodeResult, harnessState } from '../../harness/chain.ts';
import { serveLoopback, type Loopback } from '../../harness/loopback.ts';
import { serveThirdParty, type ThirdParty } from '../../fixtures/buyKillParent.ts';
import { withSentinelWalletMutex } from '../../harness/sentinelWalletMutex.ts';
import { createScenario, createTempDbFile, restartGraph, type Scenario } from '../../harness/world.ts';
import { killProcessTree, spawnRailedChildAsync, watchProcessTree, type ProcessTreeExit } from '../../../rails/spawnRailedChild.ts';
import { openDatabaseExclusively } from '../../../../src/infra/processLock.ts';
import { readNow } from '../../../../src/infra/guardReads.ts';

const ENTRY = 'test/realpath/triage/fixtures/deliberateLauncherEntry.ts';
const FORWARD_SEAM = path.resolve(import.meta.dirname, 'launcherForwardSeam.cjs');
/** The chain every launcher world runs on (AUD-EXIT-044: the boot refuses base and arb). */
const LAUNCHER_CHAIN = 'eth';
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const DEAD = '0x000000000000000000000000000000000000dead';
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** An inert dashboard key (the bot's preflight refuses one under 16 characters). */
const LAUNCHER_DASHBOARD_KEY = 'aud-scripts-004-test-dashboard-key';
export const LANDED_MARKER = '--- RESULT: BUY LANDED ---';

// Real timers, captured when this module loads (before a scenario installs the fake clock).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
/** How long the bot process may take to release the database after the launcher ended (real time). */
const DB_RELEASE_MS = 60_000;
/** How long the process-tree watch may take to start before a force-kill (real time). */
const TREE_WATCH_SETUP_MS = 60_000;
/** How long the force-killed launcher's process tree may take to fully exit (real time). */
const TREE_EXIT_MS = 60_000;

/** Wait until no other process has `file` open (the exclusive-mode probe opens it); false on timeout. */
async function waitDbReleased(file: string, ms: number): Promise<{ released: boolean; last: string }> {
    const end = REAL_DATE_NOW() + ms;
    let last = '';
    for (;;) {
        try {
            openDatabaseExclusively(file).close();
            return { released: true, last };
        } catch (e) {
            last = e instanceof Error ? e.message : String(e);
        }
        if (REAL_DATE_NOW() >= end) return { released: false, last };
        await realSleep(100);
    }
}

export type ChildLine = Record<string, unknown> & { op?: string; msg?: string };

/** The child's pino lines (JSON on stdout), in order. Console text lines are skipped. */
export function childLines(stdout: string): ChildLine[] {
    const out: ChildLine[] = [];
    for (const line of stdout.split(/\r?\n/)) {
        if (!line.startsWith('{')) continue;
        try {
            out.push(JSON.parse(line) as ChildLine);
        } catch {
            /* a console line that happens to start with a brace */
        }
    }
    return out;
}

export interface LauncherWorld {
    sc: Scenario<'v2'>;
    file: string;
    lb: Loopback;
    third: ThirdParty;
    /** The temp module the bot process requires (installs fixtures/launcherForwardSeam.cjs with third.url). */
    forwardPreload: string;
    /** World faults: a block the session could not mine (withLauncher throws on any). */
    worldErrors: string[];
}

/** The exact phrase the bot's confirmation asks for. */
export function buyPhrase(w: LauncherWorld, amount: string): string {
    return `BUY ${amount} ${LAUNCHER_CHAIN} ${w.sc.token}`;
}

/** The temp module the bot process loads after the rails: the forwarding seam, pointed at `url`. */
function writeForwardPreload(url: string): string {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'csb-launcher-forward-'));
    harnessState().disposers.push(async () => {
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = path.join(dir, 'forward.cjs');
    fs.writeFileSync(file, `'use strict';\nrequire(${JSON.stringify(FORWARD_SEAM)}).install(${JSON.stringify(url)});\n`, 'utf8');
    return file;
}

export async function launcherWorld(): Promise<LauncherWorld> {
    const file = createTempDbFile();
    const sc = await createScenario({ chain: LAUNCHER_CHAIN, dexType: 'v2', db: { file } });
    const { node, ctx } = sc;
    node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    node.setRead(sc.token, 'allowance(address,address)', REVERT_EMPTY);
    for (const e of [...ctx.chain.antiRug.allowlistV2, ...ctx.chain.antiRug.allowlistV3]) {
        if (e.address.toLowerCase() !== DEAD) node.setCode(e.address, CONTRACT_CODE);
    }
    node.setCode(sc.checker, CONTRACT_CODE);
    vi.setSystemTime(REAL_DATE_NOW());
    const lb = await serveLoopback(node);
    const third = await serveThirdParty(sc);
    node.autoMine({ confirmations: 3 });
    return { sc, file, lb, third, forwardPreload: writeForwardPreload(third.url), worldErrors: [] };
}

/** The bundles the relay accepted for the next block, each sender's next nonces in arrival order. */
function bundlesForNextBlock(sc: Scenario): string[] {
    const { node } = sc;
    const next = node.head + 1;
    const expected = new Map<string, number>();
    const picked: string[] = [];
    for (let progress = true; progress;) {
        progress = false;
        for (const s of node.submitted) {
            if (s.route !== 'bundle' || s.status !== 'accepted' || !s.targetBlocks.includes(next) || picked.includes(s.hash)) continue;
            const from = (s.tx.from ?? '').toLowerCase();
            const want = expected.get(from) ?? node.minedCount(from);
            if (s.tx.nonce !== want) continue;
            picked.push(s.hash);
            expected.set(from, want + 1);
            progress = true;
        }
    }
    return picked;
}

export interface LedgerEntry {
    kind: string;
    target?: unknown;
}

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-aud-scripts-004-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => {
        fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true });
    });
    return id;
}

function takeCaseLedger(runId: string): LedgerEntry[] {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    if (!fs.existsSync(dir)) return entries;
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    return entries;
}

export interface LauncherSession {
    out(): string;
    lines(): ChildLine[];
    ops(): string[];
    alive(): boolean;
    exitStatus(): number | null;
    /** Write one line to the child's stdin (the bot's terminal). */
    writeLine(line: string): void;
    /** End the child's stdin (end of input). */
    endInput(): void;
    /** Wait on real time for `pred` (the chain keeps moving); never throws; returns pred() at the end. */
    waitFor(pred: () => boolean, ms: number): Promise<boolean>;
    /** The port the bot's dashboard bound (from its start log), once it is up. */
    dashboardPort(): number | null;
}

export interface LauncherRunResult {
    ledger: LedgerEntry[];
    out: string;
}

/** Run scripts/deliberate-buy.ts eth <token> <amount> as a railed child (see the file header). */
export async function withLauncher(
    w: LauncherWorld,
    opts: { label: string; amount: string; envOverrides?: Record<string, string>; input?: string; maxMs?: number },
    fn: (s: LauncherSession) => Promise<void>,
): Promise<LauncherRunResult> {
    const { sc, file, lb, forwardPreload } = w;
    const { node } = sc;
    const ledgerRunId = newCaseId(opts.label);
    let out = '';
    /** Set when withLauncher force-killed the launcher: whether its process tree then fully exited. */
    let treeExit: ProcessTreeExit | null = null;
    // D-636: the boot refuses while this process holds the database open (see the file header).
    sc.graph.dbModule.closeDb();
    await withSentinelWalletMutex(async () => {
        // The bot's preflight refuses a chain whose tip is over 300 s old, and the scenario's own blocks carry
        // its fixed clock. One block at the real time is there before the bot can ask: since plan 26-10 the
        // bot boots in under the 2 s after which the session mines its first block.
        vi.setSystemTime(REAL_DATE_NOW());
        node.mine({ include: [] });
        const child = spawnRailedChildAsync(process.execPath, [ENTRY, forwardPreload, LAUNCHER_CHAIN, sc.token, opts.amount], {
            envOverrides: {
                DB_PATH: file,
                ENABLED_CHAINS: LAUNCHER_CHAIN,
                ETH_RPC_URL: lb.httpUrl,
                ETH_WS_URL: lb.wsUrl,
                ETH_HONEYPOT_CHECKER_ADDRESS: sc.checker,
                DASHBOARD_PORT: '0',
                DASHBOARD_API_KEY: LAUNCHER_DASHBOARD_KEY,
                ...(opts.envOverrides ?? {}),
            },
            withVitestEnv: false,
            timeoutMs: opts.maxMs ?? 400_000,
            ledgerRunId,
            input: opts.input,
        });
        let running = true;
        let exitStatus: number | null = null;
        child.stdout?.on('data', (c: Buffer) => (out += c.toString('utf8')));
        child.stderr?.on('data', (c: Buffer) => (out += c.toString('utf8')));
        child.stdin?.on('error', () => undefined);
        const ended = new Promise<void>((resolve) => {
            child.once('error', () => {
                running = false;
                resolve();
            });
            child.once('close', (status) => {
                exitStatus = status;
                running = false;
                resolve();
            });
        });
        harnessState().disposers.push(async () => {
            if (running && child.pid !== undefined) killProcessTree(child.pid);
            await ended;
        });
        let lastBlockAt = REAL_DATE_NOW();
        const tick = (): void => {
            vi.setSystemTime(REAL_DATE_NOW());
            if (REAL_DATE_NOW() - lastBlockAt >= 2_000) {
                const bundles = bundlesForNextBlock(sc);
                try {
                    node.mine({ include: bundles });
                } catch (e) {
                    w.worldErrors.push(`block ${node.head + 1} with bundles ${bundles.join(', ')}: ${e instanceof Error ? e.message : String(e)}`);
                    node.mine({ include: [] });
                }
                lastBlockAt = REAL_DATE_NOW();
            }
        };
        const session: LauncherSession = {
            out: () => out,
            lines: () => childLines(out),
            ops: () =>
                childLines(out)
                    .map((l) => l.op)
                    .filter((o): o is string => typeof o === 'string'),
            alive: () => running,
            exitStatus: () => exitStatus,
            writeLine: (line) => {
                if (running && child.stdin && !child.stdin.destroyed && opts.input === undefined) child.stdin.write(`${line}\n`);
            },
            endInput: () => {
                if (child.stdin && !child.stdin.destroyed && opts.input === undefined) child.stdin.end();
            },
            waitFor: async (pred, ms) => {
                const end = REAL_DATE_NOW() + ms;
                while (!pred() && REAL_DATE_NOW() < end) {
                    tick();
                    await realSleep(200);
                }
                tick();
                return pred();
            },
            dashboardPort: () => {
                const l = childLines(out).find((x) => x.msg === 'Dashboard API server started' && typeof x.port === 'number');
                return l ? (l.port as number) : null;
            },
        };
        try {
            await fn(session);
        } finally {
            if (readNow(() => running) && child.pid !== undefined) {
                // Plan 25-08: watch the tree before the force-kill, then wait until it has fully exited
                // (see the file header).
                const watch = await watchProcessTree(child.pid, TREE_WATCH_SETUP_MS);
                if (readNow(() => running)) killProcessTree(child.pid);
                await ended;
                treeExit = await watch.waitForExit(TREE_EXIT_MS);
            }
            await ended;
            await lb.whenSocketsClosed();
        }
    });
    // The child has ended: once every process of its tree has fully exited (after a force-kill) and the
    // bot process has released the file, the graph opens it again for the test's reads (D-636).
    const exit = treeExit as ProcessTreeExit | null;
    if (exit !== null && !exit.exited) {
        w.worldErrors.push(
            `waited for the force-killed launcher's process tree (${exit.watched.join(', ') || 'not read'}) to fully exit before reopening the database, ` +
                `and it had not within ${TREE_EXIT_MS} ms: ${exit.detail}`,
        );
    } else {
        const release = await waitDbReleased(file, DB_RELEASE_MS);
        if (!release.released) w.worldErrors.push(`the bot process still held the database ${DB_RELEASE_MS} ms after the launcher ended (${release.last})`);
        else await restartGraph(sc);
    }
    if (w.worldErrors.length > 0) {
        // 25-REVIEW PRE-E1: collect (and so remove) the child's rail-ledger folder on a world fault too, so
        // it is not left under the OS temp folder; a failure to read it is reported with the fault.
        let ledgerNote = '';
        try {
            ledgerNote = `; child rail ledger: ${takeCaseLedger(ledgerRunId).length} entries collected`;
        } catch (err) {
            ledgerNote = `; child rail ledger could not be collected: ${err instanceof Error ? err.message : String(err)}`;
        }
        throw new Error(`launcher world fault (not a claim value): ${w.worldErrors.join('; ')}${ledgerNote}\noutput:\n${out.slice(-6000)}`);
    }
    return { ledger: takeCaseLedger(ledgerRunId), out };
}

/** One JSON request to the child's loopback dashboard (real http, never a mock). */
function request(
    port: number,
    method: string,
    urlPath: string,
    body: unknown,
    cookie: string | null,
): Promise<{ status: number; body: string; setCookie: string[] }> {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                method,
                path: urlPath,
                headers: { 'content-type': 'application/json', ...(data ? { 'content-length': String(data.length) } : {}), ...(cookie ? { cookie } : {}) },
            },
            (res) => {
                let text = '';
                res.on('data', (c: Buffer) => (text += c.toString('utf8')));
                res.on('end', () => {
                    resolve({ status: res.statusCode ?? 0, body: text, setCookie: ([] as string[]).concat(res.headers['set-cookie'] ?? []) });
                });
            },
        );
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

/**
 * Set the global pause through the child's own dashboard: the real login (DASHBOARD_API_KEY) and the real
 * POST /api/controls/pause route. Returns the pause reply's status (200 on success).
 */
export async function pauseThroughDashboard(port: number): Promise<number> {
    const login = await request(port, 'POST', '/api/auth/login', { apiKey: LAUNCHER_DASHBOARD_KEY }, null);
    if (login.status !== 200) return login.status;
    const cookie = login.setCookie.map((c) => c.split(';')[0]).join('; ');
    const paused = await request(port, 'POST', '/api/controls/pause', { reason: 'aud-scripts-004 test pause', pausedBy: 'dashboard' }, cookie);
    return paused.status;
}

/** The wallet's buy transactions to the scenario router the node received (any status). */
export function walletBuySends(w: LauncherWorld): number {
    const wallet = w.sc.wallet.address.toLowerCase();
    return w.sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === w.sc.dex.routerAddress.toLowerCase())
        .length;
}
