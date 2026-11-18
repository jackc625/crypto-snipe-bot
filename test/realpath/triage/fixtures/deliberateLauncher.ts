// test/realpath/triage/fixtures/deliberateLauncher.ts
// Phase 24 plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; D-24): the launcher-driven deliberate buy for
// test/realpath/triage/AUD-SCRIPTS-004.test.ts. Not a test file; lives beside its tests (a triage fixture,
// not the harness). Nothing here mocks anything.
//
// launcherWorld() builds one simulated base chain (createScenario, base V2, on a temp-file database)
// served on real loopback ports: the reads a deliberate buy and the anti-rug boot make (the factory's
// getPair, the anti-rug allowlist lockers' and the HoneypotChecker's code), the buy mined at once
// (autoMine, three confirmations), the real clock (the scenario's fake clock is set to the real time).
// withLauncher(w, opts, fn) runs scripts/deliberate-buy.ts base <token> <amount> as a railed child
// (sentinel env and key, rails preload, loopback-only network; VITEST unset, since src/main.ts refuses a
// start under VITEST) inside the sentinel wallet's test mutex, hands `fn` a session (the child's output,
// its liveness, its stdin, a bounded real-time wait that keeps the chain moving: an empty block every 2 s
// stamped with the real time, as base produces them), and kills the child when `fn` returns. Every wait
// is bounded and never throws: the caller reads what happened within it.

import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { vi } from 'vitest';
import { REVERT_EMPTY, encodeResult, harnessState } from '../../harness/chain';
import { serveLoopback, type Loopback } from '../../harness/loopback';
import { withSentinelWalletMutex } from '../../harness/sentinelWalletMutex';
import { createScenario, createTempDbFile, type Scenario } from '../../harness/world';
import { killProcessTree, spawnRailedChildAsync } from '../../../rails/spawnRailedChild';

const TS_NODE = ['-r', 'ts-node/register/transpile-only'];
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const DEAD = '0x000000000000000000000000000000000000dead';
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** An inert dashboard key (the bot's preflight refuses one under 16 characters). */
export const LAUNCHER_DASHBOARD_KEY = 'aud-scripts-004-test-dashboard-key';
export const LANDED_MARKER = '--- RESULT: BUY LANDED ---';

// Real timers, captured when this module loads (before a scenario installs the fake clock).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
export const realNow = (): number => REAL_DATE_NOW();
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));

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
}

export async function launcherWorld(): Promise<LauncherWorld> {
    const file = createTempDbFile();
    const sc = (await createScenario({ chain: 'base', dexType: 'v2', db: { file } })) as Scenario<'v2'>;
    const { node, ctx } = sc;
    node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    node.setRead(sc.token, 'allowance(address,address)', REVERT_EMPTY);
    for (const e of [...ctx.chain.antiRug.allowlistV2, ...ctx.chain.antiRug.allowlistV3]) {
        if (e.address.toLowerCase() !== DEAD) node.setCode(e.address, CONTRACT_CODE);
    }
    node.setCode(sc.checker, CONTRACT_CODE);
    vi.setSystemTime(REAL_DATE_NOW());
    const lb = await serveLoopback(node);
    node.autoMine({ confirmations: 3 });
    return { sc, file, lb };
}

export interface LedgerEntry {
    kind: string;
    target?: unknown;
}

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-aud-scripts-004-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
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

/** Run scripts/deliberate-buy.ts base <token> <amount> as a railed child (see the file header). */
export async function withLauncher(
    w: LauncherWorld,
    opts: { label: string; amount: string; envOverrides?: Record<string, string>; input?: string; maxMs?: number },
    fn: (s: LauncherSession) => Promise<void>,
): Promise<LauncherRunResult> {
    const { sc, file, lb } = w;
    const { node } = sc;
    const ledgerRunId = newCaseId(opts.label);
    let out = '';
    await withSentinelWalletMutex(async () => {
        const child = spawnRailedChildAsync('node', [...TS_NODE, 'scripts/deliberate-buy.ts', 'base', sc.token, opts.amount], {
            envOverrides: {
                DB_PATH: file,
                ENABLED_CHAINS: 'base',
                BASE_RPC_URL: lb.httpUrl,
                BASE_WS_URL: lb.wsUrl,
                BASE_HONEYPOT_CHECKER_ADDRESS: sc.checker,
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
                node.mine({ include: [] });
                lastBlockAt = REAL_DATE_NOW();
            }
        };
        const session: LauncherSession = {
            out: () => out,
            lines: () => childLines(out),
            ops: () => childLines(out).map((l) => l.op).filter((o): o is string => typeof o === 'string'),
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
            if (running && child.pid !== undefined) killProcessTree(child.pid);
            await ended;
            await lb.whenSocketsClosed();
        }
    });
    return { ledger: takeCaseLedger(ledgerRunId), out };
}

/** One JSON request to the child's loopback dashboard (real http, never a mock). */
function request(port: number, method: string, urlPath: string, body: unknown, cookie: string | null): Promise<{ status: number; body: string; setCookie: string[] }> {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = http.request(
            { host: '127.0.0.1', port, method, path: urlPath, headers: { 'content-type': 'application/json', ...(data ? { 'content-length': String(data.length) } : {}), ...(cookie ? { cookie } : {}) } },
            (res) => {
                let text = '';
                res.on('data', (c: Buffer) => (text += c.toString('utf8')));
                res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text, setCookie: ([] as string[]).concat(res.headers['set-cookie'] ?? []) }));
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
    return w.sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === w.sc.dex.routerAddress.toLowerCase()).length;
}
