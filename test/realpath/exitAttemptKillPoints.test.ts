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
//   - KP-E-takeover (D-57; in process, see its block below): a routine public fallback sell of U stuck at the
//     routine ceiling, an anti-rug exit of T takes its nonce over, the bot replaced once the takeover is
//     mined: the routine attempt reads preempted-by-antirug, the anti-rug attempt landed, T sold once, U
//     pending and monitored with no failure recorded.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { id } from 'ethers';
import { recordedLogs } from './harness/capture.ts';
import { encodeResult, harnessState, revertReason, type HoldHandle, type Submitted } from './harness/chain.ts';
import { serveLoopback, type RailedChild } from './harness/loopback.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from './harness/world.ts';
import { killProcessTree, spawnRailedChildAsync } from '../rails/spawnRailedChild.ts';
import { expectRailedLoopbackOnly, newCaseId } from './triage/fixtures/crashRun.ts';
import { decodeSellRaw, foreignTrade, installSellPath, sellRouterOf } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, subscribedTo, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { secondV2Launch, type SecondV2Launch } from './triage/fixtures/AUD-TX-002-two-tokens.ts';
import { must } from '../helpers/must.ts';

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
    const child: RailedChild = spawnRailedChildAsync(process.execPath, [CHILD_FIXTURE], {
        envOverrides,
        timeoutMs: CHILD_TIMEOUT_MS,
        ledgerRunId,
    });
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
    return c
        .out()
        .split(/\r?\n/)
        .some((l) => l.includes(`"op":"${op}"`));
}

/** How long a check waits for a child's log line to reach this process (AUD-TESTI-043); it arrives in milliseconds. */
const LOG_LINE_WAIT_MS = 10_000;

/**
 * Wait, up to `ms` real ms, for the child's log line with this op to reach this process. Plan 24-28 (AUD-TESTI-043):
 * the child writes the line before the request this process then sees parked, but the line comes over the child's
 * stdout pipe and the request over its loopback RPC socket, with no order between the two, so the parked request can
 * be seen first. Returns when the line is here, when the child has ended, or at the deadline, never throwing: the
 * expectation that follows judges the log exactly as before.
 */
async function untilChildOp(c: ExitChild, op: string, ms: number = LOG_LINE_WAIT_MS): Promise<void> {
    const end = realNowMs() + ms;
    while (!childOp(c, op) && c.alive() && realNowMs() <= end) await realSleep(20);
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
    const sc = await createScenario({ chain: 'base', dexType: 'v3', db: { file }, overrides });
    // The child runs on real time and reads the position's stored timestamps: this process's fixed clock
    // is set to the real time before the buy, so both processes see one timeline.
    vi.setSystemTime(realNowMs());
    sc.node.autoMine({ confirmations: 3 });
    await listen(sc);
    const headBeforeBuy = sc.node.head;
    await sc.fireNewPool();
    await stepUntilTrue(() => sc.node.submitted.length >= 1, { what: 'the base V3 buy being sent', maxSteps: 20_000 });
    const buy = must(sc.node.submitted[0], 'sc.node.submitted[0]');
    await stepUntilTrue(() => buyRow(sc) !== undefined && opLogged('exit.monitor.started'), {
        what: 'the base V3 buy recorded and its exit monitor started',
        maxSteps: 20_000,
    });
    await waitAntiRugArmed(sc, { cursorAtLeast: headBeforeBuy });
    const bought = v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
    installSellPath(sc, { bought });
    const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
    expect(exitStateRow(sc, tradeId)).toBeDefined();
    await restartGraph(sc);
    return { sc, file, bought, tradeId };
}

/** Start the child on the position and wait for it to resume the exit monitor. */
async function childOn(sc: Scenario, file: string, label: string, extra: Record<string, string>): Promise<{ child: ExitChild; runId: string }> {
    const lb = await serveLoopback(sc.node);
    const runId = newCaseId('AUD-EXIT-017', label);
    const child = startExitChild(
        { DB_PATH: file, ENABLED_CHAINS: 'base', BASE_RPC_URL: lb.httpUrl, BASE_WS_URL: '', BASE_HONEYPOT_CHECKER_ADDRESS: sc.checker, ...extra },
        runId,
    );
    await untilReal(
        () => childOp(child, 'exit.monitor.resumed') && child.out().includes('CHILD_RESUMED'),
        60_000,
        'the child resuming the exit monitor',
        child,
    );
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
    const resumeErrors: unknown[] = [];
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
    onTestFinished(() => {
        expect(resumeErrors).toEqual([]);
    });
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
        .map((x) => ({ hash: x.s.hash, amountIn: must(x.d, 'x.d').amountIn, mined: sc.node.isMined(x.s.hash) }));
}

const WETH_TRANSFER_TOPIC = id('Transfer(address,address,uint256)');

/** The WETH the chain paid the wallet in this transaction: its receipt's WETH Transfer-to-wallet logs. */
function wethPaidToWallet(sc: Scenario, hash: string): bigint {
    const weth = sc.weth.toLowerCase();
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.logs
        .filter((l) => l.transactionHash === hash && l.address.toLowerCase() === weth && l.topics[0] === WETH_TRANSFER_TOPIC)
        .filter((l) => `0x${must(l.topics[2], 'l.topics[2]').slice(26)}`.toLowerCase() === wallet)
        .reduce((a, l) => a + BigInt(l.data), 0n);
}

function attempts(sc: Scenario): AttemptRow[] {
    return sc.graph.db.prepare('SELECT * FROM exit_attempts ORDER BY id').all() as AttemptRow[];
}

function hashesOf(a: AttemptRow): Array<{ hash: string; nonce: number; deadlineTs?: number }> {
    return JSON.parse(a.signed_hashes) as Array<{ hash: string; nonce: number; deadlineTs?: number }>;
}

function sellRows(
    sc: Scenario,
): Array<{ action: string; tx_hash: string | null; amount_in: string | null; amount_out: string | null; status: string; buy_trade_id: number | null }> {
    return sc.graph.db
        .prepare(
            "SELECT action, tx_hash, amount_in, amount_out, status, buy_trade_id FROM trades WHERE token = ? AND action IN ('sell', 'partial_sell') ORDER BY id",
        )
        .all(sc.token.toLowerCase()) as Array<{
        action: string;
        tx_hash: string | null;
        amount_in: string | null;
        amount_out: string | null;
        status: string;
        buy_trade_id: number | null;
    }>;
}

function tierTargets(sc: Scenario, tradeId: number): string | null {
    const r = sc.graph.db.prepare('SELECT partial_tiers_completed_targets AS t FROM exit_state WHERE trade_id = ?').get(tradeId) as
        { t: string | null } | undefined;
    return r ? r.t : null;
}

/** KP-E2's kill: the partial sell mined, the child killed at its first receipt read. Returns the landed hash. */
async function partialMinedThenKilled(sc: Scenario, file: string, label: string, bought: bigint): Promise<string> {
    const { child, runId } = await childOn(sc, file, label, TIER);
    const hold: HoldHandle = sc.node.hold('eth_getTransactionReceipt', { after: () => walletSells(sc).some((x) => x.mined) });
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    await untilReal(() => hold.parkedNow === 1, 60_000, 'the partial sell landing and the child reading its receipt', child);
    // AUD-TESTI-043: the lines written before the parked read can still be on their way here.
    await untilChildOp(child, 'exit.attempt.recorded');
    await untilChildOp(child, 'exit.partial.submitted');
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
    expect(hashesOf(must(a, 'a')).map((h) => h.hash)).toEqual([must(sales[0], 'sales[0]').hash]);
    expect(sellRows(sc)).toEqual([]);
    return must(sales[0], 'sales[0]').hash;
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
    await untilReal(
        () => hold.parkedNow === 1,
        60_000,
        point === 'receipt' ? 'the full sell landing and the child reading its receipt' : 'the child reading the post-sell balance',
        child,
    );
    // AUD-TESTI-043: the lines written before the parked read can still be on their way here (KP-E3's decoded line
    // is written just before the parked balance read).
    await untilChildOp(child, 'exit.attempt.recorded');
    await untilChildOp(child, 'exit.full.submitted');
    if (point === 'balance') await untilChildOp(child, 'exit.receipt.decoded');
    expect(childOp(child, 'exit.attempt.recorded')).toBe(true);
    expect(childOp(child, 'exit.full.submitted')).toBe(true);
    // KP-E3: the receipt was read and decoded, the sell row not written; KP-E4: not even the receipt read.
    expect(childOp(child, 'exit.receipt.decoded')).toBe(point === 'balance');
    await killChild(sc, child, runId);
    const landed = walletSells(sc).filter((x) => x.mined);
    expect(landed).toHaveLength(1);
    const [a] = attempts(sc);
    expect(a).toMatchObject({ kind: 'full', state: 'signed' });
    expect(hashesOf(must(a, 'a')).map((h) => h.hash)).toContain(must(landed[0], 'landed[0]').hash);
    expect(sellRows(sc)).toEqual([]);
    expect(buyRow(sc)?.status).toBe('pending');
    return must(landed[0], 'landed[0]').hash;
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
            // AUD-TESTI-043: the line written before the parked broadcast can still be on its way here.
            await untilChildOp(child, 'exit.attempt.recorded');
            expect(childOp(child, 'exit.attempt.recorded')).toBe(true);
            await killChild(sc, child, runId);
            // Nothing reached the chain: the held broadcast was answered with an error after the kill.
            expect(walletSells(sc)).toEqual([]);
            const [a] = attempts(sc);
            expect(a).toMatchObject({
                kind: 'partial',
                state: 'signed',
                trade_id: tradeId,
                amount_raw: ((bought * 25n) / 100n).toString(),
                tier_target: '["2"]',
            });
            expect(hashesOf(must(a, 'a'))).toHaveLength(1);
            expect(must(hashesOf(must(a, 'a'))[0], "hashesOf(must(a, 'a'))[0]").deadlineTs).toBeGreaterThan(Math.floor(realNowMs() / 1000));

            const fromSubmit = await restartAndResume(sc);
            // The window is open: left open, no partial sell while it is.
            expect(must(attempts(sc)[0], 'attempts(sc)[0]').state).toBe('signed');
            await stepUntilTrue(() => opLogged('exit.monitor.resumed'), { what: 'the restarted bot resuming the position', maxSteps: 20_000 });
            await stepFor(20_000);
            expect(walletSells(sc, fromSubmit)).toEqual([]);
            expect(opLogged('exit.partial.attempt-unresolved')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', sc.token.toLowerCase())).toBe(true);
            // The chain passes the window; the per-block re-check resolves it not-landed.
            for (let i = 0; i < 30 && must(attempts(sc)[0], 'attempts(sc)[0]').state === 'signed'; i++) {
                await stepFor(10_000, 50);
                sc.node.mine({ include: [] });
            }
            expect(must(attempts(sc)[0], 'attempts(sc)[0]').state).toBe('not-landed');
            expect(JSON.parse(must(attempts(sc)[0], 'attempts(sc)[0]').outcome_json ?? '{}')).toMatchObject({ reason: 'window-passed' });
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
                expect(JSON.parse(must(attempts(sc)[0], 'attempts(sc)[0]').outcome_json ?? '{}')).toMatchObject({ hash });
                expect(sellRows(sc)).toEqual([
                    {
                        action: 'partial_sell',
                        tx_hash: hash,
                        amount_in: ((bought * 25n) / 100n).toString(),
                        amount_out: wethPaidToWallet(sc, hash).toString(),
                        status: 'sold',
                        buy_trade_id: tradeId,
                    },
                ]);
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
            expect(must(attempts(sc)[0], 'attempts(sc)[0]').state).toBe('signed');
            expect(sellRows(sc)).toEqual([]);
            expect(walletSells(sc, fromSubmit)).toEqual([]);
            expect(opLogged('exit.partial.attempt-unresolved')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', sc.token.toLowerCase())).toBe(true);
            // The receipt appears: the per-block re-check records the tier once.
            await stepUntilTrue(() => must(attempts(sc)[0], 'attempts(sc)[0]').state !== 'signed', {
                what: 'the attempt resolving once its receipt appears',
                maxSteps: 20_000,
            });
            expect(lag.remaining).toBe(0);
            expect(must(attempts(sc)[0], 'attempts(sc)[0]').state).toBe('landed');
            await stepFor(30_000);
            expect(sellRows(sc)).toEqual([
                {
                    action: 'partial_sell',
                    tx_hash: hash,
                    amount_in: ((bought * 25n) / 100n).toString(),
                    amount_out: wethPaidToWallet(sc, hash).toString(),
                    status: 'sold',
                    buy_trade_id: tradeId,
                },
            ]);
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
                expect(sellRows(sc)).toMatchObject([
                    { action: 'sell', tx_hash: hash, amount_out: wethPaidToWallet(sc, hash).toString(), status: 'sold', buy_trade_id: tradeId },
                ]);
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
            expect(sellRows(sc)).toEqual([
                {
                    action: 'sell',
                    tx_hash: hash,
                    amount_in: expect.any(String) as unknown,
                    amount_out: wethPaidToWallet(sc, hash).toString(),
                    status: 'sold',
                    buy_trade_id: tradeId,
                },
            ]);
            expect(exitStateRow(sc, tradeId)).toBeUndefined();
        },
        CASE_TIMEOUT_MS,
    );
});

// ---------------------------------------------------------------------------------------------
// KP-E-takeover (plan 24-17 Task 10, AUD-EXIT-017; D-57, OD-17, OD-54): a routine public fallback sell of
// position U is held unmined at the routine ceiling (no 12.5% replacement fits under it), an anti-rug exit of
// position T takes its nonce over through the real src/anti-rug/exitTrigger.ts dispatch, the takeover is
// mined, and the bot is replaced at the first receipt read once the takeover is mined (before the live path
// resolves either attempt or writes T's sell row). After the restart, in the boot's order
// (reconcileExitAttempts, then resumeMultiChainMonitoring): U's routine attempt reads preempted-by-antirug
// with the takeover hash in its outcome, T's anti-rug attempt reads landed from its receipt, T is recorded
// sold once (one sell row, the landed takeover hash, linked to T's buy), and U is still pending and
// monitored with no failure recorded.
// Decision (24-17 slice 4, D-131): this kill point runs in process (restartGraph on the scenario's
// temp-file database: the module registry and every in-memory state are replaced, only the file and the
// chain survive), as 24-12's KP-takeover does (buyIntentKillPoints.test.ts, D-68 item 4): the takeover
// needs two held positions and an anti-rug dispatch inside the killed process, which
// fixtures/exitKillChild.ts (one position, the boot pass and the resume) does not run. The world is
// AUD-EXIT-009's (test/realpath/triage/AUD-TX-002.test.ts antirug-waits-behind-stuck-routine-fallback): T a
// base V3 position, U a second token on base's V2 DEX, public route (passthrough). FakeNode.hold has no
// per-hash filter, so the kill is at the first receipt read of any hash once the takeover is mined; the
// attempts and rows are read right after the restart, before the reconcile, so a live resolution before the
// kill would fail the case.
// ---------------------------------------------------------------------------------------------

/** base block time; PUBLIC_TX_WAIT_MS in test/.env.test (the settle's wait bound). */
const TK_BLOCK_MS = 2_000;
const TK_SETTLE_WAIT_MS = 60_000;
const TK_WINDOW_MS = 5 * 60_000;
const TK_V2_FOT_SELL_SELECTOR = id('swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)').slice(0, 10);
const TK_RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};

function tkSender(s: Submitted): string {
    return (s.tx.from ?? '').toLowerCase();
}

/**
 * Drive the chain one block per block time for `forMs` of fake time (or until `until`): each block includes
 * every accepted public transaction of the wallet whose nonce is still unused, except the `held` ones
 * (`holdIf` adds to them).
 */
async function tkDrive(sc: Scenario, opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean }): Promise<boolean> {
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(TK_BLOCK_MS, 50);
        const include: string[] = [];
        const used = sc.node.minedCount(sc.wallet.address);
        for (const s of sc.node.submitted) {
            if (s.status !== 'accepted' || tkSender(s) !== wallet || s.tx.nonce < used) continue;
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
            if (s.route === 'public' && !opts.held.has(s.hash)) include.push(s.hash);
        }
        sc.node.mine({ include });
    }
    return opts.until?.() ?? false;
}

/** T: a held, armed base V3 position on a temp-file database (its sell side installed), the routine ceiling at 0.011 gwei. */
async function tkHeldT(): Promise<{ sc: Scenario<'v3'>; tradeId: number; bought: bigint }> {
    const sc = await createScenario({
        chain: 'base',
        dexType: 'v3',
        db: { file: createTempDbFile() },
        overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true', BASE_MAX_GAS_PRICE_GWEI: '0.011' },
    });
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // T's approve-at-buy (plan 24-16 Task 4, AUD-EXIT-004) is mined below, so T's anti-rug exit sells at once:
    // the transaction it signs on the stuck nonce is T's sell (an approval is not an exit sell and has no
    // exit attempt, D-121).
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`tkHeldT: no pending buy row for T (${JSON.stringify(row)})`);
    const bought = v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
    installSellPath(sc, { bought });
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await tkDrive(sc, { forMs: 60_000, held: new Set(), until: () => tkApproveAtBuySettled(row.id) });
    if (!tkApproveAtBuySettled(row.id)) throw new Error("tkHeldT: T's approve-at-buy did not settle");
    return { sc, tradeId: row.id, bought };
}

/** The position's approve-at-buy ended (src/bot.ts approveAtBuy and its containment). */
function tkApproveAtBuyEnded(tradeId: number): boolean {
    return recordedLogs().some(
        (l) => ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'].includes(String(l.obj?.op)) && l.obj?.tradeId === tradeId,
    );
}

/** The position's approve-at-buy settled (its approval mined). */
function tkApproveAtBuySettled(tradeId: number): boolean {
    return recordedLogs().some((l) => l.obj?.op === 'approval.at-buy.settled' && l.obj?.tradeId === tradeId);
}

function tkBuyRowOf(sc: Scenario, token: string): { id: number; status: string } | undefined {
    return sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(token.toLowerCase()) as
        { id: number; status: string } | undefined;
}

/** U: a second token launched on base's V2 DEX, sniped, mined and armed (its approve-at-buy ended). */
async function tkHeldU(sc: Scenario<'v3'>): Promise<{ u: SecondV2Launch; tradeId: number }> {
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await tkDrive(sc, { forMs: 31_000, held: new Set() });
    const wallet = sc.wallet.address.toLowerCase();
    const from = sc.node.submitted.length;
    const uBuys = (): Submitted[] =>
        sc.node.submitted.slice(from).filter((s) => tkSender(s) === wallet && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
    sc.node.setRead(u.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await u.fire();
    await stepUntilTrue(() => uBuys().length === 1, { what: 'the bot sending its snipe buy of U', maxSteps: 20_000 });
    await tkDrive(sc, {
        forMs: 90_000,
        held: new Set(),
        until: () =>
            tkBuyRowOf(sc, u.token) !== undefined &&
            subscribedTo(sc, u.pair) &&
            opEntries('exit.monitor.started').length >= 2 &&
            tkApproveAtBuyEnded(must(tkBuyRowOf(sc, u.token), 'tkBuyRowOf(sc, u.token)').id),
    });
    const row = tkBuyRowOf(sc, u.token);
    if (!row || row.status !== 'pending' || !subscribedTo(sc, u.pair)) throw new Error(`tkHeldU: U not bought and armed (${JSON.stringify(row)})`);
    return { u, tradeId: row.id };
}

/**
 * U's routine (stop-loss) exit driven to its public fallback sell, held unmined: U's router refuses the
 * private sell at its pre-send simulation (the private V2 builder signs a now + 60 s deadline, the public
 * fallback now + 600 s), so the exit goes to the public fallback.
 */
async function tkRoutineFallbackOfU(
    sc: Scenario<'v3'>,
    u: SecondV2Launch,
    uTradeId: number,
): Promise<{ fallback: Submitted; held: Set<string>; result(): boolean | 'threw' | undefined }> {
    sc.node.setRead(u.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', ({ args }) =>
        (args[4] as bigint) <= BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x',
    );
    const wallet = sc.wallet.address.toLowerCase();
    const from = sc.node.submitted.length;
    let result: boolean | 'threw' | undefined;
    sc.graph.exitEngine.executeFullSell(sc.ctx, u.dex, u.token, null, 'stop-loss', { kind: 'trade', tradeId: uTradeId }, 'KP-E-takeover routine fallback').then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    const fallbackOf = (): Submitted | undefined =>
        sc.node.submitted
            .slice(from)
            .find(
                (s) =>
                    tkSender(s) === wallet &&
                    s.route === 'public' &&
                    s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase() &&
                    s.tx.data.startsWith(TK_V2_FOT_SELL_SELECTOR),
            );
    const held = new Set<string>();
    await tkDrive(sc, { forMs: 120_000, held, until: () => fallbackOf() !== undefined || result !== undefined, holdIf: (s) => s === fallbackOf() });
    const fallback = fallbackOf();
    if (!fallback) throw new Error(`tkRoutineFallbackOfU: no public fallback sell of U (exit result ${String(result)})`);
    held.add(fallback.hash);
    expect(sc.node.minedCount(sc.wallet.address)).toBe(fallback.tx.nonce);
    return { fallback, held, result: () => result };
}

function tkSellRowsOf(
    sc: Scenario,
    token: string,
): Array<{ action: string; tx_hash: string | null; amount_out: string | null; status: string; buy_trade_id: number | null }> {
    return sc.graph.db
        .prepare("SELECT action, tx_hash, amount_out, status, buy_trade_id FROM trades WHERE token = ? AND action IN ('sell', 'partial_sell') ORDER BY id")
        .all(token.toLowerCase()) as Array<{ action: string; tx_hash: string | null; amount_out: string | null; status: string; buy_trade_id: number | null }>;
}

function tkExitStateOf(sc: Scenario, tradeId: number): { exit_status: string | null; exit_failure_count: number | null } | undefined {
    return sc.graph.db.prepare('SELECT exit_status, exit_failure_count FROM exit_state WHERE trade_id = ?').get(tradeId) as
        { exit_status: string | null; exit_failure_count: number | null } | undefined;
}

type TkHash = { hash: string; nonce: number; takeover?: { by: string }; contested?: true };

describe('KP-E-takeover (D-57): a routine exit attempt whose nonce an anti-rug exit took over, killed before either attempt resolves', () => {
    it(
        'KP-E-takeover: after the restart the routine attempt reads preempted-by-antirug, the anti-rug attempt reads landed from its receipt, U is still pending and monitored with no failure recorded, and T is recorded sold once',
        async () => {
            const { sc, tradeId: tTradeId } = await tkHeldT();
            const { u, tradeId: uTradeId } = await tkHeldU(sc);
            const r = await tkRoutineFallbackOfU(sc, u, uTradeId);
            // Setup facts: the fallback sell bids exactly the routine ceiling, and its wait bound elapses unmined.
            expect(r.fallback.tx.maxFeePerGas).toBe(11_000_000n);
            await tkDrive(sc, { forMs: TK_SETTLE_WAIT_MS + 6_000, held: r.held });
            const stuckNonce = r.fallback.tx.nonce;
            expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
            const routineAttempt = (): AttemptRow | undefined =>
                attempts(sc).find((a) => a.trade_id === uTradeId && hashesOf(a).some((h) => h.hash === r.fallback.hash));
            expect(routineAttempt()).toMatchObject({ kind: 'fallback', state: 'signed', nonce: stuckNonce });

            const wallet = sc.wallet.address.toLowerCase();
            const tTargets = new Set([sc.token.toLowerCase(), sc.dex.swapRouterAddress.toLowerCase()]);
            const takeoverOf = (): Submitted | undefined =>
                sc.node.submitted.find((s) => tkSender(s) === wallet && tTargets.has((s.tx.to ?? '').toLowerCase()) && s.tx.nonce === stuckNonce);
            // The kill point: the first receipt read once the takeover is mined.
            const hold: HoldHandle = sc.node.hold('eth_getTransactionReceipt', {
                after: () => {
                    const t = takeoverOf();
                    return t !== undefined && sc.node.isMined(t.hash);
                },
            });
            const { triggerAntiRugExit } = await import('../../src/anti-rug/exitTrigger.ts');
            void triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: tTradeId }, TK_RUG).catch(() => undefined);
            await tkDrive(sc, { forMs: TK_WINDOW_MS, held: r.held, until: () => hold.parkedNow > 0 });
            expect(hold.parkedNow).toBeGreaterThan(0);
            const takeover = must(takeoverOf(), 'takeoverOf()');
            expect(sc.node.statusOf(takeover.hash)).toBe('mined');
            // The takeover is T's sell (not an approval): it called T's swap router.
            expect(takeover.tx.to?.toLowerCase()).toBe(sc.dex.swapRouterAddress.toLowerCase());

            await restartGraph(sc);
            // What the kill left, read before the reconcile: the routine attempt holds the takeover hash tagged
            // takeover (durable before broadcast), the anti-rug attempt holds it as its own with the stuck
            // fallback hash tagged contested; neither is resolved, T has no sell row, both buy rows are pending.
            const uBefore = must(routineAttempt(), 'routineAttempt()');
            expect(uBefore.state).toBe('signed');
            expect((JSON.parse(uBefore.signed_hashes) as TkHash[]).filter((h) => h.takeover).map((h) => h.hash)).toEqual([takeover.hash]);
            const takerAttempt = (): AttemptRow | undefined =>
                attempts(sc).find((a) => a.trade_id === tTradeId && hashesOf(a).some((h) => h.hash === takeover.hash));
            const tBefore = must(takerAttempt(), 'takerAttempt()');
            expect(tBefore).toMatchObject({ trade_id: tTradeId, state: 'signed' });
            const tHashes = JSON.parse(tBefore.signed_hashes) as TkHash[];
            expect(tHashes.filter((h) => h.contested).map((h) => h.hash)).toContain(r.fallback.hash);
            expect(tHashes.find((h) => h.hash === takeover.hash)?.contested).toBeUndefined();
            expect(tkSellRowsOf(sc, sc.token)).toEqual([]);
            expect(tkBuyRowOf(sc, sc.token)?.status).toBe('pending');
            expect(tkBuyRowOf(sc, u.token)?.status).toBe('pending');
            const failuresBefore = tkExitStateOf(sc, uTradeId)?.exit_failure_count ?? 0;

            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            // The routine attempt: preempted-by-antirug, the takeover hash in its outcome.
            const uAfter = must(routineAttempt(), 'routineAttempt()');
            expect(uAfter.state).toBe('preempted-by-antirug');
            expect(JSON.parse(uAfter.outcome_json ?? '{}')).toMatchObject({ takeoverHash: takeover.hash });
            // The anti-rug attempt: landed from its receipt; T recorded sold once, from chain truth.
            const tAfter = must(takerAttempt(), 'takerAttempt()');
            expect(tAfter.state).toBe('landed');
            expect(JSON.parse(tAfter.outcome_json ?? '{}')).toMatchObject({ hash: takeover.hash });
            expect(tkSellRowsOf(sc, sc.token)).toEqual([
                { action: 'sell', tx_hash: takeover.hash, amount_out: wethPaidToWallet(sc, takeover.hash).toString(), status: 'sold', buy_trade_id: tTradeId },
            ]);
            expect(tkBuyRowOf(sc, sc.token)?.status).toBe('sold');
            expect(tkSellRowsOf(sc, u.token)).toEqual([]);

            const fromSubmit = sc.node.submitted.length;
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepUntilTrue(() => sc.graph.exitManager.hasExitMonitorTimer('base', u.token, `trade:${uTradeId}`), {
                what: 'the restarted bot resuming U',
                maxSteps: 20_000,
            });
            await tkDrive(sc, { forMs: 20_000, held: new Set() });
            // U: still pending and monitored, no failure recorded (not exit_failed_held, count unchanged).
            expect(tkBuyRowOf(sc, u.token)?.status).toBe('pending');
            expect(tkExitStateOf(sc, uTradeId)).toMatchObject({ exit_status: null, exit_failure_count: failuresBefore });
            expect(sc.graph.exitManager.hasExitMonitorTimer('base', u.token, `trade:${uTradeId}`)).toBe(true);
            // T: sold once (no second sell row, nothing sent after the restart).
            expect(tkSellRowsOf(sc, sc.token)).toHaveLength(1);
            expect(sc.node.submitted.slice(fromSubmit).filter((s) => tkSender(s) === wallet)).toEqual([]);
            expect(attempts(sc).filter((a) => a.state === 'signed')).toEqual([]);
        },
        CASE_TIMEOUT_MS,
    );
});
