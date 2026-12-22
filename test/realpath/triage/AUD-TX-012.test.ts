// test/realpath/triage/AUD-TX-012.test.ts
// Phase 24 plan 24-05 Task 3 (R3, RED first; card OD-54 / D-04): AUD-TX-012, inclusion is decided at
// one confirmation with no reorg handling: a reorged-out buy or sell stays recorded as included and
// its hash is never re-checked.
//
// The sites (re-read at HEAD): src/utils/mevStrategies/reconciliation.ts submitWithReconciliation
// returns the signed hash as soon as the strategy's native confirm says included (the Flashbots
// library answers BundleIncluded once the target block holds the bundle, depth 1), and
// reconcileInclusion returns 'included' on the first status-1 receipt. The callers then act on it
// for good: the buy handlers (src/bot.ts) write the pending trades row and arm the exit monitor and
// anti-rug; the full sell (src/exitEngine.ts executeFullSell) records the sell row and tears the
// position down. Nothing records the inclusion block hash or reads the receipt again.
//
// The reorg is driven at the RPC surface with FakeNode.reorg (plan 24-03 Task 2,
// test/realpath/harnessReorg.test.ts): the inclusion block is replaced by one without the dropped
// transaction (new block hash, its receipt and logs gone, the wallet's nonce back). Contract reads
// follow the scenario table, so a test that needs the wallet's token balance after the reorg
// re-programs it.
//
// Three claims, each in its own test (24-02: one claim per test):
//   - inclusion-not-rechecked-after-reorg: a snipe lands in block N and is armed; block N is reorged
//     out and the same signed transaction lands again in the next block. Correct: the inclusion is
//     re-checked at the confirmation depth and found in a different block, logged
//     (mev.inclusion.reorged) and alerted once. Today: nothing notices.
//   - reorged-buy-state-repaired (review L129@0b6e6a0, suggestion L135): a snipe lands and is armed;
//     a second launch's snipe then takes the wallet's nonce lock and keeps it (its bundle misses
//     every slot); the first buy is reorged out, the wallet's balance of the first token reads 0
//     and the chain moves past the first bundle's last target block. Correct: the first buy row
//     ends failed, the reason reorged-out is in the mev.inclusion.reorged-failed log line and in the
//     alert, its exit monitor and anti-rug registration are stopped, one alert, and the second
//     operation still completes. The trades table has no reason column (src/utils/dbSchema.ts), so
//     the reason is read from the log and the alert. Today: the row stays pending and armed.
//   - reorged-sell-position-restored: a full routine sell lands and the position is torn down; the
//     sell is reorged out, so the wallet holds the position again. Correct: the buy row is back to
//     pending, the exit monitor and anti-rug are re-armed, one alert. Today: torn down for good.
//
// Phase 24 plan 24-05 (OD-54, D-04): converted to fixedBug. The shared reconciliation reports an
// inclusion as provisional and re-checks it at <PREFIX>_CONFIRM_DEPTH (reconciliation.ts
// startInclusionRecheck); the buy handlers (src/bot.ts buyFinalityWatch) and the full sell
// (src/exitEngine.ts executeFullSell, restoreHeldAfterReorg) repair their state from the outcome,
// without the nonce lock.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
// Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): approve-at-buy would take the wallet lock and, once
// landed, a block at the buy's next nonce (pinning the buy's block against the reorgs made here); these
// tests are not about it, so refuseApproveAtBuy makes it fail at once (contained and alerted; the alert
// names no reorg), while the buy is still the wallet's last transaction and nothing else holds the lock.
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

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

/** The wallet's bundle transactions still waiting. */
function waitingBundles(sc: Scenario): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === wallet);
}

/**
 * Drive the chain one 12 s slot at a time (50 ms fake steps) until `until()` holds or `maxMs` of fake
 * time passed: each slot mines one block; with `land`, it holds the wallet's waiting bundle
 * transaction at the wallet's next nonce that targets that block, otherwise it holds nothing.
 */
async function slots(sc: Scenario, opts: { land: boolean; until: () => boolean; maxMs: number }): Promise<void> {
    const end = Date.now() + opts.maxMs;
    let nextSlot = Date.now() + 12_000;
    while (!opts.until() && Date.now() < end) {
        await stepFor(50, 50);
        if (Date.now() < nextSlot) continue;
        nextSlot = Date.now() + 12_000;
        const next = sc.node.head + 1;
        const expected = sc.node.minedCount(sc.wallet.address);
        const land = opts.land
            ? waitingBundles(sc)
                  .filter((s) => s.tx.nonce === expected && s.targetBlocks.includes(next))
                  .slice(-1)
            : [];
        sc.node.mine({ include: land.map((s) => s.hash) });
    }
}

describe('AUD-TX-012: inclusion decided at one confirmation, never re-checked', () => {
    it(
        'inclusion-not-rechecked-after-reorg: a landed snipe whose block is reorged out and which lands again in another block is never re-checked',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const { buy } = await buyAndMine(sc, {
                beforeMine: () => {
                    refuseApproveAtBuy(sc);
                },
            });
            const buyBlock = must(
                must(
                    node.submitted.find((s) => s.hash === buy.hash),
                    'node.submitted.find((s) => s.hash === buy.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === buy.hash).block',
            );
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            expect(row.status).toBe('pending');
            expect(node.head).toBe(buyBlock);
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            // Block N is replaced by one without the buy; the same signed transaction lands in N + 1.
            node.reorg({ fromBlock: buyBlock, drop: [buy.hash] });
            await stepFor(12_000, 50);
            expect(node.mine({ include: [buy.hash] })).toBe(buyBlock + 1);
            // Blocks follow every 12 s, well past the confirmation depth of the relanded inclusion.
            for (let i = 0; i < 5; i++) {
                await stepFor(12_000, 50);
                node.mine({ include: [] });
            }
            await stepFor(12_000, 50);
            const reorgLogged = opLogged('mev.inclusion.reorged', fromLog);
            const alerts = reorgAlerts(fromAlert).length;

            // closes-finding: AUD-TX-012
            fixedBug(ctx, 'AUD-TX-012', {
                claim: 'inclusion-not-rechecked-after-reorg',
                correct: { reorgLogged: true, reorgAlerts: 1 },
                actual: { reorgLogged, reorgAlerts: alerts },
            });
            // Correct-behavior detail: one mev.inclusion.reorged record, relanded from block N to N + 1;
            // the position stays exactly as the inclusion left it (pending, monitored, registered).
            const reorged = opEntries('mev.inclusion.reorged', fromLog);
            expect(reorged).toHaveLength(1);
            expect(must(reorged[0], 'reorged[0]').outcome).toBe('relanded');
            expect(must(reorged[0], 'reorged[0]').fromBlock).toBe(buyBlock);
            expect(must(reorged[0], 'reorged[0]').toBlock).toBe(buyBlock + 1);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            expect(monitorArmed(sc, row.id)).toBe(true);
            expect(registeredWithAntiRug(sc, row.id)).toBe(true);
        },
    );

    it(
        'reorged-buy-state-repaired: a landed snipe reorged out for good while another wallet operation holds the lock stays recorded and armed',
        { timeout: 90_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const b = secondLaunch(sc);
            await listen(sc);
            const { buy } = await buyAndMine(sc, {
                beforeMine: () => {
                    refuseApproveAtBuy(sc);
                },
            });
            const buyBlock = must(
                must(
                    node.submitted.find((s) => s.hash === buy.hash),
                    'node.submitted.find((s) => s.hash === buy.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === buy.hash).block',
            );
            const lastTarget = Math.max(...buy.targetBlocks);
            await waitAntiRugArmed(sc);
            const row = must(buyRow(sc), 'buyRow(sc)');
            expect(row.status).toBe('pending');
            expect(monitorArmed(sc, row.id)).toBe(true);
            expect(registeredWithAntiRug(sc, row.id)).toBe(true);

            // The second wallet operation: token B launches and the bot's snipe of B takes the wallet's
            // nonce lock (31 s after the first, past the 30 s snipe cooldown); its bundle is not included,
            // so the escalation keeps the lock.
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(
                () => node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(b.dex.factoryAddress.toLowerCase())),
                {
                    what: 'the listener subscribing to the second factory',
                },
            );
            await stepFor(31_000, 100);
            expect(node.head).toBe(buyBlock);
            await b.fire();
            await stepUntilTrue(() => waitingBundles(sc).some((s) => s.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase()), {
                what: 'the snipe of token B sending its bundle',
            });
            const bRow = (): unknown => sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(b.token.toLowerCase());
            const fromLog = recordedLogs().length;
            const fromAlert = harnessState().alerts.length;

            // The first buy is reorged out; the wallet holds none of token A; the chain moves past the
            // first bundle's last target block (no block holds token B's bundle).
            node.reorg({ fromBlock: buyBlock, drop: [buy.hash] });
            node.setRead(sc.token, 'balanceOf(address)', ({ args }) =>
                encodeResult(['uint256'], [String(args[0]).toLowerCase() === sc.pair.toLowerCase() ? sc.reserves.token : 0n]),
            );
            while (node.head <= lastTarget) node.mine({ include: [] });
            // A bounded window of fake time while token B's escalation keeps the lock.
            await slots(sc, { land: false, until: () => opLogged('mev.inclusion.reorged-failed', fromLog), maxMs: 90_000 });
            const secondStillRunning = bRow() === undefined && !opLogged('buy.snipe.fail-clean', fromLog);
            const failed = opEntries('mev.inclusion.reorged-failed', fromLog);
            const alerts = reorgAlerts(fromAlert);
            const observedState = {
                firstRowStatus: must(buyRow(sc), 'buyRow(sc)').status,
                reorgFailedLogReason: (failed[0]?.reason as string | undefined) ?? null,
                reorgAlertSaysReorgedOut: alerts.some((m) => /reorged out/i.test(m)),
                monitorArmed: monitorArmed(sc, row.id),
                antiRugRegistered: registeredWithAntiRug(sc, row.id),
                alerts: alerts.length,
            };
            // Token B's operation then completes: its next attempt lands.
            await slots(sc, { land: true, until: () => bRow() !== undefined || opLogged('buy.snipe.fail-clean', fromLog), maxMs: 600_000 });
            const secondOpCompleted = bRow() !== undefined || opLogged('buy.snipe.fail-clean', fromLog);

            // closes-finding: AUD-TX-012
            fixedBug(ctx, 'AUD-TX-012', {
                claim: 'reorged-buy-state-repaired',
                // prettier-ignore
                correct: { firstRowStatus: 'failed', reorgFailedLogReason: 'reorged-out', reorgAlertSaysReorgedOut: true, monitorArmed: false, antiRugRegistered: false, alerts: 1, secondOpCompleted: true },
                actual: { ...observedState, secondOpCompleted },
            });
            // Correct-behavior detail: the repair ran while token B's snipe still held the lock (B had
            // neither landed nor failed clean); one mev.inclusion.reorged-failed record for this buy's
            // row and hash; the one alert is the reorged-out one.
            expect(secondStillRunning).toBe(true);
            expect(failed).toHaveLength(1);
            expect(must(failed[0], 'failed[0]').tradeId).toBe(row.id);
            expect(must(failed[0], 'failed[0]').hash).toBe(buy.hash);
            expect(alerts).toHaveLength(1);
            // Token B's landed buy arms its anti-rug registration (the second after token A's), which
            // re-subscribes the anti-rug socket; let that traffic settle before teardown destroys the
            // socket under it (plan notes: settle subscriptions before teardown).
            if (bRow() !== undefined) await settleAntiRugArming(sc, 2);
        },
    );

    it(
        'reorged-sell-position-restored: a landed full sell whose block is reorged out leaves the still-held position torn down',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, { mode: 'land', until: () => sellsSubmitted(sc).some((s) => node.isMined(s.hash)), what: 'the stop-loss sell landing' });
            const sell = must(sellsSubmitted(sc).filter((s) => node.isMined(s.hash))[0], 'the mined sell');
            const sellBlock = must(
                must(
                    node.submitted.find((s) => s.hash === sell.hash),
                    'node.submitted.find((s) => s.hash === sell.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === sell.hash).block',
            );
            await stepFor(10_000);
            expect(node.head).toBe(sellBlock);
            const tornDown = exitStateRow(sc, pos.tradeId) === undefined;
            const fromAlert = harnessState().alerts.length;

            // The sell block is replaced by one without the sell: the wallet holds the whole position
            // again (installSellPath's balanceOf counts only mined sells). Blocks follow every 12 s, and
            // none holds a sell (a re-armed exit's new sell never lands in this window).
            node.reorg({ fromBlock: sellBlock, drop: [sell.hash] });
            for (let i = 0; i < 5; i++) {
                await stepFor(12_000, 50);
                node.mine({ include: [] });
            }
            await stepFor(12_000, 50);
            const alerts = reorgAlerts(fromAlert).length;

            // closes-finding: AUD-TX-012
            fixedBug(ctx, 'AUD-TX-012', {
                claim: 'reorged-sell-position-restored',
                correct: { tradeStatus: 'pending', monitorArmed: true, antiRugRegistered: true, alerts: 1 },
                // prettier-ignore
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                actual: { tradeStatus: buyRow(sc)!.status, monitorArmed: monitorArmed(sc, pos.tradeId), antiRugRegistered: registeredWithAntiRug(sc, pos.tradeId), alerts },
            });
            // Correct-behavior detail: the close at depth 1 was pending (since the AUD-EXIT-020 fix the
            // exit_state row waits for the confirmation depth), and the restore undid it (one
            // exit.sell.reorged-restored record; exit_state exists); since the AUD-TX-031 fix
            // (REORG-REVIEW-01) the reorged-out sell's row is removed, not kept as 'failed'.
            expect(tornDown).toBe(false);
            expect(opEntries('exit.sell.reorged-restored')).toHaveLength(1);
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            const sellRow = sc.graph.db.prepare('SELECT status FROM trades WHERE tx_hash = ?').get(sell.hash) as { status: string } | undefined;
            expect(sellRow).toBeUndefined();
        },
    );
});
