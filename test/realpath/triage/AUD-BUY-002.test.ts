// test/realpath/triage/AUD-BUY-002.test.ts
// Phase 23 plan 23-05 Task 1 (AUDIT-02, RC-01): AUD-BUY-002, a buy that has landed recorded as a
// failed or missing trade. One file for the root cause (D-10): one catch in the snipe handler
// (src/bot.ts handleNewPairForChain, the catch after submitBuyTx) treats every error after the
// buy was submitted as a clean zero-spend failure.
//
// Proven here on the real path (a real PairCreated through the real listener, detection, safety
// and buy; real ethers signs the Flashbots bundle; the simulated node and relay answer; the real
// migrated SQLite database records it):
//   A. sub_claim 1 (confirmed by Phase 22 reading, now proven): a balanceOf error after the buy
//      mined flips the trades row to failed, no exit monitor starts, the operator is told
//      "TX failed" (claim balanceof-error-flips-landed-buy-to-failed), and after a restart the
//      position is not in the resume set (claim failed-row-not-resumed-after-restart). The read
//      keeps failing for a 30 s decision window after the buy mined (review CR-07): a one-shot
//      fault let a fix that retries the read once read "looks fixed" while two failed reads still
//      marked a landed buy failed. A fix that keeps retrying until the node answers (after the
//      window) and then arms the position reads "looks fixed". Plan 24-10 Task 4 (review
//      L60@0b6e6a0, 24-02 Task 3) split the two claims, which shared one test, into one test each
//      (the shared setup in balanceFaultBuy, every assertion kept), and drives the same fault
//      through the V3 handler (claim v3-balanceof-error-flips-landed-buy-to-failed).
//   B. sub_claim 3 (a Phase 22 candidate, now proven): attempt 0 of the bundle is accepted by
//      the relay and not included at its first target block, so `latest` does not move and
//      attempt 1 signs the SAME nonce with a higher fee. Attempt 0 then lands at a later block it
//      was still targeting. The bot reconciles only attempt 1's hash, reads "landed-not-ours" and
//      records nothing (claim earlier-attempt-lands-no-trade-row).
//   C. sub_claim 4 (a Phase 22 candidate, now proven): the relay refuses a later block of the
//      multi-block fanout after the bundle for the first block was already sent; the strategy
//      throws, the bot records nothing, and the bundle it already sent lands (claim
//      fanout-error-after-send-no-trade-row).
//   D. sub_claim 2 (plan 24-10 Task 4): a real SQLite write error after the buy landed. No seam and
//      no mock: the test installs a trigger on the graph's own temp database after boot
//      (CREATE TRIGGER csb_fault_trades BEFORE INSERT ON trades ... RAISE(ABORT, 'injected write
//      fault')). Transient (dropped as soon as the first failure is logged): claims
//      v2-db-write-error-after-landing and v3-db-write-error-after-landing. Persistent (installed
//      for the whole case; review L243@0b6e6a0): v2-db-write-error-persistent (the position must be
//      armed under its intent identity while every trades insert fails, then rebound to its trade
//      row once the fault is gone), v2-db-write-error-persistent-rug-sells (live anti-rug, the
//      23-10 fixture's gates; an LP removal must fire one anti-rug sell evaluated against the
//      in-memory baseline), v2-db-write-error-persistent-stoploss-sells (a price fall past the
//      stop-loss must fire one routine sell) and v2-db-write-error-persistent-sold-before-row (the
//      routine sell lands and the position closes while no trades row exists; once the fault is
//      gone the closed records are written: one sold buy row, its linked sell row, no pending row,
//      the intent landed with reason closed-before-row and no longer counted).
//   E. late-landing-after-throw-resolved-failed (plan 24-10 Task 4): four bundle attempts each miss
//      their first target block, so the strategy throws "attempt budget exhausted" while the last
//      bundle is still inside its target blocks; it lands one block later. Correct: one tracked,
//      armed position.
//
// How the identity of a monitored position is read (plan 24-10 Task 4, PositionRef): the exit
// monitor's start line (op exit.monitor.started), the routine trigger line (exit.trigger.stop-loss)
// and the anti-rug dispatch line (antirug.exit.dispatch) name the position they act for. Today
// those lines carry tradeId only; a line with no `position` field reads as a trade identity, and no
// line at all reads as null (nothing armed).
//
// The history behind B and C is explicit (review concern 23-05 HIGH): `latest` counts mined
// transactions only (a relay acceptance moves no count, FakeNode #nonceAt), and every mine names
// the exact transaction it includes; node.history shows the competing hashes at one nonce.
//
// Not proven here, with their register status (not invented as passing):
//   - sub_claim 5, the V3 catch flipping a concurrent same-token handler's live row: confirmed
//     by Phase 22 reading; it is the double-buy race of AUD-BUY-004, triaged by its own plan.
//   - sub_claim 6, a stale balanceOf of 0 accepted as the original amount: candidate; needs a
//     lagging node answering 0 after the inclusion, not tested here.
//   - The remaining traces (mined-but-reverted, ceiling-hit with a still-pending public tx on
//     the passthrough route, trade-id lookup miss, a null entry price, upsertExitState throwing,
//     an anti-rug baseline failure) stay as Phase 22 recorded them.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, expect } from 'vitest';
import { Contract, Interface, Transaction, getAddress } from 'ethers';
import { harnessState, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, installSellPath, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { afterExitPoll, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { driveSlots } from '../scenarios/driver.ts';
import { must } from '../../helpers/must.ts';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);

/** A breaker threshold the one rug's dispatches cannot reach (AUD-ANTIRUG-003 counts each one). */
const ANTIRUG_BREAKER_TRIGGERS = 10;

/** The injected SQLite write fault's message (the trigger's RAISE text). */
const WRITE_FAULT = 'injected write fault';

function opLogged(op: string, from = 0): boolean {
    return recordedLogs()
        .slice(from)
        .some((l) => l.obj?.op === op);
}

function opEntries(op: string, from = 0): Array<Record<string, unknown>> {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

/** Start the real listener and wait for its factory subscription (PairCreated or PoolCreated). */
async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the factory' },
    );
}

/** Launch the scenario's pair (V2) or pool (V3) through the real listener. */
async function launch(sc: Scenario): Promise<{ block: number }> {
    return sc.dex.dexType === 'v2' ? sc.fireNewPair() : sc.fireNewPool();
}

interface TradeRow {
    id: number;
    status: string;
    action: string;
    tx_hash: string;
}

function tradeRows(sc: Scenario): TradeRow[] {
    return sc.graph.db
        .prepare('SELECT id, status, action, tx_hash FROM trades WHERE token = ? AND chain = ?')
        .all(sc.token.toLowerCase(), sc.chain) as TradeRow[];
}

/** The alert text the bot sends to say the buy failed, if it sent one after the buy-sent alert (V2 or V3). */
function failAlertAfterBuySent(): string | null {
    const alerts = recordedAlerts();
    const sent = alerts.findIndex((a) => /^\*(V3 )?Buy TX sent via/.test(a.message));
    const after = sent >= 0 ? alerts.slice(sent + 1) : alerts;
    const failed = after.find((a) => /TX failed/.test(a.message));
    return failed ? failed.message : null;
}

/** Alerts since `from` whose text names the injected write fault. */
function writeFaultAlerts(from = 0): number {
    return recordedAlerts()
        .slice(from)
        .filter((a) => a.message.includes(WRITE_FAULT)).length;
}

/** True once any log line since `from` carries the injected write fault (its message or error). */
function writeFaultLogged(from = 0): boolean {
    return recordedLogs()
        .slice(from)
        .some((l) => {
            const o = l.obj as { err?: { message?: unknown }; reason?: unknown; error?: unknown } | undefined;
            return [l.msg, o?.err?.message, o?.reason, o?.error].some((v) => typeof v === 'string' && v.includes(WRITE_FAULT));
        });
}

/** The wallet's token balance, read through the bot's own provider (a real eth_call). */
async function heldTokens(sc: Scenario): Promise<bigint> {
    const token = new Contract(sc.token, ERC20, sc.ctx.httpProvider);
    return await stepUntil(token.getFunction('balanceOf')(sc.wallet.address) as Promise<bigint>);
}

function decodeBuy(sub: Submitted): { nonce: number; maxPriorityFeePerGas: bigint; amountOutMin: bigint; to: string } {
    const tx = Transaction.from(sub.raw);
    const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
    if (!call || call.name !== 'swapExactETHForTokens') throw new Error(`decodeBuy: ${sub.hash} is not swapExactETHForTokens`);
    return { nonce: tx.nonce, maxPriorityFeePerGas: tx.maxPriorityFeePerGas ?? 0n, amountOutMin: call.args[0] as bigint, to: getAddress(must(tx.to, 'tx.to')) };
}

/** The exit monitor timer and the anti-rug registration of the scenario's position. */
function armed(sc: Scenario): { monitorArmed: boolean; antiRugRegistered: boolean } {
    return {
        monitorArmed: sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token.toLowerCase()),
        antiRugRegistered: sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase()),
    };
}

/** The identity kind a log line names ('intent' or 'trade'), or null when there is no such line (see the header). */
function identityOf(entry: Record<string, unknown> | undefined): 'intent' | 'trade' | null {
    if (!entry) return null;
    const position = entry.position;
    if (typeof position === 'string') return position.startsWith('intent:') ? 'intent' : 'trade';
    return 'trade';
}

/** The last line of `op` since `from`. */
function lastOp(op: string, from = 0): Record<string, unknown> | undefined {
    const e = opEntries(op, from);
    return e.length ? e[e.length - 1] : undefined;
}

/** The scenario's buy intents (D-12, plan 24-10 Task 3). */
function intentRows(sc: Scenario): Array<{ id: number; state: string; resolution_reason: string | null; trade_id: number | null }> {
    return sc.graph.db
        .prepare('SELECT id, state, resolution_reason, trade_id FROM buy_intents WHERE token = ? AND chain = ? ORDER BY id')
        .all(sc.token.toLowerCase(), sc.chain) as Array<{
        id: number;
        state: string;
        resolution_reason: string | null;
        trade_id: number | null;
    }>;
}

/** The intent states the risk gate counts as an open buy (plan 24-10 Task 7: claimed, signed, held-receipt-pending). */
function intentCounted(sc: Scenario, id: number): boolean {
    return sc.graph.db.prepare("SELECT 1 FROM buy_intents WHERE id = ? AND state IN ('claimed', 'signed', 'held-receipt-pending')").get(id) !== undefined;
}

/** Install the real SQLite write fault on the graph's own database (see the header). */
function installTradesFault(sc: Scenario): void {
    sc.graph.db.exec(`CREATE TRIGGER csb_fault_trades BEFORE INSERT ON trades BEGIN SELECT RAISE(ABORT, '${WRITE_FAULT}'); END;`);
}

function dropTradesFault(sc: Scenario): void {
    sc.graph.db.exec('DROP TRIGGER IF EXISTS csb_fault_trades');
}

/** `n` empty blocks, one per 12 s slot. */
async function emptyBlocks(sc: Scenario, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await stepFor(12_000);
        sc.node.mine({ include: [] });
    }
}

/** How long the post-mine balanceOf read keeps failing after it first failed (virtual time). */
const BALANCE_FAULT_WINDOW_MS = 30_000;

interface BalanceFaultBuy {
    sc: Scenario;
    buy: Submitted;
    rows: TradeRow[];
    actual: { status: string; monitored: boolean; alertText: string | null };
}

/**
 * The shared setup of the balanceOf claims: the real snipe lands, then every balanceOf read of the
 * token for the wallet fails for the decision window (review concern 23-05 MEDIUM: the fault names
 * the token and is armed only once the buy is mined, so it cannot hit an earlier safety or quote
 * read; review CR-07: it persists for the window, so a retry against the same lagging node fails
 * too). The error is geth's own answer from a load-balanced node that has not seen the block yet.
 */
async function balanceFaultBuy(dexType: 'v2' | 'v3'): Promise<BalanceFaultBuy> {
    // A temp-file database, so the restart half reads the same file (plan 23-27).
    const sc = await createScenario({ chain: 'eth', dexType, db: { file: createTempDbFile() } });
    const { node } = sc;
    await listen(sc);
    const launched = await launch(sc);
    await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy bundle' });
    const buy = must(node.submitted[0], 'buy');
    expect(buy.route).toBe('bundle');
    if (dexType === 'v2') expect(decodeBuy(buy).to).toBe(getAddress(v2Dex(sc.dex).routerAddress));

    let decisionWindow = true;
    const balanceRead = node.failNext('eth_call', {
        selector: 'balanceOf(address)',
        to: sc.token,
        after: () => decisionWindow && node.isMined(buy.hash),
        times: 1_000,
        error: { code: -32000, message: 'header not found' },
    });

    await stepFor(12_000);
    expect(node.mine({ include: [buy.hash] })).toBe(launched.block + 1);
    expect(node.statusOf(buy.hash)).toBe('mined');
    await stepUntilTrue(() => balanceRead.fired >= 1, { what: 'the post-mine balanceOf read failing', maxSteps: 20_000 });
    await stepFor(BALANCE_FAULT_WINDOW_MS);
    decisionWindow = false;
    // The handler finishes: the catch sends its alert, or the monitor starts. Bounded rather than
    // required, so a fix that ends some other way (no alert, no monitor) is measured as the
    // failure changing instead of stalling here.
    await stepUntilOrFor(() => failAlertAfterBuySent() !== null || opLogged('exit.monitor.started'), 60_000);
    await stepFor(1_000);

    // Setup facts, true whether or not the bug is fixed: the fault fired, after the buy was
    // recorded and announced, and the tokens are held (the bot's own provider reads them).
    expect(balanceRead.fired).toBeGreaterThanOrEqual(1);
    expect(recordedAlerts().some((a) => /^\*(V3 )?Buy TX sent via flashbots\*/.test(a.message))).toBe(true);
    expect(await heldTokens(sc)).toBeGreaterThan(0n);
    const rows = tradeRows(sc);
    expect(rows).toHaveLength(1);
    expect(must(rows[0], 'rows[0]').tx_hash).toBe(buy.hash);
    // Monitored means a live exit-monitor timer in the bot's real registry (review WR-15): an
    // exit_state row alone protects nothing in the running process.
    const actual = {
        status: must(rows[0], 'rows[0]').status,
        monitored: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token),
        alertText: failAlertAfterBuySent(),
    };
    return { sc, buy, rows, actual };
}

/**
 * Counterpart of the old pin "the catch called that balanceOf error a clean fail" (plan 24-10 Task 4):
 * no fail-clean; the outcome routine names the same balanceOf error (real ethers names the call in
 * CALL_EXCEPTION) as a bookkeeping error of a landed, recorded buy.
 */
function expectBalanceOfBookkeepingError(sc: Scenario): void {
    expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
    const failClean = opEntries('buy.outcome.bookkeeping-error');
    expect(failClean).toHaveLength(1);
    const reason = String(must(failClean[0], 'failClean[0]').reason);
    expect(reason).toContain('code=CALL_EXCEPTION');
    expect(reason).toContain(`"data": "${ERC20.encodeFunctionData('balanceOf', [sc.wallet.address])}"`);
    expect(reason).toContain(`"to": "${getAddress(sc.token)}"`);
}

/** The real snipe with the trades write fault installed after boot; returns once the buy is mined. */
async function faultedBuy(
    dexType: 'v2' | 'v3',
    overrides?: Record<string, string>,
): Promise<{ sc: Scenario; buy: Submitted; fromLog: number; fromAlert: number }> {
    const sc = await createScenario({ chain: 'eth', dexType, db: { file: createTempDbFile() }, overrides });
    const { node } = sc;
    await listen(sc);
    installTradesFault(sc);
    const fromLog = recordedLogs().length;
    const fromAlert = recordedAlerts().length;
    const launched = await launch(sc);
    await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy bundle' });
    const buy = must(node.submitted[0], 'buy');
    await stepFor(12_000);
    expect(node.mine({ include: [buy.hash] })).toBe(launched.block + 1);
    await stepUntilTrue(() => writeFaultLogged(fromLog), { what: 'the trades insert failing on the injected write fault', maxSteps: 20_000 });
    return { sc, buy, fromLog, fromAlert };
}

/** The transient-fault claims: the trigger is dropped once the first failure is logged. */
async function transientWriteFault(dexType: 'v2' | 'v3'): Promise<{ sc: Scenario; buy: Submitted; actual: Record<string, unknown> }> {
    const { sc, buy, fromAlert } = await faultedBuy(dexType);
    dropTradesFault(sc);
    // Blocks keep coming; the handler (or a fix's per-block retry) finishes. Bounded rather than
    // required, so a fix that ends some other way is measured as the failure changing.
    await stepUntilOrFor(() => tradeRows(sc).length > 0 && armed(sc).antiRugRegistered, 5_000);
    await emptyBlocks(sc, 3);
    await stepUntilOrFor(() => tradeRows(sc).length > 0 && armed(sc).antiRugRegistered, 20_000);
    // Setup facts: the buy landed and the wallet holds the tokens.
    expect(sc.node.isMined(buy.hash)).toBe(true);
    expect(await heldTokens(sc)).toBeGreaterThan(0n);
    const rows = tradeRows(sc).filter((r) => r.action === 'buy');
    return {
        sc,
        buy,
        actual: { tradeRows: rows.length, tradeRowStatus: rows[0]?.status ?? null, ...armed(sc), writeErrorAlerts: writeFaultAlerts(fromAlert) },
    };
}

describe('AUD-BUY-002: a landed buy recorded as failed or not at all (RC-01)', () => {
    it('balanceof-error-flips-landed-buy-to-failed: balanceOf errors after the buy mined (a lagging node, 30 s) flip the row to failed, start no exit monitor and alert "TX failed"', async (ctx) => {
        const { sc, actual } = await balanceFaultBuy('v2');
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'balanceof-error-flips-landed-buy-to-failed',
            correct: { status: 'pending', monitored: true, alertText: null },
            actual,
        });
        expectBalanceOfBookkeepingError(sc);
    });

    it('failed-row-not-resumed-after-restart: after the balanceOf fault marked the landed buy failed, a restart does not resume the held position', async (ctx) => {
        const { sc, rows } = await balanceFaultBuy('v2');
        // After a restart the held position is not re-armed: the resume set (trades pending, or an
        // exit_failed_held exit_state row) is selected synchronously by resumeMultiChainMonitoring.
        const tradeId = must(rows[0], 'rows[0]').id;
        await restartGraph(sc);
        const statusAfterRestart = sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(tradeId);
        const fromLog = recordedLogs().length;
        const resumeErrors: unknown[] = [];
        sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
        const resumedAt = recordedLogs()
            .slice(fromLog)
            .filter((l) => l.msg === 'Resuming exit monitor for pending token' && l.obj?.tradeId === tradeId);
        await stepFor(5_000);
        expect(resumeErrors).toEqual([]);

        // The resume is read two ways, so a fix that resumes failed-but-held buys reads "looks fixed"
        // whichever line it logs (review WR-11): the resume selection's line, or the exit monitor's
        // own exit.monitor.resumed op.
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'failed-row-not-resumed-after-restart',
            correct: { resumedAfterRestart: true },
            actual: { resumedAfterRestart: resumedAt.length > 0 || opLogged('exit.monitor.resumed', fromLog) },
        });
        // Counterparts (old: the setup pin { status: 'failed' } before the marker, resumed false,
        // started false): the landed buy's row stayed open across the restart (checked after the
        // marker, so the proof's RED run fails on the label), and the resume re-arms the monitor from
        // its exit_state row (armed before the restart), so it logs exit.monitor.resumed, not a start.
        expect(statusAfterRestart).toEqual({ status: 'pending' });
        expect(opLogged('exit.monitor.resumed', fromLog)).toBe(true);
        expect(opLogged('exit.monitor.started', fromLog)).toBe(false);
    });

    it('v3-balanceof-error-flips-landed-buy-to-failed: through the V3 handler, balanceOf errors after the buy mined flip the row to failed, start no exit monitor and alert "V3 TX failed"', async (ctx) => {
        const { sc, actual } = await balanceFaultBuy('v3');
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'v3-balanceof-error-flips-landed-buy-to-failed',
            correct: { status: 'pending', monitored: true, alertText: null },
            actual,
        });
        expectBalanceOfBookkeepingError(sc);
    });

    it('earlier-attempt-lands-no-trade-row: attempt 0 is not included at its first target block, attempt 1 signs the same nonce, attempt 0 then lands and the bot records no trade', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        await listen(sc);
        const launched = await sc.fireNewPair();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting attempt 0' });
        const attempt0 = must(node.submitted[0], 'attempt0');
        const a0 = decodeBuy(attempt0);
        expect(attempt0.targetBlocks).toEqual([launched.block + 1, launched.block + 2, launched.block + 3]);

        // Attempt 0's first target block is mined without it: `latest` stays at its nonce.
        await stepFor(12_000);
        expect(node.mine({ include: [] })).toBe(launched.block + 1);
        expect(node.minedCount(wallet.address)).toBe(a0.nonce);
        // The bot's 45 s confirm window passes with no block, then attempt 1 signs at the same nonce.
        await stepUntilTrue(() => node.submitted.length === 2, { what: 'the bot submitting attempt 1', maxSteps: 20_000 });
        const attempt1 = must(node.submitted[1], 'attempt1');
        const a1 = decodeBuy(attempt1);
        expect(attempt1.hash).not.toBe(attempt0.hash);
        expect(a1.nonce).toBe(a0.nonce);
        expect(a1.maxPriorityFeePerGas).toBeGreaterThan(a0.maxPriorityFeePerGas);
        expect(opEntries('mev.reconcile.not-landed')).toHaveLength(1);

        // A builder includes attempt 0 at a block it was still targeting (it is still accepted).
        expect(attempt0.targetBlocks).toContain(launched.block + 2);
        expect(node.mine({ include: [attempt0.hash] })).toBe(launched.block + 2);
        await stepUntilTrue(() => failAlertAfterBuySent() !== null || tradeRows(sc).length > 0, {
            what: 'the snipe handler finishing after attempt 0 landed',
            maxSteps: 20_000,
        });
        await stepFor(1_000);

        // node.history: both hashes accepted at one nonce, attempt 0 mined, attempt 1 dropped by it.
        const atNonce = node.history.filter((e) => e.from.toLowerCase() === wallet.address.toLowerCase() && e.nonce === a0.nonce);
        expect(new Set(atNonce.filter((e) => e.event === 'accepted').map((e) => e.hash))).toEqual(new Set([attempt0.hash, attempt1.hash]));
        expect(atNonce.filter((e) => e.event === 'mined').map((e) => e.hash)).toEqual([attempt0.hash]);
        expect(atNonce.filter((e) => e.event === 'dropped').map((e) => ({ hash: e.hash, by: e.by }))).toEqual([{ hash: attempt1.hash, by: attempt0.hash }]);
        expect(node.isMined(attempt0.hash)).toBe(true);
        expect(node.isMined(attempt1.hash)).toBe(false);
        expect(await heldTokens(sc)).toBeGreaterThan(0n);

        const rows = tradeRows(sc);
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'earlier-attempt-lands-no-trade-row',
            correct: { tradeRows: 1, recordedHash: attempt0.hash },
            actual: { tradeRows: rows.length, recordedHash: rows[0]?.tx_hash ?? null },
        });
        // Counterparts (old: fail-clean 1, "TX failed", no monitor): the strategy still reconciles only
        // attempt 1's hash and throws landed-not-ours, but the outcome routine finds attempt 0's
        // receipt among the intent's recorded hashes, records it from chain truth and arms it.
        expect(opEntries('mev.reconcile.landed-not-ours')).toHaveLength(1);
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        expect(opEntries('buy.intent.recovered').map((e) => e.hash)).toEqual([attempt0.hash]);
        expect(failAlertAfterBuySent()).toBeNull();
        expect(opLogged('exit.monitor.started')).toBe(true);
    });

    it('fanout-error-after-send-no-trade-row: the relay refuses a later block of the fanout after the bundle for the first block was sent; the bot records nothing and that bundle lands', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        const sendBundles = (): number => node.relay.filter((r) => r.method === 'eth_sendBundle').length;
        // Calls 1 and 2 are the library send and the raw send for the first target block; call 3
        // is the raw send for the second target block (src/utils/mevStrategies/flashbots.ts).
        const third = node.failNext('eth_sendBundle', { after: () => sendBundles() === 3 });
        const launched = await sc.fireNewPair();
        await stepUntilTrue(() => third.fired === 1, { what: 'the relay refusing the fanout send for the second target block' });
        expect(node.submitted).toHaveLength(1);
        const buy = must(node.submitted[0], 'buy');
        // The relay accepted the bundle for the first target block only.
        expect(buy.targetBlocks).toEqual([launched.block + 1]);

        // A builder includes the bundle already sent for the first target block.
        await stepFor(12_000);
        expect(node.mine({ include: [buy.hash] })).toBe(launched.block + 1);
        await stepUntilTrue(() => failAlertAfterBuySent() !== null || tradeRows(sc).length > 0, {
            what: 'the snipe handler finishing after the bundle landed',
            maxSteps: 20_000,
        });
        await stepFor(5_000);
        expect(third.fired).toBe(1);
        expect(await heldTokens(sc)).toBeGreaterThan(0n);

        const rows = tradeRows(sc);
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'fanout-error-after-send-no-trade-row',
            correct: { tradeRows: 1, recordedHash: buy.hash },
            actual: { tradeRows: rows.length, recordedHash: rows[0]?.tx_hash ?? null },
        });
        // Counterparts (old: the catch called the refused send zero spend, "TX failed", no monitor):
        // the outcome routine names the same strategy error, no fail-clean line, no "TX failed", and the
        // landed bundle is recorded and armed.
        expect(String(opEntries('buy.outcome.deciding')[0]?.reason)).toBe(
            `Flashbots eth_sendBundle error (block ${launched.block + 2}): realpath harness: injected fault on eth_sendBundle`,
        );
        expect(harnessState().logs.some((l) => l.msg?.startsWith('Snipe FAILED CLEAN'))).toBe(false);
        expect(failAlertAfterBuySent()).toBeNull();
        expect(opLogged('exit.monitor.started')).toBe(true);
    });

    it('late-landing-after-throw-resolved-failed: the relay refuses the fanout send for the third target block after the bundle was sent for the first two; the strategy throws, the bundle misses its first target block and lands at its second', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        const sendBundles = (): number => node.relay.filter((r) => r.method === 'eth_sendBundle').length;
        // Calls 1 and 2 are the library send and the raw send for the first target block, call 3 the
        // raw send for the second, call 4 the raw send for the third (src/utils/mevStrategies/flashbots.ts).
        const fourth = node.failNext('eth_sendBundle', { after: () => sendBundles() === 4 });
        const launched = await sc.fireNewPair();
        await stepUntilTrue(() => fourth.fired === 1, { what: 'the relay refusing the fanout send for the third target block' });
        await stepUntilTrue(() => opLogged('buy.snipe.fail-clean') || opLogged('buy.intent.may-still-land') || node.submitted.length > 1, {
            what: 'the strategy throw reaching the handler',
            maxSteps: 2_000,
        }).catch(() => undefined);
        expect(node.submitted).toHaveLength(1);
        const last = must(node.submitted[0], 'last');
        // Setup facts: the relay accepted the bundle for the first two target blocks; it misses the
        // first (an empty block), and a builder includes it at the second, inside its swap deadline.
        expect(last.targetBlocks).toEqual([launched.block + 1, launched.block + 2]);
        await stepFor(12_000);
        expect(node.mine({ include: [] })).toBe(launched.block + 1);
        await stepFor(12_000);
        const next = node.head + 1;
        expect(node.statusOf(last.hash)).toBe('accepted');
        expect(next).toBe(launched.block + 2);
        expect(node.mine({ include: [last.hash] })).toBe(next);
        await stepUntilOrFor(() => armed(sc).antiRugRegistered, 5_000);
        await emptyBlocks(sc, 2);
        await stepUntilOrFor(() => armed(sc).antiRugRegistered, 20_000);
        expect(node.isMined(last.hash)).toBe(true);
        expect(await heldTokens(sc)).toBeGreaterThan(0n);

        const rows = tradeRows(sc).filter((r) => r.action === 'buy' && r.status === 'pending');
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'late-landing-after-throw-resolved-failed',
            correct: { trackedPositions: 1, monitorArmed: true, antiRugRegistered: true },
            actual: { trackedPositions: rows.length, ...armed(sc) },
        });
        // Counterparts (old: fail-clean 1, "TX failed"): no fail-clean; the nonce lock was kept while
        // the bundle could still land (op buy.outcome.holding-lock) and the landing was recorded.
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        expect(failAlertAfterBuySent()).toBeNull();
        expect(opLogged('buy.outcome.holding-lock')).toBe(true);
    });

    it('v2-db-write-error-after-landing: the buy lands, its trades insert meets a real SQLite write error (dropped once logged), and the landed buy is never recorded or armed', async (ctx) => {
        const { actual } = await transientWriteFault('v2');
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'v2-db-write-error-after-landing',
            correct: { tradeRows: 1, tradeRowStatus: 'pending', monitorArmed: true, antiRugRegistered: true, writeErrorAlerts: 1 },
            actual,
        });
        // Counterparts (old: one fail-clean naming the write fault): no fail-clean; the outcome routine
        // names the write fault.
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        expect(String(must(opEntries('buy.outcome.deciding')[0], "opEntries('buy.outcome.deciding')[0]").reason)).toContain(WRITE_FAULT);
    });

    it('v3-db-write-error-after-landing: through the V3 handler, the buy lands, its trades insert meets a real SQLite write error (dropped once logged), and the landed buy is never recorded or armed', async (ctx) => {
        const { actual } = await transientWriteFault('v3');
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'v3-db-write-error-after-landing',
            correct: { tradeRows: 1, tradeRowStatus: 'pending', monitorArmed: true, antiRugRegistered: true, writeErrorAlerts: 1 },
            actual,
        });
        // Counterparts (old: one fail-clean naming the write fault): no fail-clean; the outcome routine
        // names the write fault.
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        expect(String(must(opEntries('buy.outcome.deciding')[0], "opEntries('buy.outcome.deciding')[0]").reason)).toContain(WRITE_FAULT);
    });

    it('v2-db-write-error-persistent: every trades insert fails for the whole window; the landed position is not monitored while the fault lasts, and nothing is recorded once it is gone', async (ctx) => {
        const { sc, buy, fromLog, fromAlert } = await faultedBuy('v2');
        // The fault stays installed: three blocks pass with every trades insert failing.
        await stepUntilOrFor(() => armed(sc).antiRugRegistered, 5_000);
        await emptyBlocks(sc, 3);
        await stepUntilOrFor(() => armed(sc).antiRugRegistered, 20_000);
        expect(sc.node.isMined(buy.hash)).toBe(true);
        expect(await heldTokens(sc)).toBeGreaterThan(0n);
        const duringFault = { ...armed(sc), identity: identityOf(lastOp('exit.monitor.started', fromLog)), alerts: writeFaultAlerts(fromAlert) };
        // The fault ends; one block passes.
        dropTradesFault(sc);
        await emptyBlocks(sc, 1);
        await stepUntilOrFor(() => tradeRows(sc).length > 0 && armed(sc).antiRugRegistered, 20_000);
        const row = tradeRows(sc).find((r) => r.action === 'buy');
        const registered = sc.graph.registry.getRegisteredPositions(sc.chain).find((p) => p.pairOrPoolAddress === sc.pair.toLowerCase()) as
            { tradeId?: unknown; ref?: { kind?: unknown } } | undefined;
        const afterFault = {
            tradeRowStatus: row?.status ?? null,
            exitStateSeeded: row ? sc.graph.db.prepare('SELECT 1 FROM exit_state WHERE trade_id = ?').get(row.id) !== undefined : false,
            lpBaselinePersisted: row ? sc.graph.db.prepare('SELECT 1 FROM lp_baseline WHERE trade_id = ?').get(row.id) !== undefined : false,
            monitorKey: registered ? (registered.ref?.kind === 'intent' ? 'intent' : 'trade') : null,
        };
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'v2-db-write-error-persistent',
            correct: {
                duringFault: { monitorArmed: true, antiRugRegistered: true, identity: 'intent', alerts: 1 },
                afterFault: { tradeRowStatus: 'pending', exitStateSeeded: true, lpBaselinePersisted: true, monitorKey: 'trade' },
            },
            actual: { duringFault, afterFault },
        });
        // Counterpart (old: one fail-clean): the landed buy is never called a zero-spend failure.
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
    });

    // Measured 10.9 s alone today (the bounded 120 s drive at 50 ms steps runs to its end: nothing sells);
    // above half the 15 s realpath limit, so it carries its own limit.
    it(
        'v2-db-write-error-persistent-rug-sells: with every trades insert failing and live anti-rug, an LP removal on the pair fires no anti-rug sell for the landed position',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, buy, fromLog } = await faultedBuy('v2', liveOverrides(ANTIRUG_BREAKER_TRIGGERS));
            liveGates(sc, ANTIRUG_BREAKER_TRIGGERS);
            await stepUntilOrFor(() => armed(sc).antiRugRegistered, 5_000);
            await emptyBlocks(sc, 2);
            await stepUntilOrFor(() => armed(sc).antiRugRegistered, 20_000);
            expect(sc.node.isMined(buy.hash)).toBe(true);
            expect(await heldTokens(sc)).toBeGreaterThan(0n);
            // Right after an exit poll when one runs (a bounded wait: no monitor polls today), the
            // deployer pulls 95 percent of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts).
            // The sell side the anti-rug sell reads (allowance, sell quotes), as the scenario family
            // installs it once the position is armed (fixtures/AUD-EXIT-001-sell-path.ts).
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            await afterExitPoll(sc).catch(() => undefined);
            const fromSubmit = sc.node.submitted.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            // The chain moves at the network's cadence; bounded, so a fix that never sells is measured.
            await driveSlots(sc, {
                until: () => sellsSubmitted(sc).some((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit),
                what: 'an anti-rug sell',
                maxVirtualMs: 120_000,
            }).catch(() => undefined);
            const sells = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit);
            const dispatch = lastOp('antirug.exit.dispatch', fromLog);
            // closes-finding: AUD-BUY-002
            fixedBug(ctx, 'AUD-BUY-002', {
                claim: 'v2-db-write-error-persistent-rug-sells',
                correct: { antiRugSellsBroadcast: 1, evaluatedAgainstBaseline: 'memory', identity: 'intent' },
                // prettier-ignore
                actual: { antiRugSellsBroadcast: sells.length, evaluatedAgainstBaseline: dispatch ? (typeof dispatch.baselineSource === 'string' ? dispatch.baselineSource : 'stored') : null, identity: identityOf(dispatch) },
            });
            // Counterpart (old: one fail-clean): the landed buy is never called a zero-spend failure.
            expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        },
    );

    // Measured 10.5 s alone today (the bounded 120 s drive runs to its end); its own limit, as above.
    it(
        'v2-db-write-error-persistent-stoploss-sells: with every trades insert failing, a price fall past the stop-loss fires no routine sell for the landed position',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, buy, fromLog } = await faultedBuy('v2');
            await stepUntilOrFor(() => armed(sc).monitorArmed, 5_000);
            await emptyBlocks(sc, 2);
            expect(sc.node.isMined(buy.hash)).toBe(true);
            expect(await heldTokens(sc)).toBeGreaterThan(0n);
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            // Another wallet dumps 30 percent of the pool's tokens: the price falls about 41 percent.
            const fromSubmit = sc.node.submitted.length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveSlots(sc, {
                until: () => sellsSubmitted(sc).some((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit),
                what: 'a stop-loss sell',
                maxVirtualMs: 120_000,
            }).catch(() => undefined);
            const sells = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit);
            // closes-finding: AUD-BUY-002
            fixedBug(ctx, 'AUD-BUY-002', {
                claim: 'v2-db-write-error-persistent-stoploss-sells',
                correct: { routineSellsBroadcast: 1, identity: 'intent' },
                actual: { routineSellsBroadcast: sells.length, identity: identityOf(lastOp('exit.trigger.stop-loss', fromLog)) },
            });
            // Counterpart (old: one fail-clean): the landed buy is never called a zero-spend failure.
            expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
        },
    );

    it('v2-db-write-error-persistent-sold-before-row: with every trades insert failing, a landed position that would be sold before its row exists leaves no closed records once the fault is gone', async (ctx) => {
        const { sc, buy } = await faultedBuy('v2');
        await stepUntilOrFor(() => armed(sc).monitorArmed, 5_000);
        await emptyBlocks(sc, 2);
        expect(sc.node.isMined(buy.hash)).toBe(true);
        installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
        await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
        // The routine sell lands and the position closes (bounded: today nothing sells).
        const intentId = intentRows(sc)[0]?.id ?? -1;
        await driveSlots(sc, {
            until: () => intentRows(sc)[0]?.resolution_reason?.startsWith('closed-before-row') === true,
            what: 'the position closing before its trades row exists',
            maxVirtualMs: 180_000,
        }).catch(() => undefined);
        // The fault ends; two blocks pass.
        dropTradesFault(sc);
        await emptyBlocks(sc, 2);
        await stepFor(2_000);
        const rows = sc.graph.db
            .prepare('SELECT id, action, status, buy_trade_id FROM trades WHERE token = ? AND chain = ? ORDER BY id')
            .all(sc.token.toLowerCase(), sc.chain) as Array<{ id: number; action: string; status: string; buy_trade_id: number | null }>;
        const buyRowOf = rows.find((r) => r.action === 'buy');
        const intent = intentRows(sc).find((i) => i.id === intentId);
        // closes-finding: AUD-BUY-002
        fixedBug(ctx, 'AUD-BUY-002', {
            claim: 'v2-db-write-error-persistent-sold-before-row',
            // prettier-ignore
            correct: { pendingRows: 0, buyRowStatus: 'sold', sellRowsLinked: 1, intentState: 'landed', intentReasonPrefix: 'closed-before-row', countedByCanSnipe: false },
            actual: {
                pendingRows: rows.filter((r) => r.status === 'pending').length,
                buyRowStatus: buyRowOf?.status ?? null,
                sellRowsLinked: buyRowOf ? rows.filter((r) => r.action !== 'buy' && r.buy_trade_id === buyRowOf.id).length : 0,
                intentState: intent?.state ?? null,
                intentReasonPrefix: intent?.resolution_reason?.startsWith('closed-before-row') ? 'closed-before-row' : null,
                countedByCanSnipe: intent ? intentCounted(sc, intent.id) : false,
            },
        });
        // Counterpart (old: one fail-clean): the landed buy is never called a zero-spend failure.
        expect(opEntries('buy.snipe.fail-clean')).toHaveLength(0);
    });

    // Plain cases (plan 24-10 Task 4; 24-FIX-PROTOCOL.md section 3 step 4): they guard mechanisms the fix
    // itself creates (the boot-time arming under the intent identity, the closed-before-row boot pass),
    // so their RED runs are recorded under named mutations in the 24-10 SUMMARY.

    it(
        'a restart while the trades fault still holds arms the landed position under its intent identity again, and a rug still fires one anti-rug sell',
        { timeout: 60_000 },
        async () => {
            const { sc, buy } = await faultedBuy('v2', liveOverrides(ANTIRUG_BREAKER_TRIGGERS));
            await stepUntilOrFor(() => armed(sc).antiRugRegistered, 5_000);
            await emptyBlocks(sc, 1);
            expect(armed(sc)).toEqual({ monitorArmed: true, antiRugRegistered: true });
            const intent = must(intentRows(sc)[0], 'the intent row');
            expect(intent.state).toBe('signed');
            // The process is replaced; the trigger lives in the database file, so the fault still holds.
            await restartGraph(sc);
            liveGates(sc, ANTIRUG_BREAKER_TRIGGERS);
            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepUntilOrFor(() => armed(sc).antiRugRegistered, 5_000);
            expect(armed(sc)).toEqual({ monitorArmed: true, antiRugRegistered: true });
            expect(identityOf(lastOp('exit.monitor.started', fromLog))).toBe('intent');
            expect(tradeRows(sc)).toEqual([]);
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            await afterExitPoll(sc);
            const fromSubmit = sc.node.submitted.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await driveSlots(sc, {
                until: () => sellsSubmitted(sc).some((x) => sc.node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit),
                what: 'the anti-rug sell after the restart',
                maxVirtualMs: 120_000,
            });
            const dispatch = lastOp('antirug.exit.dispatch', fromLog);
            expect(identityOf(dispatch)).toBe('intent');
            expect(dispatch?.baselineSource).toBe('memory');
            expect(sellsSubmitted(sc).filter((x) => sc.node.submitted.findIndex((y) => y.hash === x.hash) >= fromSubmit)).toHaveLength(1);
        },
    );

    it(
        'a position closed before its trades row (killed with the fault still holding) gets its closed records from chain truth at the next boot, never a pending row',
        { timeout: 60_000 },
        async () => {
            const { sc, buy } = await faultedBuy('v2');
            await stepUntilOrFor(() => armed(sc).monitorArmed, 5_000);
            await emptyBlocks(sc, 2);
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveSlots(sc, {
                until: () => intentRows(sc)[0]?.resolution_reason?.startsWith('closed-before-row') === true,
                what: 'the position closing before its trades row exists',
                maxVirtualMs: 180_000,
            });
            // The state a kill at this moment leaves: the intent landed closed-before-row, no trade_id, no
            // trades rows (the fault still holds, so the closed-record writer has not succeeded). The
            // process is replaced; the fault is gone at the next start.
            const closedIntent = must(intentRows(sc)[0], 'the intent row');
            expect(closedIntent).toMatchObject({ state: 'landed', trade_id: null });
            expect(tradeRows(sc)).toEqual([]);
            await restartGraph(sc);
            dropTradesFault(sc);
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepUntilOrFor(() => intentRows(sc)[0]?.trade_id !== null, 20_000);
            const rows = sc.graph.db
                .prepare('SELECT id, action, status, buy_trade_id, tx_hash FROM trades WHERE token = ? AND chain = ? ORDER BY id')
                .all(sc.token.toLowerCase(), sc.chain) as Array<{
                id: number;
                action: string;
                status: string;
                buy_trade_id: number | null;
                tx_hash: string | null;
            }>;
            const buyRowOf = rows.find((r) => r.action === 'buy');
            const sellHash = /^closed-before-row: (\S+)/.exec(closedIntent.resolution_reason ?? '')?.[1];
            expect({
                pendingRows: rows.filter((r) => r.status === 'pending').length,
                buyRowStatus: buyRowOf?.status ?? null,
                buyHash: buyRowOf?.tx_hash ?? null,
                sellRowsLinked: buyRowOf ? rows.filter((r) => r.action === 'sell' && r.buy_trade_id === buyRowOf.id && r.tx_hash === sellHash).length : 0,
                intentTradeId: must(intentRows(sc)[0], 'intentRows(sc)[0]').trade_id === buyRowOf?.id,
                counted: intentCounted(sc, closedIntent.id),
            }).toEqual({ pendingRows: 0, buyRowStatus: 'sold', buyHash: buy.hash, sellRowsLinked: 1, intentTradeId: true, counted: false });
            expect(opEntries('buy.intent.landed-not-ours')).toHaveLength(0);
            // A second boot writes nothing more (the intent now has its trade_id).
            await restartGraph(sc);
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            await stepFor(2_000);
            expect(tradeRows(sc)).toHaveLength(rows.length);
        },
    );
});
