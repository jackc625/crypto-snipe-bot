// test/realpath/triage/AUD-TX-031.test.ts
// Phase 24 plan 24-05 (RED first; card OD-54 / D-04; operator rulings REORG-REVIEW-01): AUD-TX-031,
// a reorged-out partial sell, a reorged-out deliberate buy (private leg and public leg) and the
// trade row of a reorged-out sell leave the bot's durable records wrong.
//
// The sites (re-read at HEAD):
//   - src/exitEngine.ts executePartialSell sends its tier through sendTxWithRetry with no finality
//     handler, then writes its partial_sell row (status sold) and marks the tier completed in
//     exit_state. The shared reconciliation re-checks the inclusion at <PREFIX>_CONFIRM_DEPTH and
//     only alerts when it is reorged out: the row keeps proceeds never received and the tier is
//     never sold again.
//   - src/bot.ts executeDeliberateBuy: the private leg (escalatePrivateBuy) passes no finality
//     handler, so a reorged-out private buy gets only the general alert; the public leg waits
//     stx.wait() and starts no re-check at all. Either way the pending buy row stays armed on an
//     empty wallet, where D-23 wants it failed once the buy can no longer land.
//   - src/exitEngine.ts executeFullSell's reorg repair (onSellFinality) marks a reorged-out sell's
//     row 'failed' (D-23 keeps 'failed' for buys that never landed); every money reader
//     (src/utils/db.ts getPnL, getTotalExposure, getDailyRealizedLoss, getPnLChartData;
//     src/riskManager.ts getPortfolioExposure) reads sell rows whatever their status, so the
//     reorged-out sale still counts.
//
// The reorg is driven at the RPC surface with FakeNode.reorg (plan 24-03): the dropped
// transactions lose their receipts, go back to `accepted` and stop counting in `latest`.
//
// Claims, each in its own test (24-02: one claim per test):
//   - reorged-partial-sell-repaired: a 2x take-profit partial sell lands and is reorged out (the
//     confirmation depth is 2 here, so the re-check sees it while its bundle still has a target
//     block ahead). Correct: while it could still land, nothing changes (the row stays, the target
//     stays completed); once its last target block has passed, its row is removed (logged with
//     every column first), one alert, and the target can be sold again (the poll sells it again).
//   - reorged-deliberate-private-buy-ends-failed: a deliberate buy's private bundle lands, is
//     recorded and armed, then is reorged out with the wallet holding none of the token. Correct:
//     pending and armed while it could still land, then failed (D-23) with the reason in the
//     mev.inclusion.reorged-failed log line, monitor and anti-rug stopped, and an alert.
//   - reorged-deliberate-public-buy-ends-failed: the same for the deliberate buy's public leg,
//     whose swap deadline is 600 s.
//   - reorged-full-sell-row-removed: a full routine sell lands and is reorged out. Correct: the
//     position is restored as today (pending, monitor and anti-rug re-armed, one alert) and the
//     sell's own row is removed (logged with every column first, named in the alert), not kept
//     as 'failed'.
//   - reorged-sales-not-counted-by-money-readers: a partial sell and then the full sell of the same
//     position land and are both reorged out. Correct: exposure, daily loss, P&L and the P&L chart
//     read as they did before either sale.
//
// Phase 24 plan 24-05 (OD-54, D-04; REORG-REVIEW-01): converted to fixedBug. The partial sell
// (src/exitEngine.ts executePartialSell) and both deliberate-buy legs (src/bot.ts
// executeDeliberateBuy, the snipe's buyFinalityWatch) pass a finality repair to the shared depth
// re-check; a reorged-out sell's own row is removed (src/exitEngine.ts sellRowForRemoval) once the sell
// can no longer land, after a log line with every column and the alert that names it. Two plain
// regression tests follow the claims: a reorged-out exit-time approval is repaired through its sell,
// and a reorged-out public-fallback full sell is restored at once and its row kept until its 600 s
// swap deadline passes.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { harnessState, encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, foreignTrade, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, listen, opEntries, opLogged, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

// ---------------------------------------------------------------------------------------------
// Observations
// ---------------------------------------------------------------------------------------------

function registeredWithAntiRug(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId);
}

function monitorArmed(sc: Scenario, tradeId: number): boolean {
    return exitStateRow(sc, tradeId) !== undefined && sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token);
}

/** Alerts sent since `from` whose text names a reorg. */
function reorgAlerts(from: number): string[] {
    return harnessState()
        .alerts.slice(from)
        .map((a) => a.message)
        .filter((m) => /reorg/i.test(m));
}

interface Row {
    id: number;
    action: string;
    status: string;
    tx_hash: string | null;
}

function rowsOf(sc: Scenario, action: string): Row[] {
    return sc.graph.db
        .prepare('SELECT id, action, status, tx_hash FROM trades WHERE token = ? AND chain = ? AND action = ? ORDER BY id')
        .all(sc.token.toLowerCase(), sc.chain, action) as Row[];
}

function rowById(sc: Scenario, id: number): Row | undefined {
    return sc.graph.db.prepare('SELECT id, action, status, tx_hash FROM trades WHERE id = ?').get(id) as Row | undefined;
}

/**
 * The completed partial-sell tiers stored for the position, as indices into the configured targets. Plan
 * 24-17 Task 9 (AUD-EXIT-025, D-36, schema 14): completed tiers are stored by target value
 * (partial_tiers_completed_targets), mapped here onto the configured targets; a row without that column
 * or with it NULL holds the index list (partial_tiers_completed) as before.
 */
function storedTiers(sc: Scenario, tradeId: number): number[] | null {
    const cols = (sc.graph.db.prepare("SELECT name FROM pragma_table_info('exit_state')").all() as { name: string }[]).map((c) => c.name);
    const sql = cols.includes('partial_tiers_completed_targets')
        ? 'SELECT partial_tiers_completed AS t, partial_tiers_completed_targets AS v FROM exit_state WHERE trade_id = ?'
        : 'SELECT partial_tiers_completed AS t, NULL AS v FROM exit_state WHERE trade_id = ?';
    const r = sc.graph.db.prepare(sql).get(tradeId) as { t: string; v: string | null } | undefined;
    if (!r) return null;
    if (r.v === null) return JSON.parse(r.t) as number[];
    const targets = JSON.parse(r.v) as string[];
    return sc.graph.exitEngine.exitConfig.partialSellTiers.flatMap((tier, i) => (targets.includes(String(tier.multiple)) ? [i] : []));
}

/** A log record of a removed trade row that holds every column of that row. */
function removedRowLogged(sc: Scenario, rowId: number, from: number): boolean {
    const columns = (sc.graph.db.prepare('PRAGMA table_info(trades)').all() as Array<{ name: string }>).map((c) => c.name);
    return opEntries('exit.sell.reorged-row-removed', from).some((e) => {
        const row = e.row as Record<string, unknown> | undefined;
        return row !== undefined && row.id === rowId && columns.every((c) => c in row);
    });
}

/** Every money reader the risk checks and the dashboard use, read now. */
async function moneyReaders(sc: Scenario): Promise<Record<string, unknown>> {
    const db = sc.graph.dbModule;
    const risk = await import('../../../src/risk/riskManager.ts');
    const exposure = risk.getPortfolioExposure();
    return {
        // Plan 24-09 Task 8 (AUD-DB-002, D-21): the risk readers read the stored wei (BigInt, as text here).
        // Plan 24-09 Task 9 (AUD-DB-013, D-21): the cost-basis formulas live in src/riskManager.ts
        // (exposure per currency, daily loss, the dashboard P&L series); getPnL stays in src/utils/db.ts.
        totalExposure: Object.values(risk.exposureWeiByCurrency())
            .reduce((a, b) => a + b, 0n)
            .toString(),
        chainExposure: exposure.byChain[sc.chain] ?? 0,
        openPositions: (db.getOpenPositionCount.get() as { count: number }).count,
        dailyLoss: risk.dailyRealizedLossWei(sc.chain, 0).toString(),
        pnl: db.getPnL({ chain: sc.chain }),
        pnlChartPoints: risk.pnlEvents(0).length,
    };
}

// ---------------------------------------------------------------------------------------------
// Chain driving
// ---------------------------------------------------------------------------------------------

/** Every transaction of the wallet mined at or above `fromBlock`, in nonce order. */
function walletMinedFrom(sc: Scenario, fromBlock: number): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => s.status === 'mined' && s.block !== null && s.block >= fromBlock && (s.tx.from ?? '').toLowerCase() === w)
        .sort((a, b) => a.tx.nonce - b.tx.nonce);
}

/** Mine `n` empty blocks, one every 12 s of fake time. */
async function emptyBlocks(sc: Scenario, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
}

/** The wallet's sells through the scenario's router whose submission index is at or after `from`. */
function sellsAfter(sc: Scenario, from: number): string[] {
    const hashes = new Set(sc.node.submitted.slice(from).map((s) => s.hash));
    return sellsSubmitted(sc)
        .filter((s) => hashes.has(s.hash))
        .map((s) => s.hash);
}

/** Pump the price about 2.25x (another wallet buys with half the pool's ETH) and land the 2x partial sell. */
async function landPartialSell(sc: Scenario): Promise<{ partial: Row; block: number }> {
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    await driveChain(sc, { mode: 'land', until: () => rowsOf(sc, 'partial_sell').length === 1, what: 'the 2x partial sell landing and its row being written' });
    const partial = must(rowsOf(sc, 'partial_sell')[0], 'partial');
    const block = must(
        must(
            sc.node.submitted.find((s) => s.hash === partial.tx_hash),
            'sc.node.submitted.find((s) => s.hash === partial.tx_hash)',
        ).block,
        'sc.node.submitted.find((s) => s.hash === partial.tx_hash).block',
    );
    return { partial, block };
}

/** A deliberate ETH V2 buy on the scenario's live pair, started now. */
function startDeliberateBuy(sc: Scenario<'v2'>): { buy: Promise<string | null>; settled: () => boolean } {
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const buy = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther(sc.ctx.chain.snipeAmount), sc.dex);
    let settled = false;
    buy.then(
        () => (settled = true),
        () => (settled = true),
    );
    return { buy, settled: () => settled };
}

/** The wallet holds none of the token from now on (the pair keeps its reserve). */
function walletHoldsNone(sc: Scenario): void {
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) =>
        encodeResult(['uint256'], [String(args[0]).toLowerCase() === sc.pair.toLowerCase() ? sc.reserves.token : 0n]),
    );
}

function antiRugRegistrations(): number {
    return recordedLogs().filter((l) => l.obj?.op === 'antirug.register').length;
}

describe('AUD-TX-031: a reorged-out partial sell, deliberate buy or sell row leaves the records wrong', () => {
    it(
        'reorged-partial-sell-repaired: a reorged-out take-profit partial sell keeps its sold row and its completed target for good',
        { timeout: 120_000 },
        async (ctx) => {
            // Four target blocks (plan 24-06): since AUD-TX-028's fix (static network) the partial is
            // signed a few fake-clock ticks earlier, while ethers' 250 ms identical-request cache still
            // answers the head from before the approve's block, so its first target is that sealed block
            // and it lands in its second. Four targets keep two of them after the landing block, which the
            // depth-2 re-check below needs (the bundle can still land when the head reaches block + 1).
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { PARTIAL_SELL_TARGETS: '2x:25', ETH_CONFIRM_DEPTH: '2', MEV_BUY_TARGET_BLOCKS: '4' },
            });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const { partial, block } = await landPartialSell(sc);
            const sub = must(
                node.submitted.find((s) => s.hash === partial.tx_hash),
                'node.submitted.find((s) => s.hash === partial.tx_hash)',
            );
            const lastTarget = Math.max(...sub.targetBlocks);
            expect(node.head).toBe(block);
            expect(lastTarget).toBeGreaterThan(block + 1);
            await stepUntilTrue(() => (storedTiers(sc, pos.tradeId) ?? []).includes(0), { what: 'the completed tier being persisted', maxSteps: 2_000 });
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            // The partial's block is replaced by one without it: the wallet holds those tokens again.
            node.reorg({ fromBlock: block, drop: [must(partial.tx_hash, 'partial.tx_hash')] });
            // Depth 2: the re-check reads the receipt once the head reaches block + 1, while the
            // bundle still targets block + 2.
            await emptyBlocks(sc, 1);
            await stepUntilOrFor(() => opLogged('mev.inclusion.reorged', fromLog), 60_000);
            await stepFor(2_000, 50);
            const whileCouldLand = { rowPresent: rowById(sc, partial.id) !== undefined, tierCompleted: (storedTiers(sc, pos.tradeId) ?? []).includes(0) };

            // The bundle's last target block passes with no block holding it.
            const fromSubmit = node.submitted.length;
            while (node.head < lastTarget) await emptyBlocks(sc, 1);
            await stepUntilOrFor(() => opLogged('exit.sell.reorged-row-removed', fromLog), 60_000);
            // The 5 s exit poll sees the price still at about 2.25x.
            await stepUntilOrFor(() => sellsAfter(sc, fromSubmit).length > 0, 30_000);
            const after = {
                rowPresent: rowById(sc, partial.id) !== undefined,
                tierCompleted: (storedTiers(sc, pos.tradeId) ?? []).includes(0),
                partialSellResent: sellsAfter(sc, fromSubmit).length > 0,
            };
            const observedState = {
                whileCouldLand,
                after,
                reorgAlerts: reorgAlerts(fromAlert).length,
                removedRowLogged: removedRowLogged(sc, partial.id, fromLog),
            };

            // closes-finding: AUD-TX-031
            fixedBug(ctx, 'AUD-TX-031', {
                claim: 'reorged-partial-sell-repaired',
                // prettier-ignore
                correct: { whileCouldLand: { rowPresent: true, tierCompleted: true }, after: { rowPresent: false, tierCompleted: false, partialSellResent: true }, reorgAlerts: 1, removedRowLogged: true },
                actual: observedState,
            });
            // Correct-behavior detail: one pending record while it could land, the row removal logged once,
            // the tiers reopened once.
            expect(opEntries('exit.partial.reorged-pending', fromLog)).toHaveLength(1);
            expect(opEntries('exit.sell.reorged-row-removed', fromLog)).toHaveLength(1);
            expect(opEntries('exit.partial.reorged-tiers-reopened', fromLog)).toHaveLength(1);
        },
    );

    it(
        'reorged-deliberate-private-buy-ends-failed: a deliberate buy whose private bundle is reorged out stays pending and armed for good',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const { settled } = startDeliberateBuy(sc);
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'the deliberate buy sending its first private bundle' });
            const buy = must(node.submitted[0], 'buy');
            expect(buy.route).toBe('bundle');
            await stepFor(12_000);
            node.mine({ include: [buy.hash] });
            await stepUntilTrue(() => settled(), { what: 'the deliberate buy settling after its private bundle landed', maxSteps: 20_000 });
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            expect(row.status).toBe('pending');
            expect(monitorArmed(sc, row.id)).toBe(true);
            expect(registeredWithAntiRug(sc, row.id)).toBe(true);
            const buyBlock = must(
                must(
                    node.submitted.find((s) => s.hash === buy.hash),
                    'node.submitted.find((s) => s.hash === buy.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === buy.hash).block',
            );
            const lastTarget = Math.max(...buy.targetBlocks);
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            node.reorg({ fromBlock: buyBlock, drop: [buy.hash] });
            walletHoldsNone(sc);
            // The re-check at the confirmation depth (3): the head reaches buyBlock + 2, the bundle's
            // last target block, so it could still land in this view.
            while (node.head < buyBlock + 2) await emptyBlocks(sc, 1);
            await stepUntilOrFor(() => opLogged('mev.inclusion.reorged', fromLog), 60_000);
            await stepFor(2_000, 50);
            const whileCouldLand = {
                status: must(buyRow(sc), 'buyRow(sc)').status,
                monitorArmed: monitorArmed(sc, row.id),
                antiRugRegistered: registeredWithAntiRug(sc, row.id),
            };
            // Then the chain moves past the last target block.
            while (node.head <= lastTarget) await emptyBlocks(sc, 1);
            await stepUntilOrFor(() => opLogged('mev.inclusion.reorged-failed', fromLog), 60_000);
            const failed = opEntries('mev.inclusion.reorged-failed', fromLog);
            const observedState = {
                whileCouldLand,
                final: {
                    status: must(buyRow(sc), 'buyRow(sc)').status,
                    monitorArmed: monitorArmed(sc, row.id),
                    antiRugRegistered: registeredWithAntiRug(sc, row.id),
                },
                failedLogReason: (failed[0]?.reason as string | undefined) ?? null,
                failedAlert: reorgAlerts(fromAlert).some((m) => /did not land again; recorded failed/.test(m)),
            };

            // closes-finding: AUD-TX-031
            fixedBug(ctx, 'AUD-TX-031', {
                claim: 'reorged-deliberate-private-buy-ends-failed',
                // prettier-ignore
                correct: { whileCouldLand: { status: 'pending', monitorArmed: true, antiRugRegistered: true }, final: { status: 'failed', monitorArmed: false, antiRugRegistered: false }, failedLogReason: 'reorged-out', failedAlert: true },
                actual: observedState,
            });
            // Correct-behavior detail: one failed record for this buy's row and hash.
            expect(failed).toHaveLength(1);
            expect(must(failed[0], 'failed[0]').tradeId).toBe(row.id);
            expect(must(failed[0], 'failed[0]').hash).toBe(buy.hash);
        },
    );

    it(
        'reorged-deliberate-public-buy-ends-failed: a deliberate buy whose public transaction is reorged out stays pending and armed for good',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const { settled } = startDeliberateBuy(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const publicSends = (): Submitted[] => node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet);
            // Both private attempts miss every target block; the guard clears and the public leg sends.
            await stepUntilOrFor(
                () => {
                    const due = node.submitted.filter((s) => s.route === 'bundle' && s.status === 'accepted');
                    if (due.some((s) => s.targetBlocks.includes(node.head + 1))) node.mine({ include: [] });
                    return publicSends().length > 0 || settled();
                },
                600_000,
                200,
            );
            expect(publicSends()).toHaveLength(1);
            const pub = must(publicSends()[0], 'pub');
            node.mine({ include: [pub.hash] });
            await stepUntilTrue(() => settled(), { what: 'the deliberate buy settling after its public transaction was mined', maxSteps: 20_000 });
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            expect(row.status).toBe('pending');
            expect(monitorArmed(sc, row.id)).toBe(true);
            const pubBlock = must(
                must(
                    node.submitted.find((s) => s.hash === pub.hash),
                    'node.submitted.find((s) => s.hash === pub.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === pub.hash).block',
            );
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            node.reorg({ fromBlock: pubBlock, drop: [pub.hash] });
            walletHoldsNone(sc);
            // Past the confirmation depth: the transaction is back in the pool and its 600 s swap
            // deadline has not passed, so it could still land.
            await emptyBlocks(sc, 4);
            await stepFor(2_000, 50);
            const whileCouldLand = {
                status: must(buyRow(sc), 'buyRow(sc)').status,
                monitorArmed: monitorArmed(sc, row.id),
                antiRugRegistered: registeredWithAntiRug(sc, row.id),
            };
            // Blocks follow every 12 s, none holding it, until 11 minutes of fake time passed.
            const end = Date.now() + 11 * 60_000;
            while (Date.now() < end && !opLogged('mev.inclusion.reorged-failed', fromLog)) {
                await stepFor(12_000, 200);
                node.mine({ include: [] });
            }
            await stepFor(2_000, 50);
            const failed = opEntries('mev.inclusion.reorged-failed', fromLog);
            const observedState = {
                whileCouldLand,
                final: {
                    status: must(buyRow(sc), 'buyRow(sc)').status,
                    monitorArmed: monitorArmed(sc, row.id),
                    antiRugRegistered: registeredWithAntiRug(sc, row.id),
                },
                failedLogReason: (failed[0]?.reason as string | undefined) ?? null,
                failedAlert: reorgAlerts(fromAlert).some((m) => /did not land again; recorded failed/.test(m)),
            };

            // closes-finding: AUD-TX-031
            fixedBug(ctx, 'AUD-TX-031', {
                claim: 'reorged-deliberate-public-buy-ends-failed',
                // prettier-ignore
                correct: { whileCouldLand: { status: 'pending', monitorArmed: true, antiRugRegistered: true }, final: { status: 'failed', monitorArmed: false, antiRugRegistered: false }, failedLogReason: 'reorged-out', failedAlert: true },
                actual: observedState,
            });
            // Correct-behavior detail: one failed record for this buy's row and hash.
            expect(failed).toHaveLength(1);
            expect(must(failed[0], 'failed[0]').tradeId).toBe(row.id);
            expect(must(failed[0], 'failed[0]').hash).toBe(pub.hash);
        },
    );

    it(
        'reorged-full-sell-row-removed: a reorged-out full sell keeps its trade row, marked failed, where the money readers count it',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, { mode: 'land', until: () => rowsOf(sc, 'sell').length === 1, what: 'the stop-loss sell landing and its row being written' });
            const sell = must(rowsOf(sc, 'sell')[0], 'sell');
            const sellBlock = must(
                must(
                    node.submitted.find((s) => s.hash === sell.tx_hash),
                    'node.submitted.find((s) => s.hash === sell.tx_hash)',
                ).block,
                'node.submitted.find((s) => s.hash === sell.tx_hash).block',
            );
            await stepFor(10_000);
            expect(node.head).toBe(sellBlock);
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            node.reorg({ fromBlock: sellBlock, drop: [must(sell.tx_hash, 'sell.tx_hash')] });
            await emptyBlocks(sc, 5);
            await stepFor(12_000, 50);
            const alerts = reorgAlerts(fromAlert);
            const observedState = {
                buyRowStatus: must(buyRow(sc), 'buyRow(sc)').status,
                monitorArmed: monitorArmed(sc, pos.tradeId),
                antiRugRegistered: registeredWithAntiRug(sc, pos.tradeId),
                sellRowRemoved: rowById(sc, sell.id) === undefined,
                removedRowLogged: removedRowLogged(sc, sell.id, fromLog),
                alertNamesRemovedRow: alerts.some((m) => m.includes(must(sell.tx_hash, 'sell.tx_hash'))),
                reorgAlerts: alerts.length,
            };

            // closes-finding: AUD-TX-031
            fixedBug(ctx, 'AUD-TX-031', {
                claim: 'reorged-full-sell-row-removed',
                // prettier-ignore
                correct: { buyRowStatus: 'pending', monitorArmed: true, antiRugRegistered: true, sellRowRemoved: true, removedRowLogged: true, alertNamesRemovedRow: true, reorgAlerts: 1 },
                actual: observedState,
            });
            // Correct-behavior detail: one restore record, exit_state kept, the removal logged once.
            expect(opEntries('exit.sell.reorged-restored', fromLog)).toHaveLength(1);
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            expect(opEntries('exit.sell.reorged-row-removed', fromLog)).toHaveLength(1);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'reorged-sales-not-counted-by-money-readers: a reorged-out partial sell and full sell still count as sales in exposure, daily loss and P&L',
        { timeout: 150_000 },
        async (ctx) => {
            // Confirmation depth 10, so both sales are reorged out while their own depth re-checks still
            // wait (a reorg deeper than the confirmation depth is final by design and repaired by none).
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25', ETH_CONFIRM_DEPTH: '10' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const before = await moneyReaders(sc);
            const { partial, block } = await landPartialSell(sc);
            // Then the price falls about 56 percent below its peak, past the 15 percent trailing stop,
            // and the full sell of the rest lands.
            await foreignTrade(sc, { sellTokens: sc.reserves.token / 2n });
            await driveChain(sc, {
                mode: 'land',
                until: () => rowsOf(sc, 'sell').length === 1,
                what: 'the trailing-stop sell landing and its row being written',
            });
            const sell = must(rowsOf(sc, 'sell')[0], 'sell');
            await stepFor(2_000, 50);
            const fromLog = recordedLogs().length;

            // Both sales (and every wallet transaction after the partial) are reorged out, inside the
            // partial's depth window.
            expect(node.head).toBeLessThan(block + 9);
            node.reorg({ fromBlock: block, drop: walletMinedFrom(sc, block).map((s) => s.hash) });
            await emptyBlocks(sc, 12);
            await stepUntilOrFor(() => opEntries('exit.sell.reorged-row-removed', fromLog).length >= 2, 60_000);
            await stepFor(2_000, 50);
            const after = await moneyReaders(sc);
            const observedState = {
                readersAsBefore: JSON.stringify(after) === JSON.stringify(before),
                partialRow: rowById(sc, partial.id) !== undefined,
                sellRow: rowById(sc, sell.id) !== undefined,
            };

            // closes-finding: AUD-TX-031
            fixedBug(ctx, 'AUD-TX-031', {
                claim: 'reorged-sales-not-counted-by-money-readers',
                correct: { readersAsBefore: true, partialRow: false, sellRow: false },
                actual: observedState,
            });
            expect(pos.tradeId).toBe(must(buyRow(sc), 'buyRow(sc)').id);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'a reorged-out exit-time approval is repaired through its sell: the position is restored, the sell row removed, and the next sell approves again first',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            // Plan 24-16 Task 4 (AUD-EXIT-004, D-31): this case needs an exit-time approval, so the buy's own
            // approval (approve-at-buy) is refused once and fails (fixtures/AUD-EXIT-002-position.ts).
            refuseApproveAtBuy(sc);
            const pos = await heldPosition(sc);
            const approvalsBefore = approvalsSubmitted(sc).length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, { mode: 'land', until: () => rowsOf(sc, 'sell').length === 1, what: 'the stop-loss exit approving, then its sell landing' });
            const sell = must(rowsOf(sc, 'sell')[0], 'sell');
            const approvals = approvalsSubmitted(sc).slice(approvalsBefore);
            // Setup fact: the exit approved first (the buy sent no approval), in an earlier block.
            expect(approvals).toHaveLength(1);
            const approveBlock = must(
                must(
                    node.submitted.find((s) => s.hash === must(approvals[0], 'approvals[0]').hash),
                    'node.submitted.find((s) => s.hash === approvals[0].hash)',
                ).block,
                'node.submitted.find((s) => s.hash === approvals[0].hash).block',
            );
            const sellBlock = must(
                must(
                    node.submitted.find((s) => s.hash === sell.tx_hash),
                    'node.submitted.find((s) => s.hash === sell.tx_hash)',
                ).block,
                'node.submitted.find((s) => s.hash === sell.tx_hash).block',
            );
            expect(approveBlock).toBeLessThan(sellBlock);
            await stepFor(2_000, 50);
            const fromLog = recordedLogs().length;
            const fromSubmit = node.submitted.length;

            // The approval's block and everything after it are reorged out: the sell cannot stay on
            // chain without its lower-nonce approval.
            const dropped = walletMinedFrom(sc, approveBlock).map((s) => s.hash);
            expect(dropped).toEqual(expect.arrayContaining([must(approvals[0], 'approvals[0]').hash, must(sell.tx_hash, 'sell.tx_hash')]));
            node.reorg({ fromBlock: approveBlock, drop: dropped });
            await emptyBlocks(sc, 5);
            await stepFor(12_000, 50);

            // Restored through the sell's repair, and the sell's row removed.
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            expect(monitorArmed(sc, pos.tradeId)).toBe(true);
            expect(registeredWithAntiRug(sc, pos.tradeId)).toBe(true);
            expect(rowById(sc, sell.id)).toBeUndefined();
            expect(opEntries('exit.sell.reorged-restored', fromLog)).toHaveLength(1);
            // The restored exit fires again at the fallen price; it re-reads the allowance on chain (back
            // to zero) and approves before it signs a sell.
            const sentAfter = (): Array<{ kind: 'approve' | 'sell'; at: number }> => {
                const approveHashes = new Set(approvalsSubmitted(sc).map((a) => a.hash));
                const sellHashes = new Set(sellsAfter(sc, fromSubmit));
                return node.submitted
                    .slice(fromSubmit)
                    .map((s, i) =>
                        approveHashes.has(s.hash) ? { kind: 'approve' as const, at: i } : sellHashes.has(s.hash) ? { kind: 'sell' as const, at: i } : null,
                    )
                    .filter((x): x is { kind: 'approve' | 'sell'; at: number } => x !== null);
            };
            await stepUntilOrFor(() => sentAfter().length > 0, 60_000);
            expect(sentAfter()[0]?.kind).toBe('approve');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'a reorged-out public-fallback full sell restores the position at once and keeps its row until its swap deadline passes, then removes it',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            // Every private attempt misses; the public fallback's transactions are mined in the next block.
            await driveChain(sc, {
                mode: 'miss',
                until: () => rowsOf(sc, 'sell').length === 1,
                what: 'the public fallback sell landing and its row being written',
            });
            const sell = must(rowsOf(sc, 'sell')[0], 'sell');
            const sub = must(
                node.submitted.find((s) => s.hash === sell.tx_hash),
                'node.submitted.find((s) => s.hash === sell.tx_hash)',
            );
            expect(sub.route).toBe('public');
            await stepFor(2_000, 50);
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            node.reorg({ fromBlock: must(sub.block, 'sub.block'), drop: walletMinedFrom(sc, must(sub.block, 'sub.block')).map((s) => s.hash) });
            await emptyBlocks(sc, 4);
            await stepFor(2_000, 50);
            // Restored at once (pending, monitor and anti-rug re-armed); the transaction is back in the
            // pool and could still land, so its row stays and the one alert says so.
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            expect(monitorArmed(sc, pos.tradeId)).toBe(true);
            expect(registeredWithAntiRug(sc, pos.tradeId)).toBe(true);
            expect(opEntries('exit.sell.reorged-restored', fromLog)).toHaveLength(1);
            expect(rowById(sc, sell.id)).toBeDefined();
            const restoreAlerts = reorgAlerts(fromAlert);
            expect(restoreAlerts).toHaveLength(1);
            expect(restoreAlerts[0]).toMatch(/could still land, so its trade row \d+ is kept/);

            // Blocks follow every 12 s, none holding a transaction of the wallet, until 11 minutes of
            // fake time passed: the swap deadline (600 s) passes and the row is removed.
            const end = Date.now() + 11 * 60_000;
            while (Date.now() < end && rowById(sc, sell.id) !== undefined) {
                await stepFor(12_000, 200);
                node.mine({ include: [] });
            }
            expect(rowById(sc, sell.id)).toBeUndefined();
            expect(removedRowLogged(sc, sell.id, fromLog)).toBe(true);
            expect(reorgAlerts(fromAlert).some((m) => m.includes(must(sell.tx_hash, 'sell.tx_hash')) && /can no longer land/.test(m))).toBe(true);
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );
});
