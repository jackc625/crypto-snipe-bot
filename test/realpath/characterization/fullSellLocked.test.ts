// test/realpath/characterization/fullSellLocked.test.ts
// Phase 27 plan 27-24 Task 1 (STRUCT-06, AC-16): characterization pins for fullSellLocked
// (src/exit/fullSell.ts 318-1353), written before its break-up (27-29). Each test runs the real exit on the
// real-path harness and asserts what today's code does at one or more branch points the rest of the
// real-path suite never reached (27-MONEY-PATH.md, the fullSellLocked table). The branch points each test
// pins are named on the test, as `<line>:<column>` ids of src/exit/fullSell.ts at the 27-23 measurement.
//
// Branch lines pinned here (27-23 gap ids): 337:8, 424:12, 435:8, 436:12, 444:8, 449:12, 458:101, 465:16,
// 470:12, 473:8, 475:8, 477:12, 484:27, 484:45, 501:8, 656:12, 735:22, 828:69, 886:23, 887:29, 935:16, 949:12,
// 1108:85, 1109:21, 1111:20 (its true arm), 1154:20, 1154:58, 1165:20, 1183:16, 1206:8, 1210:39, 1265:12,
// 1268:100, 1319:8, 1331:40, 1331:104, 1333:12; and, so the pin set stays small, the other arm of several of
// those plus 421:12, 509:8, 535:8, 539:125, 559:85, 621:20, 737:26, 780:16, 869:12, 986:20, 1017:20, 1081:51,
// 1120:181, 1176:54, 1192:19, 1210:60, 1214:8, 1238:75, 1238:113. fullSellLocked's AC16 pins (27-MONEY-PATH.md)
// are this file plus the cited real-path tests AUD-API-022 and AUD-API-032 (the dashboard budget's approval and
// fallback checks), AUD-TX-051 (the takeover lender and its lost race) and AUD-EXIT-042 (a lock wait that ends
// after a signature).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's
// own answers (a reverting quote, a failed read, a hidden receipt) and real SQLite write errors raised by a
// trigger on the graph's own database.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult, REVERT_EMPTY, harnessState } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU } from '../triage/fixtures/AUD-TX-036-takeover.ts';
import { settleAntiRugArming } from '../triage/fixtures/AUD-TX-002-lock.ts';
import { driveChain, exitStatusOf, heldPosition, incomingHolder, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, installSellPath, sellsSubmitted } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

type Reason = 'stop-loss' | 'anti-rug' | 'operator-emergency';
type Report = { sold: boolean | null; reason: string | null; why?: string; heldBy?: string | null; txHash?: string | null };

/** A real ETH V2 snipe, bought and armed, with the sell side installed; its exit poll stopped so only the test sells. */
async function armed(overrides?: Record<string, string>): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** The wallet's token balance answer: `wallet()` for the bot's wallet, the pool reserve for the pair, 0 otherwise. */
function walletBalance(sc: Scenario, wallet: () => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === w ? wallet() : 0n]);
    });
}

/** The router's sell quote on the scenario reserves, or a revert while `dead()` holds. */
function sellQuote(sc: Scenario<'v2'>, dead: () => boolean): void {
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        if (dead()) return REVERT_EMPTY;
        const amountIn = args[0] as bigint;
        return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth)]]);
    });
}

/** The V3 quoter's quote on the scenario reserves, or a revert while `dead()` holds. */
function v3SellQuote(sc: Scenario<'v3'>, dead: () => boolean): void {
    sc.node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        if (dead()) return REVERT_EMPTY;
        const amountIn = (args[0] as unknown as [string, string, bigint])[2];
        return encodeResult(
            ['uint256', 'uint160', 'uint32', 'uint256'],
            [v3AmountOut(amountIn, sc.reserves.token, sc.reserves.weth, sc.feeTier ?? 3000), 1n << 96n, 1, 80_000n],
        );
    });
}

/** Start the real executeFullSell; `result()` is its answer once settled. */
function startSell(
    sc: Scenario,
    reason: Reason,
    ref: { kind: 'trade'; tradeId: number } | { kind: 'intent'; intentId: number },
    opts: { signal?: AbortSignal; report?: Report } = {},
    feeTier: number | null = sc.feeTier,
): { done: () => boolean; result: () => boolean | 'threw'; promise: Promise<boolean> } {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    const promise = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, feeTier, reason, ref, `characterization ${reason}`, opts);
    promise.then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
        },
    );
    return { done: () => settled, result: () => value, promise };
}

function alertsSince(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

/** The wallet's sells submitted at or after node.submitted index `from`. */
function sellsFrom(sc: Scenario, from: number): ReturnType<typeof sellsSubmitted> {
    return sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= from);
}

/** The block a mined transaction is in. */
function blockOf(sc: Scenario, hash: string): number {
    const b = sc.node.submitted.find((s) => s.hash === hash)?.block;
    if (b == null) throw new Error(`blockOf: ${hash} is not mined`);
    return b;
}

/** One empty block per 12 s of fake time until `until()` holds (at most `max` blocks). */
async function emptyBlocksUntil(sc: Scenario, until: () => boolean, what: string, max = 12): Promise<void> {
    for (let i = 0; i < max && !until(); i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
    await stepFor(1_000, 50);
    if (!until()) throw new Error(`emptyBlocksUntil: ${what} did not happen within ${String(max)} blocks`);
}

/** A real SQLite write error on every sell-side trades insert (the buy row is already written). */
function failSellRowWrites(sc: Scenario): void {
    sc.graph.db.exec(
        "CREATE TRIGGER csb_char_sell_row_fault BEFORE INSERT ON trades WHEN NEW.action != 'buy' BEGIN SELECT RAISE(ABORT, 'characterization: sell row write fault'); END;",
    );
}

/** A real SQLite write error on every exit_attempts insert (the attempt recorder logs it and the sale goes on). */
function failExitAttemptWrites(sc: Scenario): void {
    sc.graph.db.exec(
        "CREATE TRIGGER csb_char_attempt_fault BEFORE INSERT ON exit_attempts BEGIN SELECT RAISE(ABORT, 'characterization: exit attempt write fault'); END;",
    );
}

interface SellRow {
    id: number;
    action: string;
    status: string;
    tx_hash: string | null;
    block: number | null;
    amount_in: string;
}

function sellRows(sc: Scenario): SellRow[] {
    return sc.graph.db
        .prepare("SELECT id, action, status, tx_hash, block, amount_in FROM trades WHERE token = ? AND chain = ? AND action != 'buy' ORDER BY id")
        .all(sc.token.toLowerCase(), sc.chain) as SellRow[];
}

function exitStateKept(sc: Scenario, tradeId: number): boolean {
    return sc.graph.db.prepare('SELECT 1 FROM exit_state WHERE trade_id = ?').get(tradeId) !== undefined;
}

/** Receipt reads of `hash` that reached the node so far. */
function receiptReads(sc: Scenario, hash: string): number {
    return sc.node.callLog.filter(
        (c) => c.method === 'eth_getTransactionReceipt' && Array.isArray(c.params) && String(c.params[0]).toLowerCase() === hash.toLowerCase(),
    ).length;
}

/**
 * A real ETH V2 snipe whose buy row cannot be written (a real SQLite write error on buy-row inserts only): the
 * landed position is armed under its buy intent (PositionRef kind 'intent', D-12), and sell-side rows still write.
 */
async function intentArmed(): Promise<{ sc: Scenario<'v2'>; intentId: number; bought: bigint }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    await listen(sc);
    sc.graph.db.exec(
        "CREATE TRIGGER csb_char_buy_row_fault BEFORE INSERT ON trades WHEN NEW.action = 'buy' BEGIN SELECT RAISE(ABORT, 'characterization: buy row write fault'); END;",
    );
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    const started = opEntries('exit.monitor.started');
    if (!started.some((e) => typeof e.position === 'string' && e.position.startsWith('intent:')))
        throw new Error('intentArmed: the monitor did not start under the intent');
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    installSellPath(sc, { bought });
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const row = sc.graph.db.prepare('SELECT id, trade_id FROM buy_intents WHERE token = ? AND chain = ?').get(sc.token.toLowerCase(), sc.chain) as
        { id: number; trade_id: number | null } | undefined;
    if (!row || row.trade_id !== null) throw new Error(`intentArmed: no unlinked buy intent (${JSON.stringify(row)})`);
    return { sc, intentId: row.id, bought };
}

function antiRugRegistrations(): number {
    return recordedLogs().filter((l) => l.obj?.op === 'antirug.register').length;
}

describe('fullSellLocked characterization (27-24, AC-16)', () => {
    it(
        'pins 337:8 — a dashboard-style report whose no-floor outcome re-reads the balance at or below dust reads sold (handleNonClosingExit closed)',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            let quoted = false;
            sellQuote(sc, () => {
                quoted = true;
                return true;
            });
            // Held when the exit starts; gone by the time the no-floor outcome re-reads it.
            walletBalance(sc, () => (quoted ? 0n : pos.bought));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const report: Report = { sold: null, reason: null };
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, { report });
            expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);

            expect(report.sold).toBe(true);
            expect(report.why).toBe('no-floor');
            expect(report.reason).toMatch(/^no-floor: /);
            expect(opLogged('exit.sell.no-floor', fromLog)).toBe(true);
            expect(opLogged('exit.nonclosing.closed', fromLog)).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(sc.node.submitted.length).toBe(fromSubmit);
        },
    );

    it(
        'pins 1268:100 — a lock wait that ends before queueing (the caller already gave up, nobody holds the wallet) names no holder in the report',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const gaveUp = new AbortController();
            gaveUp.abort();
            const report: Report = { sold: null, reason: null };
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, { signal: gaveUp.signal, report });
            expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);

            expect(report).toMatchObject({ sold: false, why: 'lock-wait-ended', reason: 'lock-wait-ended', heldBy: null });
            expect(opEntries('nonce.lock.wait-aborted', fromLog).map((e) => [e.stage, e.heldBy])).toEqual([['before-queue', null]]);
            expect(opLogged('exit.lock-wait.not-counted', fromLog)).toBe(true);
            expect(opLogged('exit.nonclosing.uncounted', fromLog)).toBe(true);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_failure_count: 0 });
            expect(sc.node.submitted.length).toBe(fromSubmit);
        },
    );

    it(
        'pins 1265:12 — an Emergency Sell All with no report whose fresh quote right before signing fails stops by name (no-sell-quote), signing nothing',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            // No exit-time approval; the allowance read (inside the approval wrap, after the first floor) ends the quotes.
            let pastFirstFloor = false;
            sc.node.setRead(sc.token, 'allowance(address,address)', () => {
                pastFirstFloor = true;
                return encodeResult(['uint256'], [MaxUint256]);
            });
            sellQuote(sc, () => pastFirstFloor);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'operator-emergency', { kind: 'trade', tradeId: pos.tradeId });
            expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);

            const stopped = opEntries('exit.dashboard-sell.stopped', fromLog);
            expect(stopped.map((e) => [e.why, e.signedAny])).toEqual([['no-sell-quote', false]]);
            expect(opLogged('exit.nonclosing.uncounted', fromLog)).toBe(true);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_failure_count: 0 });
            expect(sc.node.submitted.length).toBe(fromSubmit);
        },
    );

    it(
        'pins 656:12 — a routine sell whose floor, taken again after its exit-time approval settled, has no quote sends no sell and counts one failed exit',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromSubmit = sc.node.submitted.length;
            const approveMined = (): boolean =>
                approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit && sc.node.isMined(a.hash));
            // No allowance until this exit's own approval is mined; the sell quote fails from then on.
            sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approveMined() ? MaxUint256 : 0n]));
            sellQuote(sc, approveMined);
            const fromLog = recordedLogs().length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });

            expect(sell.result()).toBe(false);
            expect(approveMined()).toBe(true);
            expect(sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit)).toEqual([]);
            expect(opEntries('exit.sell.no-floor', fromLog)).toHaveLength(1);
            expect(opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount])).toEqual([['no-floor', 1]]);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 1206:8, 1210:39 — an anti-rug exit whose guard re-reads 0 sells nothing, then finds the tokens back: still held, the anti-rug alert says so',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            // The no-double-sell guard's balance re-read (the first one after the private escalation missed) answers 0.
            let guardRead = false;
            walletBalance(sc, () => {
                if (!guardRead && opLogged('exit.private.not-landed', fromLog)) {
                    guardRead = true;
                    return 0n;
                }
                return pos.bought;
            });
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'anti-rug', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the anti-rug exit ending' });

            expect(sell.result()).toBe(false);
            expect(guardRead).toBe(true);
            expect(opLogged('exit.fallback.aborted.zero-held', fromLog)).toBe(true);
            // No public fallback: the only sells are the missed private attempt(s).
            const sells = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit);
            expect(sells.every((s) => s.route === 'bundle' && !sc.node.isMined(s.hash))).toBe(true);
            const rows = sc.graph.db
                .prepare("SELECT action, tx_hash, amount_in FROM trades WHERE token = ? AND action != 'buy'")
                .all(sc.token.toLowerCase()) as Array<{ action: string; tx_hash: string | null; amount_in: string }>;
            expect(rows).toEqual([{ action: 'sell', tx_hash: null, amount_in: '0' }]);
            expect(opEntries('exit.nonclosing.uncounted', fromLog).map((e) => e.why)).toEqual(['still-held-after-sell']);
            const left = alertsSince(fromAlert).filter((m) => m.includes('sell left tokens'));
            expect(left).toHaveLength(1);
            expect(must(left[0], 'left[0]').startsWith('*[ANTI-RUG EXIT] sell left tokens:*')).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(harnessState().alerts.length).toBeGreaterThan(fromAlert);
        },
    );

    it(
        'pins 828:69, 886:23, 887:29, 949:12, 1154:20, 1154:58, 1176:54 — a private sell the strategy could not see (receipt index lagging) is found included by the guard once the receipt shows: no fallback, closed, watched on its own nonce (relanded, alerted, then final)',
        { timeout: 120_000 },
        async () => {
            // A 12 s confirm window: the escalation gives up while the bundle's last target block is still ahead,
            // so the guard waits for it (its bound runs from when the attempt was planned).
            const { sc, pos } = await armed({ MEV_CONFIRM_WINDOW_MS: '12000' });
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            // The sell bundle lands at its target block, but the node's receipt index lags: every receipt read
            // of it answers null, so the strategy reads its nonce used by "another" transaction (landed-not-ours).
            let hidden: string | null = null;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, {
                mode: 'land',
                what: 'the private escalation giving up',
                until: () => {
                    const s = sellsFrom(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 1_000);
                    }
                    return opLogged('exit.private.not-landed', fromLog);
                },
            });
            const held = hidden as unknown as string;
            expect(opLogged('mev.reconcile.landed-not-ours', fromLog)).toBe(true);
            expect(opLogged('exit.guard.target-wait', fromLog)).toBe(false);
            // While the guard waits, the receipt index catches up: the one hidden read left is taken here, so
            // every later read of the receipt is served.
            sc.node.hideReceipt(held, 1);
            await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [held] });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });

            expect(sell.result()).toBe(true);
            expect(sellsFrom(sc, fromSubmit).map((s) => [s.hash, s.route, sc.node.isMined(s.hash)])).toEqual([[held, 'bundle', true]]);
            expect(opEntries('exit.fallback.aborted.late-land', fromLog).map((e) => e.txHash)).toEqual([held]);
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[EXIT GUARD]* stop-loss: private bundle landed late'))).toHaveLength(1);
            expect(sellRows(sc).map((r) => [r.action, r.tx_hash, r.block])).toEqual([['sell', held, blockOf(sc, held)]]);
            expect(opEntries('exit.full.close-pending', fromLog).map((e) => e.watched)).toEqual([true]);
            expect(alertsSince(fromAlert)).toContain('*stop-loss confirmed*');
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateKept(sc, pos.tradeId)).toBe(true);
            // Reorged out and mined again before the depth: the re-check on the sale's own nonce alerts the reland.
            const b = blockOf(sc, held);
            expect(sc.node.head).toBe(b);
            const fromAlert2 = recordedAlerts().length;
            sc.node.reorg({ fromBlock: b, drop: [held] });
            await stepFor(12_000, 50);
            const relandedIn = sc.node.mine({ include: [held] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.relanded', fromLog), 'the relanded sale reaching its handler');
            expect(
                alertsSince(fromAlert2).filter((m) =>
                    m.includes(`transaction ${held} was reorged out of block ${String(b)} and landed again in block ${String(relandedIn)}`),
                ),
            ).toHaveLength(1);
            expect(sellRows(sc).map((r) => r.block)).toEqual([relandedIn]);
            // The re-check on the private sell's own nonce deletes exit_state at the confirmation depth.
            await emptyBlocksUntil(sc, () => opLogged('exit.full.final-teardown', fromLog), 'the final teardown at depth');
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        },
    );

    it(
        'pins 935:16 — a private sell whose receipt never shows reads inconclusive at the guard; the balance at or below dust closes the position without a fallback',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            let hidden: string | null = null;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, {
                mode: 'land',
                what: 'the stop-loss exit ending',
                until: () => {
                    const s = sellsFrom(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 100_000);
                    }
                    return sell.done();
                },
            });

            expect(sell.result()).toBe(true);
            expect(sellsFrom(sc, fromSubmit).map((s) => [s.route, sc.node.isMined(s.hash)])).toEqual([['bundle', true]]);
            expect(opLogged('exit.fallback.failsafe.inconclusive', fromLog)).toBe(true);
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[EXIT GUARD]* stop-loss: private inclusion is INCONCLUSIVE'))).toHaveLength(1);
            expect(opLogged('exit.nonclosing.closed', fromLog)).toBe(false);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        },
    );

    it('pins 1165:20, 1183:16 — a public-fallback sell whose nonce cannot be read is closed at once (no re-check at depth)', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const nonceRead = sc.node.failNext('eth_getTransactionByHash', { after: () => opLogged('exit.receipt.decoded', fromLog) });
        const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
        await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });

        expect(sell.result()).toBe(true);
        expect(nonceRead.fired).toBe(1);
        const mined = sellsFrom(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash));
        expect(mined.map((s) => s.route)).toEqual(['public']);
        expect(opEntries('exit.full.close-nonce-read-failed', fromLog).map((e) => e.txHash)).toEqual([must(mined[0], 'mined[0]').hash]);
        expect(opEntries('exit.full.close-pending', fromLog).map((e) => e.watched)).toEqual([false]);
        expect(opLogged('exit.full.final-teardown', fromLog)).toBe(true);
        expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        expect(sellRows(sc).map((r) => [r.action, r.tx_hash])).toEqual([['sell', must(mined[0], 'mined[0]').hash]]);
    });

    it(
        'pins 1319:8, 1331:40, 1333:12 (no report), 458:101, 465:16, 473:8 — an anti-rug sale whose row write fails closes by balance; reorged out, it is restored with no row to keep or remove',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            failSellRowWrites(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'anti-rug', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the anti-rug exit ending' });

            expect(sell.result()).toBe(false);
            expect(opEntries('exit.full.failed', fromLog)).toHaveLength(1);
            expect(opLogged('exit.failed.but-closed', fromLog)).toBe(true);
            const closedAlerts = alertsSince(fromAlert).filter((m) => m.includes('sell reported failure but position closed'));
            expect(closedAlerts).toHaveLength(1);
            expect(closedAlerts[0]).toMatch(/^\*\[ANTI-RUG EXIT\]\* sell reported failure but position closed: .*characterization: sell row write fault/);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');

            // The landed sale is reorged out before the confirmation depth; the wallet holds the position again.
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const fromLog2 = recordedLogs().length;
            const fromAlert2 = recordedAlerts().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog2), 'the reorged-out sale restoring the position');
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStateKept(sc, pos.tradeId)).toBe(true);
            expect(opLogged('exit.sell.reorged-row-removed', fromLog2)).toBe(false);
            expect(opLogged('exit.sell.reorged-row-kept', fromLog2)).toBe(false);
            const restore = alertsSince(fromAlert2).filter((m) => m.startsWith('*[REORG]*') && m.toLowerCase().includes(sc.token.toLowerCase()));
            expect(restore.length).toBeGreaterThan(0);
            expect(restore.some((m) => /can no longer land|could still land/.test(m))).toBe(false);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 1331:104, 1333:12 (report), 435:8, 436:12 (no row), 421:12 — a stop-loss sale whose row write fails reports closed; relanded after a reorg, there is no row to move; final at the depth with no close pending',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            failSellRowWrites(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const report: Report = { sold: null, reason: null };
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, { report });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });

            expect(sell.result()).toBe(false);
            expect(report.sold).toBe(true);
            expect(report.reason).toMatch(/^the sell reported failure but the balance shows the position closed: .*characterization: sell row write fault/);
            const closedAlerts = alertsSince(fromAlert).filter((m) => m.includes('sell reported failure but position closed'));
            expect(closedAlerts).toHaveLength(1);
            expect(must(closedAlerts[0], 'closedAlerts[0]').startsWith('*stop-loss* sell reported failure but position closed: ')).toBe(true);
            expect(opLogged('exit.failed.but-closed', fromLog)).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');

            // Reorged out of block b and mined again in the next block before the confirmation depth.
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const fromLog2 = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await stepFor(12_000, 50);
            const relandedIn = sc.node.mine({ include: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.relanded', fromLog2), 'the relanded sale reaching its handler');
            expect(opEntries('exit.sell.relanded', fromLog2).map((e) => [e.sellRowId, e.block])).toEqual([[null, relandedIn]]);
            // The relanded sale reaches the depth: final, with no close pending, nothing happens.
            for (let i = 0; i < 4; i++) {
                await stepFor(12_000, 50);
                sc.node.mine({ include: [] });
            }
            await stepFor(2_000, 50);
            expect(opLogged('exit.full.final-teardown', fromLog2)).toBe(false);
            expect(opLogged('exit.full.held-at-depth', fromLog2)).toBe(false);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        },
    );

    it(
        'pins 444:8, 449:12 (nothing pending) — a sale whose row write failed, reorged out while the wallet holds none: nothing to restore or tear down',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            failSellRowWrites(sc);
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(false);

            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            walletBalance(sc, () => 0n);
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-closed', fromLog), 'the reorged-out sale reaching its handler');
            expect(opLogged('exit.sell.reorged-restored', fromLog)).toBe(false);
            expect(opLogged('exit.full.final-teardown', fromLog)).toBe(false);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        },
    );

    it(
        'pins 444:8, 449:12 (close pending) — a closing sale reorged out while the wallet holds none ends the pending close at once',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            expect(opEntries('exit.full.close-pending', fromLog).map((e) => e.watched)).toEqual([true]);
            expect(exitStateKept(sc, pos.tradeId)).toBe(true);

            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const fromLog2 = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            walletBalance(sc, () => 0n);
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-closed', fromLog2), 'the reorged-out sale reaching its handler');
            expect(opLogged('exit.full.final-teardown', fromLog2)).toBe(true);
            expect(opLogged('exit.sell.reorged-restored', fromLog2)).toBe(false);
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(sellRows(sc).map((r) => r.tx_hash)).toEqual([must(s, 's').hash]);
        },
    );

    it(
        'pins 735:22 — an Emergency Sell All an anti-rug exit upgraded before its sell is built takes no fresh emergency floor and finishes as an anti-rug exit',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            // The emergency exit waits at its exit-time allowance read (inside its approval wrap) while the rug exit arrives.
            const hold = sc.node.hold('eth_call', { selector: 'allowance(address,address)', to: sc.token });
            const emergency = startSell(sc, 'operator-emergency', ref);
            await stepUntilTrue(() => hold.parkedNow === 1, { what: "the emergency exit's allowance read" });
            const rug = startSell(sc, 'anti-rug', ref);
            await stepUntilTrue(() => opLogged('exit.antirug.upgraded-inflight', fromLog), { what: 'the anti-rug exit upgrading the emergency exit' });
            hold.release();
            await driveChain(sc, { mode: 'land', until: () => emergency.done() && rug.done(), what: 'both exits ending' });

            expect(emergency.result()).toBe(true);
            expect(rug.result()).toBe(true);
            expect(opEntries('exit.sell.floor', fromLog)).toHaveLength(1);
            expect(opLogged('exit.sell.floor-requoted', fromLog)).toBe(false);
            expect(opEntries('exit.full.upgraded-to-antirug', fromLog).map((e) => e.from)).toEqual(['operator-emergency']);
            expect(opLogged('exit.antirug.upgraded-closed', fromLog)).toBe(true);
            expect(sellsFrom(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash))).toHaveLength(1);
            expect(alertsSince(fromAlert)).toContain('*[ANTI-RUG EXIT] confirmed*');
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 436:12 (row moved), 424:12 — a closing sale relanded in another block moves its row there; tokens that arrive before the depth restore the position at it',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            expect(opEntries('exit.full.close-pending', fromLog).map((e) => e.watched)).toEqual([true]);

            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const [row] = sellRows(sc);
            expect(must(row, 'row').block).toBe(b);
            const fromLog2 = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await stepFor(12_000, 50);
            const relandedIn = sc.node.mine({ include: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.relanded', fromLog2), 'the relanded sale reaching its handler');
            expect(opEntries('exit.sell.relanded', fromLog2).map((e) => [e.sellRowId, e.block])).toEqual([[must(row, 'row').id, relandedIn]]);
            expect(sellRows(sc).map((r) => [r.id, r.block])).toEqual([[must(row, 'row').id, relandedIn]]);

            // Another holder sends the wallet tokens before the relanded sale is final at the depth.
            const holder = incomingHolder(sc, { bought: pos.bought, holding: pos.bought });
            const t = await holder.send(pos.bought / 2n);
            sc.node.mine({ include: [t.hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.full.held-at-depth', fromLog2), 'the sale reaching the confirmation depth');
            expect(opLogged('exit.full.final-teardown', fromLog2)).toBe(false);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStateKept(sc, pos.tradeId)).toBe(true);
            expect(sellRows(sc).map((r) => r.id)).toEqual([must(row, 'row').id]);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 470:12 — a private sale whose exit attempt row could not be written, reorged out for good: its trade row is removed, no attempt row to mark',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            failExitAttemptWrites(sc);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            expect(opLogged('exit.attempt.write-failed', fromLog)).toBe(true);

            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const [row] = sellRows(sc);
            const fromLog2 = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-row-removed', fromLog2), 'the reorged-out sale row being removed');
            expect(opEntries('exit.sell.reorged-row-removed', fromLog2).map((e) => e.rowId)).toEqual([must(row, 'row').id]);
            expect(sellRows(sc)).toEqual([]);
            expect(opLogged('exit.sell.reorged-restored', fromLog2)).toBe(true);
            expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_attempts').get()).toEqual({ n: 0 });
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 475:8, 477:12 (receipt), 484:27 — a reorged-out public-fallback sale that lands again keeps its row, moved to the new block, with one alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            expect(must(s, 's').route).toBe('public');
            const b = blockOf(sc, must(s, 's').hash);
            const [row] = sellRows(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the reorged-out sale restoring the position');
            expect(alertsSince(fromAlert).some((m) => /could still land, so its trade row \d+ is kept/.test(m))).toBe(true);
            await stepFor(12_000, 50);
            const landedIn = sc.node.mine({ include: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.relanded-after-reorg', fromLog), 'the sale landing again');
            expect(opEntries('exit.sell.relanded-after-reorg', fromLog).map((e) => [e.sellRowId, e.block])).toEqual([[must(row, 'row').id, landedIn]]);
            expect(sellRows(sc).map((r) => [r.id, r.block])).toEqual([[must(row, 'row').id, landedIn]]);
            expect(alertsSince(fromAlert).filter((m) => m.includes(`sell ${must(s, 's').hash} landed again after the reorg`))).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 475:8, 477:12 (no receipt), 484:45 — the same sale whose receipt is gone again right after the landed read: the row stays in its old block, the log names no block',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            const [row] = sellRows(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the reorged-out sale restoring the position');
            // The sale lands again; the watch's next receipt read is parked past ethers' 250 ms read cache, answered
            // (landed), and the very next read of the receipt answers null (a node whose receipt index lags again).
            await stepFor(12_000, 50);
            sc.node.mine({ include: [must(s, 's').hash] });
            const before = receiptReads(sc, must(s, 's').hash);
            const watchRead = sc.node.hold('eth_getTransactionReceipt');
            await stepUntilTrue(() => receiptReads(sc, must(s, 's').hash) > before && watchRead.parkedNow > 0, {
                what: "the watch's receipt read",
                maxSteps: 20_000,
            });
            await stepFor(300, 10);
            watchRead.release();
            await stepFor(1, 1);
            sc.node.hideReceipt(must(s, 's').hash, 1);
            await stepUntilTrue(() => opLogged('exit.sell.relanded-after-reorg', fromLog), { what: 'the sale landing again', maxSteps: 20_000 });
            expect(opEntries('exit.sell.relanded-after-reorg', fromLog).map((e) => [e.sellRowId, e.block])).toEqual([[must(row, 'row').id, null]]);
            expect(sellRows(sc).map((r) => [r.id, r.block])).toEqual([[must(row, 'row').id, b]]);
            expect(alertsSince(fromAlert).filter((m) => m.includes(`sell ${must(s, 's').hash} landed again after the reorg`))).toHaveLength(1);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 501:8 — a reorged-out public-fallback sale with no exit attempt row, once its swap deadline passed: the row is removed, no attempt row to mark',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            failExitAttemptWrites(sc);
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            expect(must(s, 's').route).toBe('public');
            const b = blockOf(sc, must(s, 's').hash);
            const [row] = sellRows(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the reorged-out sale restoring the position');
            expect(sellRows(sc).map((r) => r.id)).toEqual([must(row, 'row').id]);
            // Blocks every 12 s, none holding the sale, until its 600 s swap deadline passed and the row is removed.
            const end = Date.now() + 11 * 60_000;
            while (Date.now() < end && sellRows(sc).length > 0) {
                await stepFor(12_000, 200);
                sc.node.mine({ include: [] });
            }
            expect(sellRows(sc)).toEqual([]);
            expect(opEntries('exit.sell.reorged-row-removed', fromLog).map((e) => e.rowId)).toEqual([must(row, 'row').id]);
            expect(alertsSince(fromAlert).some((m) => m.includes(`sell ${must(s, 's').hash} was reorged out and can no longer land`))).toBe(true);
            expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_attempts').get()).toEqual({ n: 0 });
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 1109:21, 1111:20, 1108:85, 1120:181 — a position held under its buy intent: a zero-held anti-rug exit writes its no-hash sell row; a landed sale with no attempt row and no writable trades row is kept in memory and alerted',
        { timeout: 180_000 },
        async () => {
            const { sc, intentId, bought } = await intentArmed();
            const ref = { kind: 'intent' as const, intentId };
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // (1) Anti-rug: the private attempt misses and the guard's balance re-read answers 0; the tokens are back after.
            const fromLog = recordedLogs().length;
            let guardRead = false;
            walletBalance(sc, () => {
                if (!guardRead && opLogged('exit.private.not-landed', fromLog)) {
                    guardRead = true;
                    return 0n;
                }
                return bought;
            });
            const rug = startSell(sc, 'anti-rug', ref);
            await driveChain(sc, { mode: 'miss', until: rug.done, what: 'the anti-rug exit ending' });
            expect(rug.result()).toBe(false);
            expect(guardRead).toBe(true);
            expect(opLogged('exit.fallback.aborted.zero-held', fromLog)).toBe(true);
            const rows1 = sellRows(sc);
            expect(rows1.map((r) => [r.action, r.tx_hash, r.amount_in])).toEqual([['sell', null, '0']]);
            expect(opEntries('exit.nonclosing.uncounted', fromLog).map((e) => [e.why, e.position])).toEqual([
                ['still-held-after-sell', `intent:${String(intentId)}`],
            ]);
            expect(sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy'").get()).toEqual({ n: 0 });

            // (2) Stop-loss: the private sale lands; neither its exit attempt row nor its trades row can be written.
            installSellPath(sc, { bought });
            const attemptRows = sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_attempts').get();
            expect(attemptRows).toEqual({ n: 1 });
            failExitAttemptWrites(sc);
            failSellRowWrites(sc);
            const fromLog2 = recordedLogs().length;
            const fromAlert2 = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', ref);
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            expect(opLogged('exit.attempt.write-failed', fromLog2)).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            expect(opEntries('exit.sell.row-write-failed', fromLog2).map((e) => [e.txHash, e.position])).toEqual([
                [must(s, 's').hash, `intent:${String(intentId)}`],
            ]);
            expect(
                alertsSince(fromAlert2).filter((m) =>
                    m.includes(`the sell ${must(s, 's').hash} landed, but its trades row could not be written (characterization: sell row write fault)`),
                ),
            ).toHaveLength(1);
            expect(sellRows(sc).map((r) => [r.action, r.tx_hash])).toEqual([['sell', null]]);
            expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_attempts').get()).toEqual(attemptRows);
            expect(opLogged('exit.full.close-pending', fromLog2)).toBe(false);
        },
    );

    it('pins 509:8 — a wallet that holds none of the token when the exit starts is a genuine close: nothing signed', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        walletBalance(sc, () => 0n);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
        expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(true);
        expect(opLogged('exit.cleanup.zero-balance', fromLog)).toBe(true);
        expect(buyRow(sc)?.status).toBe('sold');
        expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expect(sellRows(sc)).toEqual([]);
    });

    it(
        'pins 1081:51, 1206:8 (landed), 1210:60 — a routine sale that lands but leaves tokens is recorded as a partial sale; not a failed exit, one alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            // The token moves only half of what the sale names: half the position is still held once it lands.
            walletBalance(sc, () => (sellsFrom(sc, fromSubmit).some((s) => sc.node.isMined(s.hash)) ? pos.bought / 2n : pos.bought));
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(false);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            expect(sellRows(sc).map((r) => [r.action, r.tx_hash])).toEqual([['partial_sell', must(s, 's').hash]]);
            expect(opEntries('exit.nonclosing.uncounted', fromLog).map((e) => e.why)).toEqual(['still-held-after-sell']);
            const left = alertsSince(fromAlert).filter((m) => m.includes('sell left tokens'));
            expect(left).toHaveLength(1);
            expect(must(left[0], 'left[0]').startsWith('*stop-loss sell left tokens:*')).toBe(true);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_failure_count: 0 });
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 1192:19 — a guard that re-reads 0 and a wallet still at 0 after: a no-hash sell row and a genuine close, no fallback',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            walletBalance(sc, () => (opLogged('exit.private.not-landed', fromLog) ? 0n : pos.bought));
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            expect(opLogged('exit.fallback.aborted.zero-held', fromLog)).toBe(true);
            expect(sellsFrom(sc, fromSubmit).every((s) => s.route === 'bundle' && !sc.node.isMined(s.hash))).toBe(true);
            expect(sellRows(sc).map((r) => [r.action, r.tx_hash, r.amount_in])).toEqual([['sell', null, '0']]);
            expect(opLogged('exit.full.close-pending', fromLog)).toBe(false);
            expect(alertsSince(fromAlert)).toContain('*stop-loss confirmed*');
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateKept(sc, pos.tradeId)).toBe(false);
        },
    );

    it(
        'pins 559:85, 737:26 (quote) — Emergency Sell All: with no sell quote it names no-sell-quote and signs nothing; with one it takes its floor again right before signing and sells',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            let dead = true;
            sellQuote(sc, () => dead);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const first = startSell(sc, 'operator-emergency', ref);
            expect(await stepUntil(first.promise, { maxSteps: 20_000 })).toBe(false);
            expect(opEntries('exit.nonclosing.uncounted', fromLog).map((e) => e.why)).toEqual(['no-sell-quote']);
            expect(sc.node.submitted.length).toBe(fromSubmit);

            dead = false;
            const fromLog2 = recordedLogs().length;
            const second = startSell(sc, 'operator-emergency', ref);
            await driveChain(sc, { mode: 'land', until: second.done, what: 'the emergency exit ending' });
            expect(second.result()).toBe(true);
            expect(opEntries('exit.sell.floor-requoted', fromLog2)).toHaveLength(1);
            expect(sellsFrom(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash))).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 470:12 (attempt row) — a private sale reorged out for good: its trade row is removed and its exit attempt marked reorged out',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            const b = blockOf(sc, must(s, 's').hash);
            expect(sc.node.head).toBe(b);
            const [row] = sellRows(sc);
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-row-removed', fromLog), 'the reorged-out sale row being removed');
            expect(sellRows(sc)).toEqual([]);
            expect(opEntries('exit.sell.reorged-row-removed', fromLog).map((e) => e.rowId)).toEqual([must(row, 'row').id]);
            expect(sc.graph.db.prepare('SELECT kind, state FROM exit_attempts WHERE trade_id = ?').all(pos.tradeId)).toContainEqual({
                kind: 'full',
                state: 'reorged-out',
            });
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 501:8 (attempt row) — a reorged-out public-fallback sale, once its swap deadline passed: the row is removed and its fallback attempt marked reorged out',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });
            expect(sell.result()).toBe(true);
            const [s] = sellsFrom(sc, fromSubmit).filter((x) => sc.node.isMined(x.hash));
            expect(must(s, 's').route).toBe('public');
            const b = blockOf(sc, must(s, 's').hash);
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: b, drop: [must(s, 's').hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the reorged-out sale restoring the position');
            const end = Date.now() + 11 * 60_000;
            while (Date.now() < end && sellRows(sc).length > 0) {
                await stepFor(12_000, 200);
                sc.node.mine({ include: [] });
            }
            expect(sellRows(sc)).toEqual([]);
            expect(sc.graph.db.prepare("SELECT state FROM exit_attempts WHERE trade_id = ? AND kind = 'fallback'").all(pos.tradeId)).toEqual([
                { state: 'reorged-out' },
            ]);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'pins 780:16, 869:12, 986:20 — with no private attempt budget the guard has nothing to reconcile; a fallback quote that fails sends nothing (uncounted)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed({ MEV_SELL_FALLBACK_ATTEMPTS: '0' });
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            // The first floor is quoted; the fallback's own quote of the held amount fails.
            sellQuote(sc, () => opLogged('exit.full.submitted', fromLog));
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
            expect(opLogged('mev.escalation.no-private-attempts', fromLog)).toBe(true);
            expect(opLogged('exit.guard.target-wait', fromLog)).toBe(false);
            expect(opEntries('exit.nonclosing.uncounted', fromLog).map((e) => e.why)).toEqual(['v2-fallback-no-floor']);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_failure_count: 0 });
        },
    );

    it(
        'pins 535:8, 539:125, 621:20, 1017:20 — a V3 position: a sell with no fee tier is refused (unknown-dex); with its allowance in place a missed private sell whose fallback has no quote sends nothing; after an exit-time approval its fallback sells',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const pos = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };

            // (1) No fee tier.
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const unknown = startSell(sc, 'stop-loss', ref, {}, null);
            expect(await stepUntil(unknown.promise, { maxSteps: 20_000 })).toBe(false);
            expect(opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount])).toEqual([['unknown-dex', 1]]);
            expect(sc.node.submitted.length).toBe(fromSubmit);

            // (2) Allowance in place (no exit-time approval); the private sell misses and the fallback's quote fails.
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const fromLog2 = recordedLogs().length;
            v3SellQuote(sc, () => opLogged('exit.private.not-landed', fromLog2));
            const noFloor = startSell(sc, 'stop-loss', ref);
            await driveChain(sc, { mode: 'miss', until: noFloor.done, what: 'the V3 stop-loss exit ending' });
            expect(noFloor.result()).toBe(false);
            expect(opEntries('exit.failed.held', fromLog2).map((e) => [e.why, e.failureCount])).toEqual([['v3-fallback-no-floor', 2]]);
            expect(sellsFrom(sc, fromSubmit).every((s) => s.route === 'bundle' && !sc.node.isMined(s.hash))).toBe(true);
            expect(approvalsSubmitted(sc).filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit)).toEqual([]);

            // (3) No allowance until this exit's own approval is mined; the private sell misses and the V3 fallback sells.
            const fromSubmit3 = sc.node.submitted.length;
            const approveMined = (): boolean =>
                approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit3 && sc.node.isMined(a.hash));
            sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approveMined() ? MaxUint256 : 0n]));
            v3SellQuote(sc, () => false);
            const fromLog3 = recordedLogs().length;
            const sale = startSell(sc, 'stop-loss', ref);
            await driveChain(sc, { mode: 'miss', until: sale.done, what: 'the V3 stop-loss exit ending' });
            expect(sale.result()).toBe(true);
            expect(approveMined()).toBe(true);
            expect(
                approvalsSubmitted(sc)
                    .filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit3)
                    .map((a) => a.spender),
            ).toEqual([sc.dex.swapRouterAddress]);
            expect(opEntries('exit.sell.floor-requoted', fromLog3)).toHaveLength(1);
            expect(
                sellsFrom(sc, fromSubmit3)
                    .filter((s) => sc.node.isMined(s.hash))
                    .map((s) => s.route),
            ).toEqual(['public']);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 1214:8, 1238:75, 1238:113 — a routine public-fallback sale an anti-rug exit of another position takes over ends preempted: its fallback attempt resolves preempted-by-antirug, not a failed exit',
        { timeout: 180_000 },
        async () => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const { u, tradeId: uTradeId } = await heldU(sc);
            const r = await routineFallbackOfU(sc, u, uTradeId);
            await driveWallet(sc, { forMs: 6_000, held: r.held });
            const fromLog = recordedLogs().length;
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });

            expect(r.result()).toBe(false);
            expect(d.result()).toBe(true);
            const preempted = opEntries('exit.preempted-by-antirug', fromLog).filter((e) => String(e.token).toLowerCase() === u.token.toLowerCase());
            expect(preempted.map((e) => [e.what, e.nonce])).toEqual([['sell', r.stuckNonce]]);
            const attempts = sc.graph.db.prepare('SELECT kind, state FROM exit_attempts WHERE trade_id = ? ORDER BY id').all(uTradeId) as Array<{
                kind: string;
                state: string;
            }>;
            expect(attempts.filter((a) => a.kind === 'fallback')).toEqual([{ kind: 'fallback', state: 'preempted-by-antirug' }]);
            expect(
                opEntries('exit.nonclosing.uncounted', fromLog)
                    .filter((e) => String(e.token).toLowerCase() === u.token.toLowerCase())
                    .map((e) => e.why),
            ).toEqual(['preempted-by-antirug']);
            expect(sc.graph.db.prepare('SELECT exit_failure_count AS n FROM exit_state WHERE trade_id = ?').get(uTradeId)).toEqual({ n: 0 });
        },
    );

    it(
        'pins 935:16 (held) — a private sell whose nonce another transaction used, the wallet still holding the position: inconclusive, no fallback, a counted failed exit',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // The sale mines but moves no token (the wallet keeps every token), and the node never shows its receipt.
            walletBalance(sc, () => pos.bought);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            let hidden: string | null = null;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            await driveChain(sc, {
                mode: 'land',
                what: 'the stop-loss exit ending',
                until: () => {
                    const s = sellsFrom(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 100_000);
                    }
                    return sell.done();
                },
            });
            expect(sell.result()).toBe(false);
            expect(opLogged('exit.fallback.failsafe.inconclusive', fromLog)).toBe(true);
            expect(sellsFrom(sc, fromSubmit).map((s) => s.route)).toEqual(['bundle']);
            expect(opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount])).toEqual([['private-inconclusive', 1]]);
            expect(sellRows(sc)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 1319:8 (held) — an exit that throws (its first balance read fails) with the position still held: a counted exit-error',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            const fault = sc.node.failNext('eth_call', { selector: 'balanceOf(address)', to: sc.token, error: { code: -32000, message: 'header not found' } });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId });
            expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
            expect(fault.fired).toBe(1);
            expect(opEntries('exit.full.failed', fromLog)).toHaveLength(1);
            expect(opLogged('exit.failed.but-closed', fromLog)).toBe(false);
            expect(opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount])).toEqual([['exit-error', 1]]);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );
});
