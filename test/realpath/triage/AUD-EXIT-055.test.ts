// test/realpath/triage/AUD-EXIT-055.test.ts
// Phase 28 plan 28-52 (AUD-EXIT-055, found by the coverage-gap tests, NAC-7; TEST-10): the finality repair of a sale recorded
// from chain truth does not follow the live path's rules.
//
// The site: src/exit/attemptRecord.steps.ts closeRecordedSale, onFinality. A full sell that landed while the bot was
// down is recorded at the next start and its close waits for the confirmation depth. When the re-check then finds the
// wallet holding the token, the repair always (1) marks the exit attempt reorged-out, (2) tells the operator that the
// sell can no longer land and that its trade row is removed, and, unless the sale is final, (3) removes the row at once.
// It never asks whether the sale can still land. The live path does (src/exit/fullSell.steps.ts sellFinalityHandler):
// it keeps the row while the sale can still land (reorgedSellState, AUD-TX-031), and a final sale is never called removed.
//
// Proof on the real path (fixtures/AUD-EXIT-055-recorded-sale.ts):
//   - row-removed-while-it-can-land: the bot's public fallback sell (a 600 s swap deadline, back in the public pool after
//     the reorg) is reorged out. Correct: its row stays, and it is there when the sale lands again. Today the row is
//     deleted at once and the sale that lands again leaves no sale row (its proceeds are missing from the records).
//   - final-sale-called-removed: the sale is final at the depth, but another holder sent the wallet the token. Correct: the
//     position is restored, the sale's row and its attempt stay as landed, and no alert says otherwise. Today the attempt
//     is marked reorged-out and the alert says the row, which stays, is removed.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepFor, type Scenario } from '../harness/world.ts';
import { incomingHolder } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { saleRecordedAtRestart } from './fixtures/AUD-EXIT-055-recorded-sale.ts';

const TIMEOUT_MS = 180_000;

async function blocksUntil(sc: Scenario, until: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 12 && !until(); i++) {
        await stepFor(12_000, 50);
        sc.node.mine({ include: [] });
    }
    await stepFor(1_000, 50);
    if (!until()) throw new Error(`setup: ${what} did not happen within 12 blocks`);
}

function saleRows(sc: Scenario, hash: string): number {
    return (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action != 'buy' AND tx_hash = ?").get(hash) as { n: number }).n;
}

function attemptState(sc: Scenario): string {
    return (sc.graph.db.prepare('SELECT state FROM exit_attempts ORDER BY id DESC').get() as { state: string }).state;
}

function saidRemoved(from: number): boolean {
    return recordedAlerts()
        .slice(from)
        .some((a) => a.message.includes('The sell can no longer land') && a.message.includes('is removed'));
}

describe('AUD-EXIT-055: a sale recorded from chain truth is misreported when its finality re-check finds the wallet holding the token', () => {
    it(
        'row-removed-while-it-can-land: a recorded public sell reorged out within its swap deadline has its sale row deleted at once, and lands again with no row',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const { sc, sale } = await saleRecordedAtRestart();
            expect(saleRows(sc, sale.hash)).toBe(1);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            await blocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the reorged-out sale restoring the position');
            // The wallet holds the token again, so the position is held and monitored again.
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            const whileItCanLand = saleRows(sc, sale.hash);
            await settleAntiRugArming(sc, 1);
            sc.node.mine({ include: [sale.hash] });
            expect(sc.node.succeeded(sale.hash)).toBe(true);
            await stepFor(24_000, 100);
            knownBug(ctx, 'AUD-EXIT-055', {
                claim: 'row-removed-while-it-can-land',
                correct: { saleRowsWhileItCanLand: 1, saleRowsOnceItLandedAgain: 1, alertSaysRemoved: false },
                observed: { saleRowsWhileItCanLand: 0, saleRowsOnceItLandedAgain: 0, alertSaysRemoved: true },
                actual: {
                    saleRowsWhileItCanLand: whileItCanLand,
                    saleRowsOnceItLandedAgain: saleRows(sc, sale.hash),
                    alertSaysRemoved: saidRemoved(fromAlert),
                },
                expectedPlain: 'A sale that a reorg took out keeps its record while it can still land, and has it when it lands again.',
                actualPlain: 'The record is deleted at once and the operator is told the sale can no longer land; it lands again with no record.',
            });
        },
    );

    it(
        'final-sale-called-removed: a recorded sale that is final, while another holder sent the wallet the token, is marked reorged out and its kept row is reported removed',
        { timeout: TIMEOUT_MS },
        async (ctx) => {
            const { sc, pos, sale } = await saleRecordedAtRestart();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const holder = incomingHolder(sc, { bought: pos.bought, holding: pos.bought });
            const t = await holder.send(pos.bought / 2n);
            sc.node.mine({ include: [t.hash] });
            await blocksUntil(sc, () => opLogged('exit.sell.reorged-restored', fromLog), 'the held position being restored at the depth');
            expect(sc.node.succeeded(sale.hash)).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, 1);
            knownBug(ctx, 'AUD-EXIT-055', {
                claim: 'final-sale-called-removed',
                correct: { saleRows: 1, attempt: 'landed', alertSaysRemoved: false },
                observed: { saleRows: 1, attempt: 'reorged-out', alertSaysRemoved: true },
                actual: { saleRows: saleRows(sc, sale.hash), attempt: attemptState(sc), alertSaysRemoved: saidRemoved(fromAlert) },
                expectedPlain: 'A final sale stays recorded as landed, and no alert says its record is removed.',
                actualPlain: 'The exit attempt is marked reorged out and the alert says the sale row, which stays, is removed.',
            });
        },
    );
});
