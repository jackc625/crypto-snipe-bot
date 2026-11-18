// test/realpath/triage/AUD-BUY-001.test.ts
// Phase 23 plan 23-06 Task 1 (AUDIT-02): AUD-BUY-001, the only S0 in the register. A landed
// deliberate buy was armed for exit and anti-rug only inside the short-lived operator script
// (scripts/deliberate-buy.ts), which called process.exit(0) right after printing the result. The
// exit monitor (a setInterval in the in-memory timer registry, src/utils/exitManager.ts) and the
// anti-rug registration (the in-memory position registry and its WebSocket subscription,
// src/anti-rug/detector.ts) died with that process, and a main bot re-reads open trades only at
// boot, so the position ran unmonitored until the next start.
//
// Phase 24 plan 24-13 Task 1 (OD-26, D-24, D-12): converted. The deliberate buy now runs inside the
// main bot: scripts/deliberate-buy.ts is a thin launcher that starts the main bot (src/main.ts) with
// `--deliberate-buy --chain <chain> --token <token> --amount <amount>`; the bot takes its lock, boots,
// resumes and arms every open position, buys through executeDeliberateBuy (nonce lock, D-12 intent
// row) and keeps running, monitoring the new position.
//
// Proof on the real path (RESEARCH Pattern 13 / Pitfall 6: driven through scripts/deliberate-buy.ts,
// which exists before and after the fix, with the same positional arguments as before, `base <token>
// 0.01`, so the R2 reversal, which restores the self-signing script, fails on the labelled assertion
// and never on a usage error):
//   - This process serves one simulated base chain (createScenario on a temp-file database) on real
//     loopback ports (serveLoopback), mines the buy at once (autoMine, three confirmations), and keeps
//     the chain moving on the real clock (an empty block every 2 s with a real-time timestamp, as base
//     produces them; the bot's preflight checks the head's age).
//   - The launcher runs as a railed child (sentinel env and key, rails preload, loopback-only
//     network) with VITEST unset (src/main.ts refuses a start under VITEST), inside the sentinel
//     wallet's test mutex (the bot takes the machine-wide lock for the one sentinel wallet). Its
//     output is the bot's (stdio inherited through the launcher).
//   - Observed for a bounded real-time window (STAY_MS) after "--- RESULT: BUY LANDED ---": the
//     process that bought is still running, it logged the exit-monitor start and the anti-rug
//     registration for the position, and its anti-rug log subscription for the pair is live on the
//     loopback socket (FakeNode drops a closed socket's subscriptions). The trades row is visible in
//     the shared file through this process's own connection, and both resume queries return it.
//     Each protection is its own claim and its own test.
//   - The observation helper never throws before the claim (a child that ends early, or never lands,
//     reads as its observed values), so under the reversal the RED run fails on the labelled
//     assertion. The details (the landed transaction, the wallet, the rails ledger) follow the claim.
//
// Plain correct-behavior cases (24-13 Task 1, committed inside the fix, RED runs in the SUMMARY), on
// the in-process graph: the deliberate buy's intent row is 'signed' with its nonce and hash before
// the node receives the first submission; and a landed deliberate buy whose post-buy bookkeeping fails
// ends as one tracked, armed position.
//
// Controls (same file): the same deliberate buy run inside the in-process bot arms both protections,
// and so does a normal base V3 snipe, read through the same two registries.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Wallet, parseEther } from 'ethers';
import { REVERT_EMPTY, encodeResult, harnessState, type FakeNode } from '../harness/chain';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { fixedBug } from '../harness/fixedBug';
import { serveLoopback } from '../harness/loopback';
import { withSentinelWalletMutex } from '../harness/sentinelWalletMutex';
import { createScenario, createTempDbFile, stepUntil, stepUntilTrue, type Scenario } from '../harness/world';
import { killProcessTree, readSentinels, spawnRailedChildAsync } from '../../rails/spawnRailedChild';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock';

/** The longest the bot may take to boot and land the buy (real time). */
const BOOT_AND_BUY_MS = 180_000;
/** The bounded window the buying process is observed for after BUY LANDED (real time). */
const STAY_MS = 20_000;
const TEST_TIMEOUT_MS = 420_000;
const TS_NODE = ['-r', 'ts-node/register/transpile-only'];
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const DEAD = '0x000000000000000000000000000000000000dead';
/** Runtime code for an allowlisted locker or the checker: deployed contracts, so getCode is non-empty. */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const LANDED_MARKER = '--- RESULT: BUY LANDED ---';

// Real timers, captured when this module loads (before the scenario installs the fake clock).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const REAL_DATE_NOW: () => number = Date.now;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));

type ChildLine = Record<string, unknown> & { op?: string; msg?: string };

/** The child's pino lines (JSON on stdout), in order. Console text lines are skipped. */
function childLines(stdout: string): ChildLine[] {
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

let caseCounter = 0;
/**
 * A case ledger ID for one child (Date.now() is frozen under the fixed clock, so a random part
 * keeps IDs unique); the folder is removed at teardown if the test did not take it.
 */
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-aud-buy-001-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

interface LedgerEntry {
    kind: string;
    target?: unknown;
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

/** Answer the reads a deliberate buy and the anti-rug boot path make that the scenario table lacks. */
function liveMarket(sc: Scenario<'v2'> | Scenario<'v3'>): void {
    const { node, ctx } = sc;
    // The pair already exists (a deliberate buy is made on a live pair); the factory answers
    // getPair for it, as the real one does, for the record-and-arm step.
    if (sc.dex.dexType === 'v2') node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    // The scenario token answers no allowance read: an exit the monitor starts fails at it and signs
    // nothing (declared as a revert with no data).
    node.setRead(sc.token, 'allowance(address,address)', REVERT_EMPTY);
    // The anti-rug allowlist lockers are deployed contracts (verifyAllowlistAtStartup reads their code).
    for (const e of [...ctx.chain.antiRug.allowlistV2, ...ctx.chain.antiRug.allowlistV3]) {
        if (e.address.toLowerCase() !== DEAD) node.setCode(e.address, CONTRACT_CODE);
    }
}

function opLogged(op: string, from = 0): boolean {
    return recordedLogs().slice(from).some((l) => l.obj?.op === op);
}

function subscribedTo(node: FakeNode, address: string): boolean {
    return node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase()));
}

/** What the launcher run showed, read without throwing (so the claims below are the first failure). */
interface LauncherRun {
    sc: Scenario<'v2'>;
    out: string;
    lines: ChildLine[];
    ops: string[];
    landed: boolean;
    /** The buying process was still running at the end of the STAY_MS window after BUY LANDED. */
    stillRunningAfterWindow: boolean;
    exitStatus: number | null;
    /** exit.poll.cycle lines the buying process wrote after BUY LANDED. */
    exitPollsAfterLanding: number;
    /** Its anti-rug log subscription for the pair was live on the loopback socket at the window's end. */
    pairSubscriptionLive: boolean;
    row: { id: number; status: string; tx_hash: string } | undefined;
    rowInExitResume: boolean;
    rowInAntiRugResume: boolean;
    ledger: LedgerEntry[];
    setupError: string | null;
}

/**
 * Run scripts/deliberate-buy.ts base <token> 0.01 as a railed child against this process's chain and
 * observe it (see the header). Plan 24-13 Task 2 (D-26): the bot now asks for the typed confirmation
 * before signing (end of input refuses), so the operator's exact phrase `BUY 0.01 base <token>` is
 * written to the child's stdin (the terminal) and the input ended.
 */
async function launcherRun(label: string): Promise<LauncherRun> {
    const file = createTempDbFile();
    const sc = await createScenario({ chain: 'base', dexType: 'v2', db: { file } });
    const { node, token, pair } = sc;
    liveMarket(sc);
    node.setCode(sc.checker, CONTRACT_CODE);
    vi.setSystemTime(REAL_DATE_NOW());
    const lb = await serveLoopback(node);
    node.autoMine({ confirmations: 3 });
    const ledgerRunId = newCaseId(label);
    let out = '';
    let running = false;
    let exitStatus: number | null = null;
    let landedAt: number | null = null;
    let stillRunningAfterWindow = false;
    let pairSubscriptionLive = false;
    let setupError: string | null = null;
    await withSentinelWalletMutex(async () => {
        const child = spawnRailedChildAsync('node', [...TS_NODE, 'scripts/deliberate-buy.ts', 'base', token, '0.01'], {
            envOverrides: {
                DB_PATH: file,
                ENABLED_CHAINS: 'base',
                BASE_RPC_URL: lb.httpUrl,
                BASE_WS_URL: lb.wsUrl,
                BASE_HONEYPOT_CHECKER_ADDRESS: sc.checker,
                // The bot's own preflight (cross-env rule) refuses a dashboard key under 16 characters;
                // an inert test value (the dashboard binds 127.0.0.1 on a free port).
                DASHBOARD_PORT: '0',
                DASHBOARD_API_KEY: 'aud-buy-001-test-dashboard-key',
            },
            withVitestEnv: false,
            timeoutMs: BOOT_AND_BUY_MS + STAY_MS + 60_000,
            ledgerRunId,
            input: `BUY 0.01 base ${token}\n`,
        });
        running = true;
        child.stdout?.on('data', (c: Buffer) => (out += c.toString('utf8')));
        child.stderr?.on('data', (c: Buffer) => (out += c.toString('utf8')));
        const ended = new Promise<void>((resolve) => {
            child.once('error', (e) => {
                setupError = `the launcher could not run: ${e.message}`;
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
        // The chain moves on the real clock: an empty block every 2 s, stamped with the real time.
        let lastBlockAt = REAL_DATE_NOW();
        const tick = (): void => {
            vi.setSystemTime(REAL_DATE_NOW());
            if (REAL_DATE_NOW() - lastBlockAt >= 2_000) {
                node.mine({ include: [] });
                lastBlockAt = REAL_DATE_NOW();
            }
        };
        const bootEnd = REAL_DATE_NOW() + BOOT_AND_BUY_MS;
        while (running && landedAt === null && REAL_DATE_NOW() < bootEnd) {
            tick();
            if (out.includes(LANDED_MARKER)) landedAt = REAL_DATE_NOW();
            await realSleep(200);
        }
        if (landedAt !== null) {
            while (running && REAL_DATE_NOW() < landedAt + STAY_MS) {
                tick();
                await realSleep(200);
            }
            stillRunningAfterWindow = running;
            pairSubscriptionLive = running && subscribedTo(node, pair);
        } else if (running) {
            setupError = `no ${LANDED_MARKER} within ${BOOT_AND_BUY_MS} real ms`;
        }
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended;
        await lb.whenSocketsClosed();
    });
    const row = sc.graph.db.prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND action = 'buy'").get(token.toLowerCase()) as LauncherRun['row'];
    const exitResume = sc.graph.dbModule.getResumeExitMonitorTrades.all() as Array<{ id: number }>;
    const antiRugResume = sc.graph.dbModule.getResumeAntiRugTrades.all() as Array<{ id: number; pair_or_pool_address: string }>;
    const lines = childLines(out);
    const markerAt = out.indexOf(LANDED_MARKER);
    return {
        sc,
        out,
        lines,
        ops: lines.map((l) => l.op).filter((o): o is string => typeof o === 'string'),
        landed: landedAt !== null,
        exitPollsAfterLanding: markerAt < 0 ? 0 : childLines(out.slice(markerAt)).filter((l) => l.op === 'exit.poll.cycle').length,
        stillRunningAfterWindow,
        exitStatus,
        pairSubscriptionLive,
        row,
        rowInExitResume: row !== undefined && exitResume.some((t) => t.id === row.id),
        rowInAntiRugResume: row !== undefined && antiRugResume.some((t) => t.id === row.id && t.pair_or_pool_address.toLowerCase() === pair.toLowerCase()),
        ledger: takeCaseLedger(ledgerRunId),
        setupError,
    };
}

function describeRun(r: LauncherRun): string {
    return `setupError ${r.setupError} exit ${r.exitStatus}\noutput:\n${r.out.slice(-6000)}`;
}

/** The details every launcher run must show once its claim holds (after the claim). */
function expectLauncherDetails(r: LauncherRun): void {
    const { sc } = r;
    const sentinelAddress = new Wallet(readSentinels().PRIVATE_KEY).address;
    expect(sc.wallet.address).toBe(sentinelAddress);
    // The bot that bought printed the wallet it signed with: the sentinel key's, so no real key reached it.
    const printed = r.out.match(/^\s*Wallet:\s+(0x[0-9a-fA-F]{40})\s*$/m);
    expect(printed?.[1], describeRun(r)).toBe(sentinelAddress);
    expect(r.ops, describeRun(r)).not.toContain('antirug.baseline-snapshot-failed');
    expect(r.ops, describeRun(r)).not.toContain('antirug.register.no-baseline');
    // One buy was mined on the shared chain, the one the trades row records.
    const landed = sc.node.submitted.filter((s) => s.status === 'mined' && s.tx.from?.toLowerCase() === sentinelAddress.toLowerCase() && s.tx.to?.toLowerCase() === sc.dex.routerAddress.toLowerCase());
    expect(landed, describeRun(r)).toHaveLength(1);
    expect(r.row).toMatchObject({ status: 'pending', tx_hash: landed[0].hash });
    // Its D-12 intent row is linked to that trades row.
    const intent = sc.graph.db.prepare('SELECT state, trade_id AS tradeId, source FROM buy_intents WHERE token = ?').all(sc.token.toLowerCase());
    expect(intent).toEqual([{ state: 'landed', tradeId: r.row!.id, source: 'deliberate' }]);
    // The child ran railed: the sentinel env, loopback-only network (Telegram and every other
    // non-loopback destination refused), the repo .env refused.
    expect(r.ledger.some((e) => e.kind === 'worker-start')).toBe(true);
    const allowed = r.ledger.filter((e) => e.kind === 'net-allow');
    expect(allowed.length).toBeGreaterThan(0);
    expect(allowed.filter((e) => (e.target as { class?: string } | null)?.class !== 'loopback')).toEqual([]);
    expect(r.ledger.some((e) => e.kind === 'env-read-blocked')).toBe(true);
    expect(sc.node.strays).toEqual([]);
}

describe('AUD-BUY-001: a landed deliberate buy is monitored by the running bot that bought it', () => {
    it(
        'monitor-dies-with-script: the launcher starts the main bot, which buys, keeps running and holds the exit monitor of the position it bought',
        async (ctx) => {
            const r = await launcherRun('monitor');
            // Monitored: the exit monitor of the position started in the buying process, and that process
            // was still running, and still polling it, at the end of the window.
            const monitoredByRunningProcess = r.landed && r.stillRunningAfterWindow && r.ops.includes('exit.monitor.started') && r.exitPollsAfterLanding > 0;
            // closes-finding: AUD-BUY-001
            fixedBug(ctx, 'AUD-BUY-001', {
                claim: 'monitor-dies-with-script',
                correct: { buyLanded: true, monitoredByRunningProcess: true, buyingProcessStillRunning: true, rowVisibleToRunningProcess: true },
                actual: { buyLanded: r.landed, monitoredByRunningProcess, buyingProcessStillRunning: r.stillRunningAfterWindow, rowVisibleToRunningProcess: r.rowInExitResume },
            });
            expectLauncherDetails(r);
            const pollMs = Number(r.lines.find((l) => l.op === 'exit.monitor.started')?.pollMs);
            expect(pollMs).toBeGreaterThan(0);
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'anti-rug-dies-with-script: the launcher starts the main bot, which buys, keeps running and holds the anti-rug registration and the live log subscription of the pair it bought',
        async (ctx) => {
            const r = await launcherRun('antirug');
            const antiRugHeldByRunningProcess = r.landed && r.stillRunningAfterWindow && r.ops.includes('antirug.register');
            // closes-finding: AUD-BUY-001
            fixedBug(ctx, 'AUD-BUY-001', {
                claim: 'anti-rug-dies-with-script',
                correct: { buyLanded: true, antiRugHeldByRunningProcess: true, pairSubscriptionLive: true, baselineVisibleToRunningProcess: true },
                actual: { buyLanded: r.landed, antiRugHeldByRunningProcess, pairSubscriptionLive: r.pairSubscriptionLive, baselineVisibleToRunningProcess: r.rowInAntiRugResume },
            });
            expectLauncherDetails(r);
            const installed = r.lines.filter((l) => l.op === 'antirug.listener.subscribed' && l.chain === 'base' && Number(l.addresses) >= 1);
            expect(installed.length, describeRun(r)).toBeGreaterThan(0);
        },
        TEST_TIMEOUT_MS,
    );

    it('the deliberate buy writes its intent row, signed with its nonce and hash, before the node receives its first submission', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node, wallet, dex, token } = sc;
        liveMarket(sc);
        node.autoMine({ confirmations: 3 });
        const startNonce = node.minedCount(wallet.address);
        const firstSend = node.hold('eth_sendRawTransaction');
        const buy = sc.graph.bot.executeDeliberateBuy(sc.ctx, token, parseEther('0.01'), dex);
        let settled = false;
        buy.then(
            () => (settled = true),
            () => (settled = true),
        );
        await stepUntilTrue(() => firstSend.parkedNow === 1 || settled, { what: 'the first submission reaching the node (held)', maxSteps: 20_000 });
        expect(firstSend.parkedNow).toBe(1);
        // While the first submission is parked at the node (not yet received by its handler): the row.
        const atSend = sc.graph.db.prepare('SELECT state, nonce, signed_hashes AS h, source FROM buy_intents WHERE token = ?').all(token.toLowerCase()) as Array<{ state: string; nonce: number | null; h: string; source: string }>;
        firstSend.release();
        const landedHash = await stepUntil(buy, { maxSteps: 20_000 });
        expect(node.submitted.length).toBeGreaterThan(0);
        const first = node.submitted[0];
        expect(atSend).toHaveLength(1);
        expect(atSend[0]).toMatchObject({ state: 'signed', nonce: startNonce, source: 'deliberate' });
        expect((JSON.parse(atSend[0].h) as Array<{ hash: string }>).map((x) => x.hash)).toEqual([first.hash]);
        expect(first.tx.nonce).toBe(startNonce);
        expect(landedHash).toBe(first.hash);
        const tradeRow = sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(token.toLowerCase()) as { id: number };
        expect(sc.graph.db.prepare('SELECT state, trade_id AS tradeId FROM buy_intents WHERE token = ?').all(token.toLowerCase())).toEqual([{ state: 'landed', tradeId: tradeRow.id }]);
        // The landed position's anti-rug subscribe settles before teardown.
        await settleAntiRugArming(sc, 1);
    });

    it('a landed deliberate buy whose post-buy bookkeeping fails ends as one tracked, armed position (its trades row kept, the arming retried)', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node, graph, dex, token, pair } = sc;
        liveMarket(sc);
        node.autoMine({ confirmations: 3 });
        const tradeRows = (): number => (graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE token = ? AND action = 'buy'").get(token.toLowerCase()) as { n: number }).n;
        // The post-buy balance read, after the trades row is written, fails once (a bookkeeping error of
        // a landed, recorded buy).
        const fault = node.failNext('eth_call', { to: token, selector: 'balanceOf(address)', after: () => tradeRows() > 0 });
        const buy = graph.bot.executeDeliberateBuy(sc.ctx, token, parseEther('0.01'), dex);
        let result: string | null | 'threw' | undefined;
        buy.then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        await stepUntilTrue(() => result !== undefined, { what: 'the deliberate buy settling', maxSteps: 30_000 });
        expect(fault.fired).toBe(1);
        await stepUntilTrue(() => graph.exitManager.hasExitMonitorTimer('base', token) && graph.detector.getRegisteredPositions('base').some((p) => p.pairOrPoolAddress === pair.toLowerCase()), {
            what: 'the landed position armed despite the bookkeeping error',
            maxSteps: 30_000,
        });
        const landed = node.submitted.filter((s) => node.statusOf(s.hash) === 'mined');
        expect(landed).toHaveLength(1);
        expect(result).toBe(landed[0].hash);
        const rows = graph.db.prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND action = 'buy'").all(token.toLowerCase()) as Array<{ id: number; status: string; tx_hash: string }>;
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ status: 'pending', tx_hash: landed[0].hash });
        expect(graph.db.prepare('SELECT state, trade_id AS tradeId FROM buy_intents WHERE token = ?').all(token.toLowerCase())).toEqual([{ state: 'landed', tradeId: rows[0].id }]);
        expect(opLogged('buy.outcome.bookkeeping-error')).toBe(true);
        expect(recordedAlerts().some((a) => String(a.message).startsWith('*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]*'))).toBe(true);
        await settleAntiRugArming(sc, 1);
    });

    it('control: the same deliberate buy run inside the running bot process arms both protections, read through the same registries', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node, graph, dex, token, pair } = sc;
        liveMarket(sc);
        node.autoMine({ confirmations: 3 });
        const landedHash = await stepUntil(graph.bot.executeDeliberateBuy(sc.ctx, token, parseEther('0.01'), dex), { maxSteps: 20_000 });
        expect(landedHash).toMatch(/^0x[0-9a-f]{64}$/);
        await stepUntilTrue(
            () => opLogged('exit.monitor.started') && opLogged('antirug.register') && subscribedTo(node, pair) && recordedLogs().some((l) => typeof l.obj?.op === 'string' && l.obj.op.startsWith('antirug.backfill.')),
            { what: 'the in-process deliberate position being armed (exit monitor, anti-rug subscription on the pair, backfill)' },
        );
        expect(graph.exitManager.hasExitMonitorTimer('base', token)).toBe(true);
        expect(graph.detector.getRegisteredPositions('base').some((p) => p.pairOrPoolAddress === pair.toLowerCase())).toBe(true);
    });

    it('control: a normal base V3 snipe in the running bot arms both protections, read through the same registries', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3' });
        const { node, graph, dex, token, pair } = sc;
        await graph.bot.startDexListener(sc.ctx, dex, sc.registry);
        await stepUntilTrue(() => subscribedTo(node, dex.factoryAddress), { what: 'the listener subscribing to PoolCreated on the factory' });
        await sc.fireNewPool();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot sending its base V3 buy publicly', maxSteps: 20_000 });
        expect(node.submitted[0].route).toBe('public');
        node.mine({ include: [node.submitted[0].hash] });
        node.mine();
        node.mine();
        await stepUntilTrue(
            () => opLogged('exit.monitor.started') && opLogged('antirug.register') && subscribedTo(node, pair),
            { what: 'the base V3 position being armed (exit monitor, anti-rug subscription on the pool)', maxSteps: 20_000 },
        );
        expect(graph.exitManager.hasExitMonitorTimer('base', token)).toBe(true);
        expect(graph.detector.getRegisteredPositions('base').some((p) => p.pairOrPoolAddress === pair.toLowerCase())).toBe(true);
    });
});
