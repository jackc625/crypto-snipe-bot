// test/realpath/triage/AUD-EXIT-017.test.ts
// Phase 24 plan 24-03 Task 11 (R3, AC-16; card OD-42 / D-36): AUD-EXIT-017, exit bookkeeping is
// not crash-consistent: a partial tier can be re-sold after a crash, a sold position is resumed as
// failed, and a sold row is written before the still-held check.
//
// The sites (re-read at HEAD): src/exitEngine.ts executePartialSell lands the sell
// (sendTxWithRetry), logs exit.partial.executed, awaits decodeReceipt (an RPC read), then inserts
// the partial_sell row and only then marks and persists the tiers (upsertExitState).
// executeFullSell, once its sell landed, awaits decodeReceipt, inserts the sell row with status
// 'sold', and only then reads the post-sell balance and tears down (teardownGenuineClose: the buy
// row 'sold', exit_state deleted, four separate statements). src/bot.ts resumeMultiChainMonitoring
// marks a resumed buy row 'failed' when the wallet's balance of its token is 0.
//
// The two crash claims are each proven with a REAL process death at the named point: the bot runs
// as a railed child process (fixtures/AUD-EXIT-017-exitChild.ts: the real resume, then its real
// 5 s exit poll on real time) on the parent's temp-file database and on the parent's simulated
// chain served on real loopback ports (serveLoopback). The parent moves the pool so an exit fires
// in the child, HOLDS one RPC call at the named point (FakeNode.hold; one held read stalls the
// child's provider, AUD-TX-028, which does not matter once it is killed), checks the child's own log
// lines that mark how far the exit got, and kills the child there (killProcessTree, taskkill /F /T
// on Windows). The named point is the child's first receipt read of its own sell, made right after
// the chain mined it (every public send is mined at once with its three confirmations): the sale
// has landed on chain and the bot has not yet learned it. A later read cannot be the point: the
// receipt read of decodeReceipt and the post-sell balance read come within ethers' 250 ms
// identical-request cache of earlier reads, so they may never reach the node (23-05 contract). Then the bot restarts in this process on the same database and the same chain
// (restartGraph) and runs the real resume. The chain is base (public route, passthrough): the
// loopback ports carry JSON-RPC only, so no relay, and every public send is mined at once with three
// confirmations (FakeNode.autoMine), as tx.wait(3) needs; a base V3 position is used because a base
// V2 buy cannot pass the V2 lock check today (AUD-BUY-016).
//   - partial-tier-resold-after-crash: PARTIAL_SELL_TARGETS 2x:25; another wallet's buy lifts the
//     price about 2.25x and the child's 2x tier sells a quarter (lands, three confirmations).
//     Killed at the named point: after exit.partial.submitted and the send, before
//     exit.partial.executed, the partial_sell row and the tier are saved. Correct after the restart: the tier is
//     not sold again. Today: the restarted bot resumes the position with no tier completed and,
//     the price still above 2x, sells the same tier again.
//   - sold-position-resumed-as-failed: another wallet dumps 30 percent of the pool's tokens and the
//     child's stop-loss sells the whole position (lands). Killed at the named point: after
//     exit.full.submitted and the send, before exit.full.executed, the sell row and teardown. Correct after
//     the restart (made stricter by ruling D-65, before plan 24-09's AUD-DB-003 fix): the position is
//     recorded sold AND the landed sale is recorded from the chain, a sell row carrying the landed
//     sell's transaction hash and its real proceeds (the WETH the sale paid the wallet, read from the
//     sale's own receipt log on the chain), not a zero-proceeds placeholder. Today: the resume reads a
//     zero balance and marks the buy row 'failed'; after 24-09's zero-balance close it records the
//     position 'sold' with a placeholder sell row of zero proceeds and no hash. Either way no sell row
//     records the landed sale, so the claim reproduces until D-36's chain-truth records (24-17).
// The third claim is not a crash: sold-row-before-still-held-check runs in this process on ETH V2.
// The stop-loss reads the wallet's balance, and before its private sell lands another holder's real
// ERC-20 transfer (fixtures/AUD-API-001-dashboard-sell.ts incomingHolder) gives the wallet more of
// the token, so after the sell the wallet still holds them (well above dust). Correct: the trade is
// not recorded 'sold' while the position is still held. Today: the sell row is inserted 'sold'
// before the balance check, which then keeps the position monitored as exit_failed_held.
//
// Fixed by plan 24-17 Task 10 (OD-42, D-36): every exit transaction has a durable identity before it is
// broadcast (exit_attempts, schema 15), a landed sale's record is written in one transaction with its
// attempt's resolution keyed by the transaction hash, the boot reconciles every unresolved attempt from chain
// truth before the resume (reconcileExitAttempts), and a full sell's row is written after the still-held
// check (a sell that left the position held is recorded as the partial sale it was). The restarts below run
// the boot's order: reconcileExitAttempts, then resumeMultiChainMonitoring. Each claim is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Transaction, id } from 'ethers';
import { harnessState, type HoldHandle } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { serveLoopback, type RailedChild } from '../harness/loopback.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { killProcessTree, spawnRailedChildAsync } from '../../rails/spawnRailedChild.ts';
import { expectRailedLoopbackOnly, newCaseId } from './fixtures/crashRun.ts';
import { driveChain, heldPosition, incomingHolder } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, foreignTrade, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

// Real timers, captured when this module loads (before any scenario installs the fake clock): the
// child runs on real time and the parent waits for it on real time.
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
const REAL_DATE_NOW: () => number = Date.now;
const realNowMs = (): number => REAL_DATE_NOW();

const CHILD_FIXTURE = 'test/realpath/triage/fixtures/AUD-EXIT-017-exitChild.ts';
const CHILD_TIMEOUT_MS = 110_000;
const CRASH_TEST_TIMEOUT_MS = 180_000;

interface ExitChild {
    pid: number;
    out(): string;
    alive(): boolean;
    ended: Promise<{ status: number | null; signal: string | null }>;
    kill(): void;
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
        pid: must(child.pid, 'child.pid'),
        out: () => `${stdout}\n--- stderr ---\n${stderr}`,
        alive: () => running,
        ended,
        kill: () => {
            if (running && child.pid !== undefined) killProcessTree(child.pid);
        },
    };
}

/** The child logged a JSON line with this op (the real logger writes one JSON object per line). */
function childOp(c: ExitChild, op: string): boolean {
    return c
        .out()
        .split(/\r?\n/)
        .some((l) => l.includes(`"op":"${op}"`));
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
    // The child bot runs on real time and reads the position's stored timestamps (its urgency exit
    // counts from the buy's): this process's fixed clock is set to the real time before the buy, so
    // both processes see one timeline.
    vi.setSystemTime(realNowMs());
    sc.node.autoMine({ confirmations: 3 });
    await listen(sc);
    // Plan 24-12 (AUD-TX-002): the head before the buy is sent, the block the arming's backfill cursor reaches at least.
    const headBeforeBuy = sc.node.head;
    await sc.fireNewPool();
    await stepUntilTrue(() => sc.node.submitted.length >= 1, { what: 'the base V3 buy being sent', maxSteps: 20_000 });
    const buy = must(sc.node.submitted[0], 'buy');
    await stepUntilTrue(() => buyRow(sc) !== undefined && opLogged('exit.monitor.started'), {
        what: 'the base V3 buy recorded and its exit monitor started',
        maxSteps: 20_000,
    });
    await waitAntiRugArmed(sc, { cursorAtLeast: headBeforeBuy });
    const bought = v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier'));
    installSellPath(sc, { bought });
    const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
    expect(exitStateRow(sc, tradeId)).toBeDefined();
    // This bot process stops (its graph is stopped as a killed process's would be); the restarted
    // graph is left idle while the child is the bot.
    await restartGraph(sc);
    return { sc, file, bought, tradeId };
}

function childEnv(sc: Scenario, file: string, rpc: string, extra: Record<string, string>): Record<string, string> {
    return { DB_PATH: file, ENABLED_CHAINS: 'base', BASE_RPC_URL: rpc, BASE_WS_URL: '', BASE_HONEYPOT_CHECKER_ADDRESS: sc.checker, ...extra };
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

describe('AUD-EXIT-017: exit records are not crash-consistent', () => {
    it(
        'partial-tier-resold-after-crash: a bot killed after its partial sell landed and before the tier was saved sells the same tier again after the restart',
        async (ctx) => {
            const overrides = { PARTIAL_SELL_TARGETS: '2x:25' };
            const { sc, file, bought, tradeId } = await baseV3Position(overrides);
            const lb = await serveLoopback(sc.node);
            const runId = newCaseId('AUD-EXIT-017', 'partial');
            const child = startExitChild(childEnv(sc, file, lb.httpUrl, overrides), runId);
            await untilReal(
                () => childOp(child, 'exit.monitor.resumed') && child.out().includes('CHILD_RESUMED'),
                60_000,
                'the child resuming the exit monitor',
                child,
            );

            // The kill point: the child's first receipt read of its own landed sell.
            const hold: HoldHandle = sc.node.hold('eth_getTransactionReceipt', { after: () => walletSells(sc).some((x) => x.mined) });
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await untilReal(() => hold.parkedNow === 1, 60_000, 'the partial sell landing and the child reading its receipt', child);
            // The child's own markers: the partial sell was submitted and sent, not yet confirmed.
            expect(childOp(child, 'exit.partial.submitted')).toBe(true);
            expect(child.out()).toContain('TX sent (passthrough)');
            expect(childOp(child, 'exit.partial.executed')).toBe(false);
            child.kill();
            const end = await child.ended;
            expect(end.status === 0 && end.signal === null, 'the child was killed, not ended by itself').toBe(false);
            hold.release();
            expect(child.out()).not.toContain('CHILD_NOT_KILLED');
            const firstSale = walletSells(sc);
            expect(firstSale).toHaveLength(1);
            expect(must(firstSale[0], 'firstSale[0]').amountIn).toBe((bought * 25n) / 100n);
            expectRailedLoopbackOnly(runId);
            // What the crash left in the database: no partial_sell row, no tier completed.
            expect(sc.graph.db.prepare("SELECT count(*) AS n FROM trades WHERE action = 'partial_sell'").get()).toEqual({ n: 0 });

            // The restart, in this process, on the same database and chain, in the boot's order (the exit-attempt
            // pass, then the resume); the price is still above 2x.
            await restartGraph(sc);
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            const fromSubmit = sc.node.submitted.length;
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepUntilTrue(() => opLogged('exit.monitor.resumed'), { what: 'the restarted bot resuming the position', maxSteps: 20_000 });
            await stepFor(30_000);
            const resold = walletSells(sc, fromSubmit).filter((x) => x.amountIn === (bought * 25n) / 100n);

            // closes-finding: AUD-EXIT-017
            fixedBug(ctx, 'AUD-EXIT-017', {
                claim: 'partial-tier-resold-after-crash',
                correct: { tierSoldAgainAfterRestart: false },
                actual: { tierSoldAgainAfterRestart: resold.length > 0 },
            });
            // How it behaves now: the landed partial sale is recorded once from the chain (its row with the landed
            // hash) and its tier completed by target; the position stays held and monitored.
            expect(sc.graph.db.prepare("SELECT tx_hash, amount_in FROM trades WHERE action = 'partial_sell'").all()).toEqual([
                { tx_hash: must(firstSale[0], 'firstSale[0]').hash, amount_in: ((bought * 25n) / 100n).toString() },
            ]);
            expect(exitStateRow(sc, tradeId)).toBeDefined();
            expect(
                (sc.graph.db.prepare('SELECT partial_tiers_completed_targets AS t FROM exit_state WHERE trade_id = ?').get(tradeId) as { t: string }).t,
            ).toBe('["2"]');
            expect(walletSells(sc, fromSubmit)).toEqual([]);
        },
        CRASH_TEST_TIMEOUT_MS,
    );

    it(
        'sold-position-resumed-as-failed: a bot killed after its full sell landed and before teardown is resumed as a failed buy',
        async (ctx) => {
            const { sc, file, tradeId } = await baseV3Position({});
            const lb = await serveLoopback(sc.node);
            const runId = newCaseId('AUD-EXIT-017', 'full');
            const child = startExitChild(childEnv(sc, file, lb.httpUrl, {}), runId);
            await untilReal(
                () => childOp(child, 'exit.monitor.resumed') && child.out().includes('CHILD_RESUMED'),
                60_000,
                'the child resuming the exit monitor',
                child,
            );

            // The kill point: the child's first receipt read of its own landed sell.
            const hold: HoldHandle = sc.node.hold('eth_getTransactionReceipt', { after: () => walletSells(sc).some((x) => x.mined) });
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await untilReal(() => hold.parkedNow === 1, 60_000, 'the full sell landing and the child reading its receipt', child);
            // The child's own markers: the full sell was submitted and sent, not yet confirmed.
            expect(childOp(child, 'exit.full.submitted')).toBe(true);
            expect(child.out()).toContain('TX sent (passthrough)');
            expect(childOp(child, 'exit.full.executed')).toBe(false);
            child.kill();
            const end = await child.ended;
            expect(end.status === 0 && end.signal === null, 'the child was killed, not ended by itself').toBe(false);
            hold.release();
            expect(child.out()).not.toContain('CHILD_NOT_KILLED');
            expectRailedLoopbackOnly(runId);
            // What the crash left: the sale landed, no sell row, the buy row still 'pending', its exit_state still there.
            const landedSales = walletSells(sc).filter((x) => x.mined);
            expect(landedSales).toHaveLength(1);
            expect(sc.graph.db.prepare("SELECT count(*) AS n FROM trades WHERE action = 'sell'").get()).toEqual({ n: 0 });
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStateRow(sc, tradeId)).toBeDefined();
            // The chain's record of the landed sale: its hash and the WETH its receipt paid the wallet.
            const landedHash = must(landedSales[0], 'landedSales[0]').hash;
            const landedProceeds = wethPaidToWallet(sc, landedHash);
            expect(landedProceeds).toBeGreaterThan(0n);

            await restartGraph(sc);
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepFor(10_000);
            const sellRows = sc.graph.db
                .prepare("SELECT tx_hash, amount_out FROM trades WHERE token = ? AND action = 'sell'")
                .all(sc.token.toLowerCase()) as Array<{ tx_hash: string | null; amount_out: string | null }>;
            const landedSaleRecorded = sellRows.some(
                (r) => (r.tx_hash ?? '').toLowerCase() === landedHash.toLowerCase() && r.amount_out === landedProceeds.toString(),
            );

            // D-65 (stricter correct, 2026-11-16): sold AND the landed sale recorded from the chain.
            // closes-finding: AUD-EXIT-017
            fixedBug(ctx, 'AUD-EXIT-017', {
                claim: 'sold-position-resumed-as-failed',
                correct: { recordedSoldWithLandedSaleFromChain: true },
                actual: { recordedSoldWithLandedSaleFromChain: buyRow(sc)?.status === 'sold' && landedSaleRecorded },
            });
            // How it behaves now: one sell row, the landed one (no zero-proceeds placeholder beside it).
            expect(sellRows).toHaveLength(1);
        },
        CRASH_TEST_TIMEOUT_MS,
    );

    it(
        'sold-row-before-still-held-check: a full sell that leaves the position still held is recorded as a sold sell row before the balance check',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const holder = incomingHolder(sc, { bought: pos.bought, holding: pos.bought * 10n });
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            // Once the private sell is sent, another holder's transfer gives the wallet more tokens.
            // (The approve before it is mined in the next block, as the network would.)
            await driveChain(sc, {
                mode: 'miss',
                until: () => node.submitted.some((s) => s.route === 'bundle' && decodeSellRaw(s.raw, sellRouterOf(sc), sc.token) !== null),
                what: 'the stop-loss sending its private sell',
            });
            const t = await holder.send(pos.bought / 10n);
            node.mine({ include: [t.hash], logs: [t.log] });
            // Plan 24-27 (AUD-EXIT-036, WR-11): a landed sale that leaves the position held is not a failed exit; its
            // uncounted outcome is logged instead of exit.failed.held.
            const stillHeld = (): boolean => opEntries('exit.nonclosing.uncounted').some((o) => o.why === 'still-held-after-sell');
            await driveChain(sc, { mode: 'land', until: stillHeld, what: 'the sell landing with the position still held' });
            const sell = sc.graph.db.prepare("SELECT status, amount_in FROM trades WHERE token = ? AND action = 'sell'").get(sc.token.toLowerCase()) as
                { status: string; amount_in: string } | undefined;
            // The setup's facts: the sale landed and the wallet still holds the transferred tokens.
            const landed = node.submitted.filter(
                (s) => s.route === 'bundle' && node.succeeded(s.hash) && decodeSellRaw(s.raw, sellRouterOf(sc), sc.token) !== null,
            );
            expect(landed).toHaveLength(1);
            expect(
                must(decodeSellRaw(must(landed[0], 'landed[0]').raw, sellRouterOf(sc), sc.token), 'decodeSellRaw(landed[0].raw, sellRouterOf(sc), sc.token)')
                    .amountIn,
            ).toBe(pos.bought);
            expect(Transaction.from(must(landed[0], 'landed[0]').raw).from).toBe(sc.wallet.address);

            // closes-finding: AUD-EXIT-017
            fixedBug(ctx, 'AUD-EXIT-017', {
                claim: 'sold-row-before-still-held-check',
                correct: { stillHeldPositionRecordedSold: false },
                actual: { stillHeldPositionRecordedSold: sell?.status === 'sold' },
            });
            // How it behaves now: the row is written after the balance check and records the partial sale it was.
            expect(sell).toBeUndefined();
            expect(
                sc.graph.db.prepare("SELECT status, amount_in, tx_hash FROM trades WHERE token = ? AND action = 'partial_sell'").all(sc.token.toLowerCase()),
            ).toEqual([{ status: 'sold', amount_in: pos.bought.toString(), tx_hash: must(landed[0], 'landed[0]').hash }]);
            expect(buyRow(sc)?.status).toBe('pending');
            // Not a failed exit (plan 24-27, AUD-EXIT-036): no exit_failed_held marker, no count.
            expect(sc.graph.db.prepare('SELECT exit_status, exit_failure_count FROM exit_state WHERE trade_id = ?').get(pos.tradeId)).toEqual({
                exit_status: null,
                exit_failure_count: 0,
            });
            // Let the next poll sell the rest, so nothing is in flight at teardown. Since plan 24-05
            // (AUD-EXIT-020, OD-42, D-36) the exit_state row is deleted only once that sell is final at the
            // confirmation depth, so the chain then goes on (two blocks, 12 s apart).
            await driveChain(sc, {
                mode: 'land',
                until: () => opLogged('exit.full.close-pending') || exitStateRow(sc, pos.tradeId) === undefined,
                what: 'the rest being sold and the position closing',
            });
            for (let i = 0; i < 2; i++) {
                await stepFor(12_000, 50);
                sc.node.mine({ include: [] });
            }
            await stepUntilTrue(() => exitStateRow(sc, pos.tradeId) === undefined, {
                what: 'the close becoming final at the confirmation depth',
                maxSteps: 20_000,
            });
        },
    );
});
