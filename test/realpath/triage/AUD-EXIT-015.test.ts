// test/realpath/triage/AUD-EXIT-015.test.ts
// Phase 23 plan 23-07 Task 2 (AUDIT-02): AUD-EXIT-015. The probe size that produced a position's
// stored entry price is not stored; resume (and the re-arm after a failed exit) quote with the
// CURRENT snipe amount, so a changed setting (or a deliberate buy of another size) moves the price
// ratio with no price change and fires false stop-loss or trailing exits.
//
// The sites: src/exitEngine.ts startExitMonitor probes with parseEther(buyAmountNative) (for a
// snipe, the snipe amount at buy time) and stores only the probe's OUTPUT as entry_price;
// src/bot.ts resumeMultiChainMonitoring passes ctx.chain.snipeAmount (the current setting) to
// resumeExitMonitor, which re-quotes with it and divides by the stored entry price.
//
// Proof on the real path (review blocker 23-07 HIGH: a reload onto a fresh in-memory graph loses
// the exit_state row and tests a different branch). The scenario runs on a temp-file database. A
// real ETH V2 snipe at ETH_SNIPE_AMOUNT 0.01 is armed by the running bot. The bot is restarted on
// the same file (restartGraph) with ETH_SNIPE_AMOUNT 0.002, the real resumeMultiChainMonitoring
// runs, and the pool does not move. Before anything is evaluated, the test asserts that the
// original exit_state row is on the new connection with its stored entry price, and that the real
// resume logged exit.monitor.resumed for that trade (not a fresh start).
//
// What is measured:
//   - resume-probes-with-current-snipe-amount (fixed by plan 24-17 Task 3, D-30: resume and re-arm read
//     the stored probe, decimals and sell tax; converted to fixedBug, `correct` unchanged; plus the
//     labelled claim legacy-row-rebaselined and the plain case sell-tax-survives-resume below): the
//     probe amounts of the resumed monitor's quotes,
//     decoded with real ethers from each eth_call's data in the node's call log. Correct: the
//     probe that produced the stored entry price (0.01). Today: the current setting (0.002).
//   - stop-loss-fires-without-price-change (fixed by plan 24-17 Task 2's AUD-EXIT-003 commit, D-30: the
//     price is WETH wei per whole token, so the probe size no longer moves it; converted to fixedBug
//     there, `correct` unchanged; the details after its marker, old -> new: the stop-loss at 0.20x and a
//     landed market sell of the whole position closing it -> no trigger, nothing sent, the position
//     pending with its exit_state row and monitor): whether an exit triggers in the first three poll
//     intervals after the restart, with the pool unchanged. Correct: none. Today: the 0.002 probe
//     answers about a fifth of the stored 0.01 output, priceMultiple about 0.2, and the 25 percent
//     stop-loss fires on the first tick. After the marker the market sell is landed and decoded:
//     the whole position sold and the position closed.
// The sell side of the chain (allowance, the wallet's balance after the sell, the sell receipt's
// WETH Withdrawal) comes from fixtures/AUD-EXIT-001-sell-path.ts, computed from mined transactions.
//
// Not proven here (code read, recorded in the finding): the other direction (a larger probe
// activates trailing at once, disables stop-loss and fires every partial tier), the deliberate buy
// (any amount other than the snipe amount breaks the first resume or re-arm), and the re-arm after
// a failed exit (src/exitEngine.ts keepMonitoringFailedHeld, the same ctx.chain.snipeAmount).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Phase 24 plan 24-17 (24-02 Task 3, 24-FIX-PROTOCOL.md section 3 step 2): the one test that held both
// claims is split into one test per claim, so each fails RED on its own label after conversion; the
// shared setup (the snipe, the restart and the resume, up to the first poll interval after it) is
// restartWithSmallerSnipe below, run by each test on its own scenario.

import { describe, expect, it, onTestFinished } from 'vitest';
import { Interface, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { revertWith } from '../harness/chain.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntilTrue, v2AmountOut } from '../harness/world.ts';
import { buyAndMine, buyRow, exitQuotes, exitStateRow, listen, msgLogged, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { foreignTrade, installSellPath, landNextSell, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { must } from '../../helpers/must.ts';

const CHECKER_V2 = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);

/**
 * Plan 24-16 (AUD-EXIT-001, OD-14, D-28): the amounts a routine sell's floor quote can take (the held
 * amount, or on V2 that amount net of the chain maximum tax for a position with no stored tax); those
 * quotes are not probes.
 */
function sellQuoteAmounts(sc: Awaited<ReturnType<typeof createScenario>>, bought: bigint): Set<bigint> {
    return new Set([bought, (bought * (10_000n - BigInt(sc.ctx.chain.honeypotChecker.maxSellTaxBps))) / 10_000n]);
}

/** The snipe at 0.01, a restart on the same file at 0.002 with the pool unchanged, the real resume, and its first poll interval. */
async function restartWithSmallerSnipe() {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
    const { node } = sc;
    const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
    expect(sc.ctx.chain.snipeAmount).toBe('0.01');
    const buyValue = parseEther('0.01');

    // A real snipe at 0.01, armed in the running bot.
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    expect(buy.tx.value).toBe(buyValue);
    // The arming wait first: it mines any public transaction of the wallet, so a fix that
    // approves at buy time does not stall the setup of this file.
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const row = must(buyRow(sc), 'buyRow(sc)');
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    const saved = must(exitStateRow(sc, row.id), 'exitStateRow(sc, row.id)');
    expect(saved.original_token_amount).toBe(bought.toString());
    installSellPath(sc, { bought });
    // Control, before the restart: the running monitor probes with one probe, the probe behind the
    // stored entry price (since plan 24-17, D-30, one-thousandth of the held balance; before it, the buy
    // amount's wei). It is read from the monitor's own quotes, so this setup holds on both sides of the
    // proof; a routine sell's held-amount quote is not a probe and is left out.
    await stepFor(pollMs, 50);
    const controlProbes = [
        ...new Set(
            exitQuotes(sc)
                .map((q) => q.amountIn)
                .filter((a) => !sellQuoteAmounts(sc, bought).has(a)),
        ),
    ];
    expect(controlProbes).toHaveLength(1);
    const entryProbe = controlProbes[0];
    expect(entryProbe).not.toBe(parseEther('0.002'));
    expect(opLogged('exit.trigger.stop-loss')).toBe(false);

    // Restart on the same file with a different snipe amount; the pool does not move.
    const reservesBefore = { ...sc.reserves };
    await restartGraph(sc, { env: { ETH_SNIPE_AMOUNT: '0.002' } });
    expect(sc.ctx.chain.snipeAmount).toBe('0.002');
    // Before evaluating anything: the original row is on the new connection, entry price included.
    expect(exitStateRow(sc, row.id)).toEqual(saved);
    expect(saved.entry_price).toBeGreaterThan(0);
    const fromLog = recordedLogs().length;
    const fromCall = node.callLog.length;
    const fromSubmit = node.submitted.length;
    const resumeErrors: unknown[] = [];
    sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
    onTestFinished(() => {
        expect(resumeErrors).toEqual([]);
    });
    await stepUntilTrue(() => opEntries('exit.monitor.resumed', fromLog).some((e) => e.tradeId === row.id), {
        what: 'the real resume restoring the stored exit state',
    });
    expect(msgLogged('Created fresh exit state for pre-Phase7 trade', fromLog)).toBe(false);
    // The first poll interval after the resume (plus ethers' 10 ms request drain).
    await stepFor(pollMs + 1_000, 50);
    return { sc, node, pollMs, entryProbe, row, bought, reservesBefore, fromLog, fromCall, fromSubmit };
}

describe('AUD-EXIT-015: resume quotes with the current snipe amount, not the probe behind the stored entry price', () => {
    // Own limit: a restart plus a driven stop-loss sell. Under the full parallel `npm test` load it
    // took 11.6 s of the project's 15 s default (2026-11-11), the same pattern that made AUD-EXIT-003's
    // zero-entry test time out, so it gets 60 s, about 5x its measured run time under load.
    it(
        'resume-probes-with-current-snipe-amount: after a restart with ETH_SNIPE_AMOUNT 0.01 -> 0.002 the resumed monitor probes 0.002 against an entry measured at 0.01',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, entryProbe, bought, fromCall } = await restartWithSmallerSnipe();
            // Plan 24-16 (AUD-EXIT-001, OD-14, D-28): a routine sell also quotes the held amount for its floor (on V2 net
            // of the position's sell tax, the chain maximum for a resumed position with none); that sell quote is not
            // a probe, so it is left out (both amounts it can take are named).
            const probes = [
                ...new Set(
                    exitQuotes(sc, fromCall)
                        .map((q) => q.amountIn)
                        .filter((a) => !sellQuoteAmounts(sc, bought).has(a)),
                ),
            ];
            expect(probes.length).toBeGreaterThan(0);

            // closes-finding: AUD-EXIT-015
            fixedBug(ctx, 'AUD-EXIT-015', {
                claim: 'resume-probes-with-current-snipe-amount',
                correct: { probes: [entryProbe] },
                actual: { probes },
            });
            // The current snipe amount is never the probe.
            expect(probes).not.toContain(parseEther('0.002'));
        },
    );

    // Plan 24-17 Task 3 (D-30): a position whose exit_state row was written before schema 13 (no stored
    // probe) is re-armed unbaselined at resume, with one alert; with the fix reversed the old resume keeps
    // the stored entry price and probes with the current snipe amount. The row is made a pre-schema-13
    // row in the test's own temp database before the restart (its probe and decimals NULL, its entry
    // price and high-water mark the old unit: the snipe amount's quote), as an older build left it.
    it('legacy-row-rebaselined: a resumed row with no stored probe is re-armed unbaselined with one alert', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
        const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const row = must(buyRow(sc), 'buyRow(sc)');
        const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
        installSellPath(sc, { bought });
        const oldUnit = Number(v2AmountOut(parseEther('0.01'), sc.reserves.token, sc.reserves.weth));
        sc.graph.db
            .prepare('UPDATE exit_state SET probe_amount_raw = NULL, token_decimals = NULL, entry_price = ?, high_water_mark = ? WHERE trade_id = ?')
            .run(oldUnit, oldUnit, row.id);
        await restartGraph(sc, { env: { ETH_SNIPE_AMOUNT: '0.002' } });
        expect(exitStateRow(sc, row.id)).toEqual(expect.objectContaining({ probe_amount_raw: null, token_decimals: null, entry_price: oldUnit }));
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        const fromCall = sc.node.callLog.length;
        const resumeErrors: unknown[] = [];
        sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
        onTestFinished(() => {
            expect(resumeErrors).toEqual([]);
        });
        await stepUntilTrue(() => opEntries('exit.monitor.resumed', fromLog).some((e) => e.tradeId === row.id), {
            what: 'the real resume restoring the stored exit state',
        });
        const atResume = must(exitStateRow(sc, row.id), 'exitStateRow(sc, row.id)');
        await stepFor(1_000, 50);
        const resetAlerts = recordedAlerts()
            .slice(fromAlert)
            .filter((a) => a.message.includes('stop-loss history reset') && a.message.toLowerCase().includes(sc.token.toLowerCase()));

        // closes-finding: AUD-EXIT-015
        fixedBug(ctx, 'AUD-EXIT-015', {
            claim: 'legacy-row-rebaselined',
            correct: { entryClearedAtResume: true, resetAlerts: 1 },
            actual: { entryClearedAtResume: atResume.entry_price === null && atResume.high_water_mark === null, resetAlerts: resetAlerts.length },
        });
        // The new probe is one-thousandth of the original amount; the next good quote baselines it in the
        // per-whole-token unit, and nothing triggers on the unchanged pool.
        expect(atResume.probe_amount_raw).toBe((bought / 1000n).toString());
        expect(opEntries('exit.monitor.legacy-rebaselined', fromLog).map((e) => e.tradeId)).toEqual([row.id]);
        await stepFor(pollMs, 50);
        const after = must(exitStateRow(sc, row.id), 'exitStateRow(sc, row.id)');
        expect(after.token_decimals).toBe(18);
        expect(after.entry_price).toBe((Number(v2AmountOut(bought / 1000n, sc.reserves.token, sc.reserves.weth)) / Number(bought / 1000n)) * 1e18);
        expect(exitQuotes(sc, fromCall).map((q) => q.amountIn)).not.toContain(parseEther('0.002'));
        expect(
            recordedLogs()
                .slice(fromLog)
                // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
                .filter((l) => /^exit\.trigger\./.test(String(l.obj?.op ?? ''))),
        ).toEqual([]);
    });

    // Plan 24-17 Task 3 (plan check round 3): the buy's measured sell tax survives a restart. A plain case
    // (a mechanism this commit creates: the stored sell_tax_bps read back at resume); its RED under the
    // named mutation "resume ignores the stored sell_tax_bps" (the floor then assumes the chain's
    // ETH_MAX_SELL_TAX_BPS and logs exit.sell-tax.assumed-max) is in the 24-17 SUMMARY.
    it(
        'sell-tax-survives-resume: a resumed V2 position whose buy measured a 500-bps sell tax sells with the net-of-tax floor, no assumed-max',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const { node } = sc;
            node.setRead(sc.checker, 'checkV2(address,address,uint256)', ({ args }) => {
                if (String(args[1]).toLowerCase() !== sc.token.toLowerCase()) return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 0n, 0]));
                return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 500n, 7]));
            });
            expect(Number(process.env.ETH_MAX_SELL_TAX_BPS)).toBeGreaterThan(500);
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            expect(sc.graph.db.prepare('SELECT sell_tax_bps FROM exit_state WHERE trade_id = ?').get(row.id)).toEqual({ sell_tax_bps: 500 });
            await restartGraph(sc);
            installSellPath(sc, { bought });
            const fromLog = recordedLogs().length;
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepUntilTrue(() => opEntries('exit.monitor.resumed', fromLog).some((e) => e.tradeId === row.id), {
                what: 'the real resume restoring the stored exit state',
            });
            const fromSubmit = node.submitted.length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            const atSell = { weth: sc.reserves.weth, token: sc.reserves.token };
            const { sell } = await landNextSell(sc, { fromSubmit });
            expect(sell).toEqual(expect.objectContaining({ route: 'bundle', amountIn: bought }));
            const netQuote = v2AmountOut((bought * 9_500n) / 10_000n, atSell.token, atSell.weth);
            expect(sell.minOut).toBe((netQuote * 9_500n) / 10_000n);
            expect(opEntries('exit.sell-tax.assumed-max', fromLog)).toEqual([]);
            await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
        },
    );

    // Own limit: the same as the test above (a restart plus a driven stop-loss sell).
    it(
        'stop-loss-fires-without-price-change: after the same restart, with the pool unchanged, the stop-loss fires in the first three poll intervals',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, pollMs, row, reservesBefore, fromLog, fromSubmit } = await restartWithSmallerSnipe();
            // Three poll intervals with the pool unchanged.
            await stepFor(2 * pollMs - 1_000, 50);
            expect(sc.reserves).toEqual(reservesBefore);
            const triggers = recordedLogs()
                .slice(fromLog)
                // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
                .filter((l) => /^exit\.trigger\./.test(String(l.obj?.op ?? '')))
                .map((l) => String(must(l.obj, 'l.obj').op));
            // closes-finding: AUD-EXIT-015
            fixedBug(ctx, 'AUD-EXIT-015', {
                claim: 'stop-loss-fires-without-price-change',
                correct: { exitTriggered: false },
                actual: { exitTriggered: triggers.length > 0 },
            });

            // How it behaves now (plan 24-17 Task 2, D-30): the price is per whole token, so a probe of
            // another size reads the same price on an unchanged pool. No trigger, nothing sent, the
            // position still open and monitored.
            expect(triggers).toEqual([]);
            expect(sellsSubmitted(sc).length).toBe(0);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            expect(exitStateRow(sc, row.id)).toBeDefined();
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
        },
    );
});
