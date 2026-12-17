// test/realpath/characterization/fullSellLocked.test.ts
// Phase 27 plan 27-24 Task 1 (STRUCT-06, AC-16): characterization pins for fullSellLocked
// (src/exit/fullSell.ts 318-1353), written before its break-up (27-29). Each test runs the real exit on the
// real-path harness and asserts what today's code does at one or more branch points the rest of the
// real-path suite never reached (27-MONEY-PATH.md, the fullSellLocked table). The branch points each test
// pins are named on the test, as `<line>:<column>` ids of src/exit/fullSell.ts at the 27-23 measurement.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's
// own answers (a reverting quote, a failed read, a hidden receipt) and real SQLite write errors raised by a
// trigger on the graph's own database.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult, REVERT_EMPTY, harnessState } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepUntil, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, sellsSubmitted } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../triage/fixtures/AUD-EXIT-002-position.ts';

type Reason = 'stop-loss' | 'anti-rug' | 'operator-emergency';
type Report = { sold: boolean | null; reason: string | null; why?: string; heldBy?: string | null; txHash?: string | null };

/** A real ETH V2 snipe, bought and armed, with the sell side installed; its exit poll stopped so only the test sells. */
async function armed(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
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

/** Start the real executeFullSell; `result()` is its answer once settled. */
function startSell(
    sc: Scenario,
    reason: Reason,
    ref: { kind: 'trade'; tradeId: number } | { kind: 'intent'; intentId: number },
    opts: { signal?: AbortSignal; report?: Report } = {},
): { done: () => boolean; result: () => boolean | 'threw'; promise: Promise<boolean> } {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    const promise = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, reason, ref, `characterization ${reason}`, opts);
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
        .map((a) => String(a.message));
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
            expect(left[0].startsWith('*[ANTI-RUG EXIT] sell left tokens:*')).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(harnessState().alerts.length).toBeGreaterThan(fromAlert);
        },
    );
});
