// test/realpath/modules/exit/fullSellEntry.test.ts
// Phase 28 plan 28-52 (TEST-10): executeFullSell's own steps around a sale (src/exit/fullSell.ts): the dashboard budget it checks at
// every wallet-lock body (D-48), and the token's sell lock when a second anti-rug exit arrives (D-03).
//
// Each case runs the real executeFullSell on a real position bought by the bot. The sale itself is
// characterization/fullSellLocked.test.ts; budgets that run out are triage/AUD-API-022 and AUD-API-032.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { stepUntilTrue } from '../../harness/world.ts';
import { driveChain, incomingHolder } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { allowanceInPlace, armedV2, minedSell, oneOp, sellsFrom, startSell } from './exitWorld.ts';

const TIMEOUT_MS = 180_000;

describe('Emergency Sell All with its budget (executeFullSell, the budget at each lock body)', () => {
    it(
        'the private sell misses and tokens arrived meanwhile, so the public fallback must approve more first: the budget its sell started covers that approval, and everything held is sold',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            const { createExitBudget, dashboardSellBudgetMs } = await import('../../../../src/exit/exitBudget.ts');
            // As the dashboard job makes it (src/api/emergencyJob.ts).
            const budget = createExitBudget(dashboardSellBudgetMs(sc.ctx, 1));
            const holder = incomingHolder(sc, { bought: pos.bought, holding: pos.bought });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const sell = startSell(sc, 'operator-emergency', { kind: 'trade', tradeId: pos.tradeId }, { budget });
            await stepUntilTrue(() => sellsFrom(sc, fromSubmit).length === 1, { what: 'the private sell', maxSteps: 20_000 });
            // The bought amount was approved right after the buy, so the clock starts at the sell, not at an approval.
            expect(budget.startedBy).toBe('sell-acquisition');
            const arrived = pos.bought / 4n;
            const transfer = await holder.send(arrived);
            sc.node.mine({ include: [transfer.hash] });
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the emergency exit ending' });

            expect(sell.result()).toBe(true);
            const approvals = approvalsSubmitted(sc).filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit);
            expect(approvals.map((a) => [a.route, a.amount])).toEqual([['public', pos.bought + arrived]]);
            const sale = minedSell(sc, fromSubmit);
            expect(sale).toMatchObject({ route: 'public', amountIn: pos.bought + arrived });
            expect(must(approvals[0], 'the approval').nonce).toBeLessThan(sale.nonce);
            expect(budget.sellSigned).toBe(true);
            expect(opLogged('exit.dashboard-sell.stopped', fromLog)).toBe(false);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});

describe("a second anti-rug exit of a token whose anti-rug exit is running (executeFullSell, the token's sell lock)", () => {
    it('is refused, not queued: it reports the running exit, signs nothing, and the running one sells once', { timeout: TIMEOUT_MS }, async () => {
        const { sc, pos } = await armedV2();
        allowanceInPlace(sc);
        const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
        const fromSubmit = sc.node.submitted.length;
        const hold = sc.node.hold('eth_call', { selector: 'allowance(address,address)', to: sc.token });
        const first = startSell(sc, 'anti-rug', ref);
        await stepUntilTrue(() => hold.parkedNow === 1, { what: 'the running anti-rug exit' });
        const fromLog = recordedLogs().length;
        const report = { sold: null, reason: null };
        const second = startSell(sc, 'anti-rug', ref, { report });
        await stepUntilTrue(second.done, { what: 'the second exit ending' });
        expect(second.result()).toBe(false);
        expect(report).toEqual({ sold: false, reason: 'sell lock held by the anti-rug exit' });
        expect(oneOp('exit.sell-lock.held', fromLog)).toMatchObject({ reason: 'anti-rug', holder: 'anti-rug' });
        expect(opEntries('exit.antirug.upgraded-inflight', fromLog)).toEqual([]);

        hold.release();
        await driveChain(sc, { mode: 'land', until: first.done, what: 'the running exit selling' });
        expect(first.result()).toBe(true);
        expect(minedSell(sc, fromSubmit).amountIn).toBe(pos.bought);
        expect(sellsFrom(sc, fromSubmit)).toHaveLength(1);
    });
});
