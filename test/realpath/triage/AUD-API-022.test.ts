// test/realpath/triage/AUD-API-022.test.ts
// Phase 24 plan 24-28 Task 2 (OD-65, D-48, D-06): AUD-API-022 (24-REVIEW.md WR-39), "given up at budget" is not
// final: a sell can still be signed after the job marks the position failed-held budget-expired.
//
// The site (src/exitEngine.ts executeFullSell's sell builder, src/api/emergencyJob.ts runPosition): the dashboard
// sell's budget is checked when the swap's locked body starts and in the sell builder, before the strategy's own
// async work (its nonce and fee reads) and its signature. A budget that expires during that work still lets the sell
// be signed and sent. The job polls every 250 ms; it sees the budget expired with no sell signed, marks the row
// failed-held budget-expired and the job can read finished while that sell is in flight; if it lands the row
// silently flips to sold (the late writer writes only a closing outcome).
//
// Proof on the real path: a real snipe bought and armed on the simulated ETH chain whose approve-at-buy was refused,
// so its exit needs an exit-time approval (the budget starts right before that approval is signed); the real
// dashboard server with the real login and the real route. Once the approval is submitted a test op takes the wallet
// (the graph's own nonce lock, priority lane) and holds it until six seconds before the budget ends (the lock-wait
// bound is raised above the budget, so the wait itself never ends the exit). The sell's body then starts inside its
// budget, its checks pass, and the strategy's nonce read (eth_getTransactionCount of the wallet) is parked on the
// node until three seconds after the budget ended (nine seconds, inside RPC_TIMEOUT_MS). Measured: the row while the
// read is parked past the budget, the sells signed and submitted after the read is answered, and the row after.
//   Correct: the row reads failed-held budget-expired, nothing is signed after the budget ended, and the row stays
//            failed-held budget-expired.
//   Observed before the 24-28 fix: the row reads failed-held budget-expired, then the sell is signed and submitted,
//            lands, and the row flips to sold.
// Since the fix, the private sell's onSigned hook (called by the strategy after it signed an attempt and before any
// send, inside the sell's wallet lock) checks the budget first, so an attempt signed after the budget ended is never
// sent; the job's late writer always writes the exit's final outcome: the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { Submitted } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { holdWalletLock, isApproveOf, openEmergencyDash, positionOf, senderOf } from './fixtures/AUD-API-004-emergency.ts';
import { jobOf } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { decodeSellRaw, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** A reconcile's longest run (reconcileInclusionBoundMs): MEV_CONFIRM_WINDOW_MS 45 s + 4 x RPC_TIMEOUT_MS 15 s. */
const CONFIRM_BOUND_MS = 45_000 + 4 * 15_000;
/** The eth budget (src/utils/exitBudget.ts dashboardSellBudgetMs), as AUD-API-004.test.ts computes it. */
const ETH_BUDGET_MS = 3 * 12_000 + 15_000 + CONFIRM_BOUND_MS + (CONFIRM_BOUND_MS + 15_000) + 60_000;

function approvalsOf(sc: Scenario, token: string, from: number): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => senderOf(s) === wallet && isApproveOf(s, token));
}

function sellsOf(sc: Scenario, from: number): Submitted[] {
    const router = sellRouterOf(sc);
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => senderOf(s) === wallet && decodeSellRaw(s.raw, router, sc.token) !== null);
}

describe('AUD-API-022: a sell can still be signed after the job gave the position up at its budget', () => {
    it(
        'sell-signed-after-budget-expired: a budget that ends while the strategy reads the nonce still lets the sell be signed and sent',
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...LOOPBACK_DASHBOARD_ENV, NONCE_LOCK_PRIORITY_WAIT_MS: String(ETH_BUDGET_MS + 60_000) },
            });
            refuseApproveAtBuy(sc);
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
            await stepFor(5_000);
            installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
            expect(opEntries('approval.at-buy.failed').length).toBeGreaterThanOrEqual(1);
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;

            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const p = d.press();
            await driveChain(sc, { mode: 'land', until: () => approvalsOf(sc, sc.token, from).length > 0, what: 'the exit-time approval' });
            const budgetStart = Date.now();
            const holder = await holdWalletLock(sc);
            await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: 'the test op holding the wallet after the approval' });

            let released = false;
            const nonceRead = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: () => released });
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() >= budgetStart + ETH_BUDGET_MS - 6_000,
                what: 'six seconds before the budget ends',
                maxVirtualMs: ETH_BUDGET_MS + 10_000,
            });
            holder.release();
            released = true;
            await driveChain(sc, { mode: 'land', until: () => nonceRead.parkedNow > 0, what: "the sell's nonce read parked" });
            const sellsBefore = sellsOf(sc, from).length;
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() >= budgetStart + ETH_BUDGET_MS + 3_000,
                what: 'three seconds after the budget ended',
            });
            const atExpiry = positionOf(await jobOf(d, must(p.reply(), 'p.reply()')), tradeId);
            nonceRead.release();
            await driveChain(sc, {
                mode: 'land',
                until: () => buyRow(sc)?.status === 'sold' || sellsOf(sc, from).length > sellsBefore,
                what: 'a sell after the read is answered',
                maxVirtualMs: 30_000,
            }).catch(() => undefined);
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the late sell landing', maxVirtualMs: 30_000 }).catch(
                () => undefined,
            );
            await stepFor(3_000);
            const after = positionOf(await jobOf(d, must(p.reply(), 'p.reply()')), tradeId);

            // closes-finding: AUD-API-022
            fixedBug(ctx, 'AUD-API-022', {
                claim: 'sell-signed-after-budget-expired',
                correct: { atExpiry: ['failed-held', 'budget-expired'], sellsAfterExpiry: 0, after: ['failed-held', 'budget-expired'] },
                actual: {
                    atExpiry: [atExpiry?.state ?? null, atExpiry?.reason ?? null],
                    sellsAfterExpiry: sellsOf(sc, from).length - sellsBefore,
                    after: [after?.state ?? null, after?.reason ?? null],
                },
            });
        },
    );
});
