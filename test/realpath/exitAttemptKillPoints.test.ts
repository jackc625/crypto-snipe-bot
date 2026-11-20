// test/realpath/exitAttemptKillPoints.test.ts
// Phase 24 plan 24-17 Task 10 (AUD-EXIT-017; OD-42, D-36): an exit killed at each point of its life restarts
// with its sale recorded exactly once, from chain truth, and never sold again.
//
// The bot runs as a railed child process (fixtures/exitKillChild.ts: the boot's exit-attempt pass, then the
// real resume and its real 5 s exit poll on real time) on this process's temp-file database and on this
// process's simulated chain served on real loopback ports (serveLoopback), so a broadcast sell survives the
// child's death. This process moves the pool so an exit fires in the child, HOLDS one request at the named
// point (FakeNode.hold), checks the child's own log lines that mark how far the exit got, and kills the child
// there (killProcessTree: taskkill /F /T on Windows). Then the bot restarts in this process on the same
// database and chain (restartGraph) in the boot's order: reconcileExitAttempts, then
// resumeMultiChainMonitoring. The chain is base (the public route through the passthrough strategy: the
// loopback ports carry JSON-RPC only), every public send is mined at once with three confirmations
// (FakeNode.autoMine), and the position is a base V3 one (a base V2 buy cannot pass the V2 lock check,
// AUD-BUY-016), as in test/realpath/triage/AUD-EXIT-017.test.ts.
//   - KP-E1: a partial sell killed at its broadcast (the exit attempt row is written, the transaction never
//     reached the node). After the restart the attempt stays open while its window is open, no partial sell
//     is sent meanwhile, it resolves not-landed once the chain passes its window, and then the tier sells
//     once: the position was held and monitored throughout and nothing was sold twice.
//   - KP-E2: a partial sell mined, the child killed at its first receipt read (before any receipt handling or
//     record write). After the restart the tier is recorded completed exactly once from chain truth (the
//     partial_sell row with the landed hash and the WETH its receipt paid) and the next polls do not sell it.
//   - KP-E2-lag: KP-E2 with the receipt withheld at the restart (the nonce is consumed): the attempt stays
//     unresolved, the position stays monitored, no partial sell is sent, and the attempt resolves (the tier
//     recorded once) when the receipt appears; it is never resolved from the missing receipt alone.
//   - KP-E3: a full stop-loss sell mined and its receipt read, the child killed at the post-sell balance read
//     (before the sell row): the sell row is written once at the restart, from chain truth.
//   - KP-E4: a full stop-loss sell mined, the child killed at its first receipt read: after the restart the
//     position is recorded sold (never failed) after the still-held check, with the landed sale's row.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { id } from 'ethers';
import { harnessState, type HoldHandle } from './harness/chain';
import { serveLoopback, type RailedChild } from './harness/loopback';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from './harness/world';
import { killProcessTree, spawnRailedChildAsync } from '../rails/spawnRailedChild';
import { expectRailedLoopbackOnly, newCaseId } from './triage/fixtures/crashRun';
import { decodeSellRaw, foreignTrade, installSellPath, sellRouterOf } from './triage/fixtures/AUD-EXIT-001-sell-path';
import { buyRow, exitStateRow, listen, opLogged, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position';

// Real timers, captured when this module loads (before any scenario installs the fake clock).
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
const REAL_DATE_NOW: () => number = Date.now;
const realNowMs = (): number => REAL_DATE_NOW();

const CHILD_FIXTURE = 'test/realpath/fixtures/exitKillChild.ts';
const CHILD_TIMEOUT_MS = 110_000;
const CASE_TIMEOUT_MS = 240_000;
const TIER = { PARTIAL_SELL_TARGETS: '2x:25' };

interface ExitChild {
    out(): string;
    alive(): boolean;
    ended: Promise<{ status: number | null; signal: string | null }>;
    kill(): void;
}

interface AttemptRow {
    id: number;
    trade_id: number | null;
    intent_id: number | null;
    kind: string;
    tier_target: string | null;
    amount_raw: string;
    nonce: number | null;
    signed_hashes: string;
    state: string;
    created_block: number;
    resolved_at: number | null;
    outcome_json: string | null;
}

/** Start the bot as a railed child; a child still running at teardown is killed there. */
function startExitChild(envOverrides: Record<string, string>, ledgerRunId: string): ExitChild {
    const child: RailedChild = spawnRailedChildAsync('node', ['-r', 'ts-node/register/transpile-only', CHILD_FIXTURE], { envOverrides, timeoutMs: CHILD_TIMEOUT_MS, ledgerRunId });
    let stdout = '';
    let stderr = '';
    let running = true;
    child.stdout?.on('data', (c: Buffer) => (stdout += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (stderr += c.toString('utf8')));
    const ended = new Promise<{ status: number | null; signal: string | null }>((resolve, reject) => {
        child.once('error', (e) => {
            running = false;
            reject(e);
        });
        child.once('close', (status, signal) => {
            running = false;
            resolve({ status, signal });
        });
    });
    harnessState().disposers.push(async () => {
        if (running && child.pid !== undefined) killProcessTree(child.pid);
        await ended.catch(() => undefined);
    });
    return {
        out: () => `${stdout}\n--- stderr ---\n${stderr}`,
        alive: () => running,
        ended,
        kill: () => {
            if (running && child.pid !== undefined) killProcessTree(child.pid);
        },
    };
}

/** The child logged a JSON line with this op. */
function childOp(c: ExitChild, op: string): boolean {
    return c.out().split(/\r?\n/).some((l) => l.includes(`"op":"${op}"`));
}

async function untilReal(pred: () => boolean, ms: number, what: string, c: ExitChild): Promise<void> {
    const end = realNowMs() + ms;
    while (!pred()) {
        if (!c.alive()) throw new Error(`the child ended before ${what}:\n${c.out().slice(-4000)}`);
        if (realNowMs() > end) throw new Error(`${what} did not happen within ${ms} real ms:\n${c.out().slice(-4000)}`);
        await realSleep(20);
    }
}

/** A base V3 position bought and armed in this process on a temp-file database; then this bot stops. */
async function baseV3Position(overrides: Record<string, string>): Promise<{ sc: Scenario<'v3'>; file: string; bought: bigint; tradeId: number }> {
    const file = createTempDbFile();
    const sc = (await createScenario({ chain: 'base', dexType: 'v3', db: { file }, overrides })) as Scenario<'v3'>;
    // The child runs on real time and reads the position's stored timestamps: this process's fixed clock
    // is set to the real time before the buy, so both processes see one timeline.
    vi.setSystemTime(realNowMs());
    sc.node.autoMine({ confirmations: 3 });
    await listen(sc);
    const headBeforeBuy = sc.node.head;
    await sc.fireNewPool();
    await stepUntilTrue(() => sc.node.submitted.length >= 1, { what: 'the base V3 buy being sent', maxSteps: 20_000 });
    const buy = sc.node.submitted[0];
    await stepUntilTrue(() => buyRow(sc) !== undefined && opLogged('exit.monitor.started'), { what: 'the base V3 buy recorded and its exit monitor started', maxSteps: 20_000 });
    await waitAntiRugArmed(sc, { cursorAtLeast: headBeforeBuy });
    const bought = v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!);
    installSellPath(sc, { bought });
    const tradeId = buyRow(sc)!.id;
    expect(exitStateRow(sc, tradeId)).toBeDefined();
    await restartGraph(sc);
    return { sc, file, bought, tradeId };
}

/** Start the child on the position and wait for it to resume the exit monitor. */
async function childOn(sc: Scenario, file: string, label: string, extra: Record<string, string>): Promise<{ child: ExitChild; runId: string }> {
    const lb = await serveLoopback(sc.node);
    const runId = newCaseId('AUD-EXIT-017', label);
    const child = startExitChild({ DB_PATH: file, ENABLED_CHAINS: 'base', BASE_RPC_URL: lb.httpUrl, BASE_WS_URL: '', BASE_HONEYPOT_CHECKER_ADDRESS: sc.checker, ...extra }, runId);
    await untilReal(() => childOp(child, 'exit.monitor.resumed') && child.out().includes('CHILD_RESUMED'), 60_000, 'the child resuming the exit monitor', child);
    return { child, runId };
}

/** Kill the child at its held request and check it died there (not by itself) on loopback only. */
async function killChild(sc: Scenario, child: ExitChild, runId: string): Promise<void> {
    child.kill();
    const end = await child.ended;
    expect(end.status === 0 && end.signal === null, 'the child was killed, not ended by itself').toBe(false);
    // The parked call is answered with an error now (its client is gone); later calls pass.
    sc.node.releaseAll();
    expect(child.out()).not.toContain('CHILD_NOT_KILLED');
    expect(child.out()).not.toContain('CHILD_ERROR');
    expectRailedLoopbackOnly(runId);
}

/** The restart in the boot's order: the bot process is replaced, the exit attempts reconciled, then the resume. */
async function restartAndResume(sc: Scenario, beforeResume?: () => void): Promise<number> {
    await restartGraph(sc);
    // A harness restart winds the fake clock back to the scenario start; the child ran on real time.
    vi.setSystemTime(realNowMs());
    await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
    beforeResume?.();
    const fromSubmit = sc.node.submitted.length;
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]);
    return fromSubmit;
}

/** The wallet's sells of the scenario token through its router, from `fromSubmit`. */
function walletSells(sc: Scenario, fromSubmit = 0): Array<{ hash: string; amountIn: bigint; mined: boolean }> {
    const router = sellRouterOf(sc);
    return sc.node.submitted
        .slice(fromSubmit)
        .filter((s) => (s.tx.from ?? '').toLowerCase() === sc.wallet.address.toLowerCase())
        .map((s) => ({ s, d: decodeSellRaw(s.raw, router, sc.token) }))
        .filter((x) => x.d !== null)
        .map((x) => ({ hash: x.s.hash, amountIn: x.d!.amountIn, mined: sc.node.isMined(x.s.hash) }));
}

const WETH_TRANSFER_TOPIC = id('Transfer(address,address,uint256)');

/** The WETH the chain paid the wallet in this transaction: its receipt's WETH Transfer-to-wallet logs. */
function wethPaidToWallet(sc: Scenario, hash: string): bigint {
    const weth = sc.weth.toLowerCase();
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.logs
        .filter((l) => l.transactionHash === hash && l.address.toLowerCase() === weth && l.topics[0] === WETH_TRANSFER_TOPIC)
        .filter((l) => `0x${l.topics[2].slice(26)}`.toLowerCase() === wallet)
        .reduce((a, l) => a + BigInt(l.data), 0n);
}

function attempts(sc: Scenario): AttemptRow[] {
    return sc.graph.db.prepare('SELECT * FROM exit_attempts ORDER BY id').all() as AttemptRow[];
}

function hashesOf(a: AttemptRow): Array<{ hash: string; nonce: number; deadlineTs?: number }> {
    return JSON.parse(a.signed_hashes) as Array<{ hash: string; nonce: number; deadlineTs?: number }>;
}

function sellRows(sc: Scenario): Array<{ action: string; tx_hash: string | null; amount_in: string | null; amount_out: string | null; status: string; buy_trade_id: number | null }> {
    return sc.graph.db
        .prepare("SELECT action, tx_hash, amount_in, amount_out, status, buy_trade_id FROM trades WHERE token = ? AND action IN ('sell', 'partial_sell') ORDER BY id")
        .all(sc.token.toLowerCase()) as Array<{ action: string; tx_hash: string | null; amount_in: string | null; amount_out: string | null; status: string; buy_trade_id: number | null }>;
}

function tierTargets(sc: Scenario, tradeId: number): string | null {
    const r = sc.graph.db.prepare('SELECT partial_tiers_completed_targets AS t FROM exit_state WHERE trade_id = ?').get(tradeId) as { t: string | null } | undefined;
    return r ? r.t : null;
}

/** KP-E2's kill: the partial sell mined, the child killed at its first receipt read. Returns the landed hash. */
async function partialMinedThenKilled(sc: Scenario, file: string, label: string, bought: bigint): Promise<string> {
    const { child, runId } = await childOn(sc, file, label, TIER);
    const hold: HoldHandle = sc.node.hold('eth_getTransactionReceipt', { after: () => walletSells(sc).some((x) => x.mined) });
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    await untilReal(() => hold.parkedNow === 1, 60_000, 'the partial sell landing and the child reading its receipt', child);
    expect(childOp(child, 'exit.attempt.recorded')).toBe(true);
    expect(childOp(child, 'exit.partial.submitted')).toBe(true);
    expect(childOp(child, 'exit.partial.executed')).toBe(false);
    await killChild(sc, child, runId);
    const sales = walletSells(sc);
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ amountIn: (bought * 25n) / 100n, mined: true });
    // What the kill left: the attempt with the landed hash, unresolved; no partial_sell row; no tier completed.
    const [a] = attempts(sc);
    expect(a).toMatchObject({ kind: 'partial', state: 'signed', amount_raw: ((bought * 25n) / 100n).toString(), tier_target: '["2"]' });
    expect(hashesOf(a).map((h) => h.hash)).toEqual([sales[0].hash]);
    expect(sellRows(sc)).toEqual([]);
    return sales[0].hash;
}

/** A full stop-loss sell killed at `point` once it was mined. Returns the landed hash. */
async function fullMinedThenKilled(sc: Scenario, file: string, label: string, point: 'receipt' | 'balance'): Promise<string> {
    const { child, runId } = await childOn(sc, file, label, {});
    const mined = (): boolean => walletSells(sc).some((x) => x.mined);
    const hold: HoldHandle =
        point === 'receipt'
            ? sc.node.hold('eth_getTransactionReceipt', { after: mined })
            : sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: mined });
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await untilReal(() => hold.parkedNow === 1, 60_000, point === 'receipt' ? 'the full sell landing and the child reading its receipt' : 'the child reading the post-sell balance', child);
    expect(childOp(child, 'exit.attempt.recorded')).toBe(true);
    expect(childOp(child, 'exit.full.submitted')).toBe(true);
    // KP-E3: the receipt was read and decoded, the sell row not written; KP-E4: not even the receipt read.
    expect(childOp(child, 'exit.receipt.decoded')).toBe(point === 'balance');
    await killChild(sc, child, runId);
    const landed = walletSells(sc).filter((x) => x.mined);
    expect(landed).toHaveLength(1);
    const [a] = attempts(sc);
    expect(a).toMatchObject({ kind: 'full', state: 'signed' });
    expect(hashesOf(a).map((h) => h.hash)).toContain(landed[0].hash);
    expect(sellRows(sc)).toEqual([]);
    expect(buyRow(sc)?.status).toBe('pending');
    return landed[0].hash;
}

describe('AUD-EXIT-017 kill points: an exit killed at any point restarts with its sale recorded once and never sold again', () => {
    it(
        'KP-E1: a partial sell killed after its attempt row and before broadcast stays open while its window is open, sends no partial meanwhile, resolves not-landed once the window passes, then the tier sells once',
        async () => {
            const { sc, file, bought, tradeId } = await baseV3Position(TIER);
            const { child, runId } = await childOn(sc, file, 'kp-e1', TIER);
            const hold: HoldHandle = sc.node.hold('eth_sendRawTransaction', { after: () => attempts(sc).length > 0 });
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await untilReal(() => hold.parkedNow === 1, 60_000, 'the partial sell reaching the node', child);
            expect(childOp(child, 'exit.attempt.recorded')).toBe(true);
            await killChild(sc, child, runId);
            // Nothing reached the chain: the held broadcast was answered with an error after the kill.
            expect(walletSells(sc)).toEqual([]);
            const [a] = attempts(sc);
            expect(a).toMatchObject({ kind: 'partial', state: 'signed', trade_id: tradeId, amount_raw: ((bought * 25n) / 100n).toString(), tier_target: '["2"]' });
            expect(hashesOf(a)).toHaveLength(1);
            expect(hashesOf(a)[0].deadlineTs).toBeGreaterThan(Math.floor(realNowMs() / 1000));

            const fromSubmit = await restartAndResume(sc);
            // The window is open: left open, no partial sell while it is.
            expect(attempts(sc)[0].state).toBe('signed');
            await stepUntilTrue(() => opLogged('exit.monitor.resumed'), { what: 'the restarted bot resuming the position', maxSteps: 20_000 });
            await stepFor(20_000);
            expect(walletSells(sc, fromSubmit)).toEqual([]);
            expect(opLogged('exit.partial.attempt-unresolved')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', sc.token.toLowerCase())).toBe(true);
            // The chain passes the window; the per-block re-check resolves it not-landed.
            for (let i = 0; i < 30 && attempts(sc)[0].state === 'signed'; i++) {
                await stepFor(10_000, 50);
                sc.node.mine({ include: [] });
            }
            expect(attempts(sc)[0].state).toBe('not-landed');
            expect(JSON.parse(attempts(sc)[0].outcome_json ?? '{}')).toMatchObject({ reason: 'window-passed' });
            // Then the tier sells once, through a fresh attempt.
            await stepUntilTrue(() => sellRows(sc).length === 1, { what: 'the tier selling after the window passed', maxSteps: 20_000 });
            await stepFor(30_000);
            expect(walletSells(sc).filter((x) => x.mined)).toHaveLength(1);
            expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', buy_trade_id: tradeId }]);
            expect(attempts(sc).map((x) => x.state)).toEqual(['not-landed', 'landed']);
            expect(tierTargets(sc, tradeId)).toBe('["2"]');
            expect(buyRow(sc)?.status).toBe('pending');
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP-E2: a partial sell mined and killed before any receipt handling is recorded completed exactly once from chain truth at the restart, and the next polls do not sell the tier again',
        async () => {
            const { sc, file, bought, tradeId } = await baseV3Position(TIER);
            const hash = await partialMinedThenKilled(sc, file, 'kp-e2', bought);
            const fromSubmit = await restartAndResume(sc, () => {
                // The boot pass recorded it before the resume: the row, the tier, the resolution.
                expect(attempts(sc)).toMatchObject([{ state: 'landed' }]);
                expect(JSON.parse(attempts(sc)[0].outcome_json ?? '{}')).toMatchObject({ hash });
                expect(sellRows(sc)).toEqual([{ action: 'partial_sell', tx_hash: hash, amount_in: ((bought * 25n) / 100n).toString(), amount_out: wethPaidToWallet(sc, hash).toString(), status: 'sold', buy_trade_id: tradeId }]);
                expect(tierTargets(sc, tradeId)).toBe('["2"]');
            });
            await stepUntilTrue(() => opLogged('exit.monitor.resumed'), { what: 'the restarted bot resuming the position', maxSteps: 20_000 });
            await stepFor(30_000);
            expect(walletSells(sc, fromSubmit)).toEqual([]);
            expect(sellRows(sc)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', sc.token.toLowerCase())).toBe(true);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP-E2-lag: with the receipt withheld at the restart (the nonce consumed) the attempt stays unresolved, the position stays monitored with no partial sell, and the tier is recorded once when the receipt appears',
        async () => {
            const { sc, file, bought, tradeId } = await baseV3Position(TIER);
            const hash = await partialMinedThenKilled(sc, file, 'kp-e2-lag', bought);
            const lag = sc.node.hideReceipt(hash, 12);
            const fromSubmit = await restartAndResume(sc, () => {
                expect(attempts(sc)).toMatchObject([{ state: 'signed', resolved_at: null }]);
                expect(sellRows(sc)).toEqual([]);
            });
            await stepUntilTrue(() => opLogged('exit.monitor.resumed'), { what: 'the restarted bot resuming the position', maxSteps: 20_000 });
            await stepFor(10_000);
            // Still lagging: unresolved, monitored, nothing sold, nothing recorded.
            expect(lag.remaining).toBeGreaterThan(0);
            expect(attempts(sc)[0].state).toBe('signed');
            expect(sellRows(sc)).toEqual([]);
            expect(walletSells(sc, fromSubmit)).toEqual([]);
            expect(opLogged('exit.partial.attempt-unresolved')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', sc.token.toLowerCase())).toBe(true);
            // The receipt appears: the per-block re-check records the tier once.
            await stepUntilTrue(() => attempts(sc)[0].state !== 'signed', { what: 'the attempt resolving once its receipt appears', maxSteps: 20_000 });
            expect(lag.remaining).toBe(0);
            expect(attempts(sc)[0].state).toBe('landed');
            await stepFor(30_000);
            expect(sellRows(sc)).toEqual([{ action: 'partial_sell', tx_hash: hash, amount_in: ((bought * 25n) / 100n).toString(), amount_out: wethPaidToWallet(sc, hash).toString(), status: 'sold', buy_trade_id: tradeId }]);
            expect(tierTargets(sc, tradeId)).toBe('["2"]');
            expect(walletSells(sc, fromSubmit)).toEqual([]);
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP-E3: a full sell killed after its receipt and before its sell row has the sell row written once at the restart, from chain truth',
        async () => {
            const { sc, file, tradeId } = await baseV3Position({});
            const hash = await fullMinedThenKilled(sc, file, 'kp-e3', 'balance');
            await restartAndResume(sc, () => {
                expect(attempts(sc)).toMatchObject([{ state: 'landed' }]);
                expect(sellRows(sc)).toMatchObject([{ action: 'sell', tx_hash: hash, amount_out: wethPaidToWallet(sc, hash).toString(), status: 'sold', buy_trade_id: tradeId }]);
                expect(buyRow(sc)?.status).toBe('sold');
                expect(exitStateRow(sc, tradeId)).toBeUndefined();
            });
            await stepFor(10_000);
            expect(sellRows(sc)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('sold');
        },
        CASE_TIMEOUT_MS,
    );

    it(
        'KP-E4: a full sell mined before the kill is recorded sold (never failed) after the still-held check, with the landed sale recorded from the chain',
        async () => {
            const { sc, file, tradeId } = await baseV3Position({});
            const hash = await fullMinedThenKilled(sc, file, 'kp-e4', 'receipt');
            await restartAndResume(sc);
            await stepFor(10_000);
            expect(attempts(sc)).toMatchObject([{ state: 'landed' }]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(sellRows(sc)).toEqual([{ action: 'sell', tx_hash: hash, amount_in: expect.any(String), amount_out: wethPaidToWallet(sc, hash).toString(), status: 'sold', buy_trade_id: tradeId }]);
            expect(exitStateRow(sc, tradeId)).toBeUndefined();
        },
        CASE_TIMEOUT_MS,
    );
});
