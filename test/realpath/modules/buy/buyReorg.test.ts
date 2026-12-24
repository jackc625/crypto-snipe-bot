// test/realpath/modules/buy/buyReorg.test.ts
// Phase 28 plan 28-52 (TEST-10): a snipe a reorg takes out of the chain before the confirmation depth
// (src/execution/buyFinality.ts buyFinalityWatch, AUD-TX-012): it lands again, the wallet holds the token anyway, or the
// buy never got its trades row. A buy that never lands again is triage/AUD-TX-012.
//
// Each case runs the real listener and handler on a real launch and drops the mined buy with FakeNode.reorg.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import type { HoldHandle } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, refuseApproveAtBuy, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, blockOf, emptyBlocksUntil, memoryPosition, oneOp, walletBalance } from '../exit/exitWorld.ts';

const TIMEOUT_MS = 120_000;
const LANDED_AGAIN = 'mev.inclusion.relanded-after-reorg';

/** A sniped, armed position whose buy is the wallet's only mined transaction, still short of the confirmation depth. */
async function freshBuy(): Promise<{ sc: Scenario<'v2'>; hash: string; block: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    refuseApproveAtBuy(sc);
    await heldPosition(sc);
    const hash = must(sc.node.submitted[0], 'the buy').hash;
    return { sc, hash, block: blockOf(sc, hash) };
}

describe('a reorged-out snipe that lands again (buyFinalityWatch)', () => {
    it(
        'after the operator was told it is out: the position stays recorded, and a second alert says it landed again and where',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, hash, block } = await freshBuy();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            sc.node.reorg({ fromBlock: block, drop: [hash] });
            // The tokens went back with the buy.
            walletBalance(sc, () => (sc.node.isMined(hash) ? 1_000_000n : 0n));
            await emptyBlocksUntil(
                sc,
                () => opLogged('mev.inclusion.reorged-pending', fromLog) || opLogged('mev.inclusion.reorged-failed', fromLog),
                'the buy being read as out',
            );
            const again = sc.node.mine({ include: [hash] });
            await stepUntilTrue(() => opLogged(LANDED_AGAIN, fromLog), { what: 'the buy landing again', maxSteps: 5_000 });
            expect(oneOp(LANDED_AGAIN, fromLog)).toMatchObject({ hash, block: again });
            const told = alertsSince(fromAlert).filter((m) => m.startsWith('*[REORG]* `') && m.includes('buy '));
            expect(told).toEqual([
                expect.stringContaining('it could still land, so the position stays pending'),
                expect.stringContaining(`buy landed again in block ${String(again)} after being reorged out`),
            ]);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        },
    );

    it('before the repair looked: it is only logged, with no alert', { timeout: TIMEOUT_MS }, async () => {
        // The handler records the buy only after its baseline read, so the repair waits for the row meanwhile.
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { RPC_TIMEOUT_MS: '30000', WATCHDOG_BUDGET_MS: '80000' } });
        await listen(sc);
        let read: HoldHandle | undefined;
        const { buy } = await buyAndMine(sc, {
            beforeMine: (b) => {
                read = sc.node.hold('eth_call', { to: sc.pair, selector: 'getReserves()', after: () => sc.node.isMined(b.hash) });
            },
        });
        const held = must(read, 'the hold');
        await stepUntilTrue(() => held.parkedNow > 0, { what: 'the baseline read of the landed buy' });
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        sc.node.reorg({ fromBlock: blockOf(sc, buy.hash), drop: [buy.hash] });
        sc.node.mine({ include: [] });
        sc.node.mine({ include: [] });
        await stepUntilTrue(() => opLogged('mev.inclusion.reorged', fromLog), { what: 'the re-check finding the buy out', maxSteps: 2_500 });
        const again = sc.node.mine({ include: [buy.hash] });
        await stepFor(500, 50);
        held.release();
        await stepUntilTrue(() => opLogged(LANDED_AGAIN, fromLog), { what: 'the repair', maxSteps: 5_000 });
        expect(oneOp(LANDED_AGAIN, fromLog)).toMatchObject({ hash: buy.hash, block: again });
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[REORG]*'))).toEqual([]);
        expect(buyRow(sc)?.status).toBe('pending');
        await waitAntiRugArmed(sc, { cursorAtLeast: 0 });
    });
});

describe('a reorged-out snipe the wallet holds the token of anyway', () => {
    it('is kept as a held position, and the operator is told to look at it', { timeout: TIMEOUT_MS }, async () => {
        const { sc, hash, block } = await freshBuy();
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        sc.node.reorg({ fromBlock: block, drop: [hash] });
        await emptyBlocksUntil(sc, () => opLogged('mev.inclusion.reorged-held', fromLog), 'the repair reading the balance');
        expect(alertsSince(fromAlert).filter((m) => m.includes('kept as a held position and monitored. Inspect it by hand.'))).toHaveLength(1);
        for (let i = 0; i < 3; i++) {
            await stepFor(12_000, 100);
            sc.node.mine({ include: [] });
        }
        expect(opEntries('mev.inclusion.reorged-failed', fromLog)).toEqual([]);
        expect(buyRow(sc)?.status).toBe('pending');
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
    });
});

describe('a reorged-out snipe that never got its trades row', () => {
    it('has no row for the repair to act on: the repair says so and ends (what stays armed is triage/AUD-BUY-073)', { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await memoryPosition();
        const hash = must(sc.node.submitted[0], 'the buy').hash;
        const fromLog = recordedLogs().length;
        sc.node.reorg({ fromBlock: blockOf(sc, hash), drop: [hash] });
        walletBalance(sc, () => 0n);
        await emptyBlocksUntil(sc, () => opLogged('mev.inclusion.reorged-unbound', fromLog), 'the repair finding no row');
        expect(oneOp('mev.inclusion.reorged-unbound', fromLog)).toMatchObject({ hash, outcome: 'reorged-out' });
        expect(opLogged('mev.inclusion.reorged-pending', fromLog)).toBe(false);
    });
});
