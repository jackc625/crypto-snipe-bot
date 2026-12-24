// test/realpath/triage/AUD-API-032.test.ts
// Phase 24 plan 24-28 slice 2 (OD-65, D-48, D-06): AUD-API-032, the public fallback sell of a dashboard (Emergency
// Sell All) exit checks its budget only when its locked body starts, so it can still be signed and broadcast after the
// job gave the position up at its budget. The same window AUD-API-022 (24-REVIEW.md WR-39) closed on the private sell.
//
// The site (src/exitEngine.ts executePublicFallbackSell, and executePublicFallbackSellV3 the same): a dashboard sell's
// budget is checked when each locked body of the exit starts (executeFullSell's atBody), the fallback sell's body
// included. After that check the body reads the node (the fee overrides, then the populate: nonce and gas, each
// bounded by RPC_TIMEOUT_MS) and only then signs, records and broadcasts the sell, with no budget check in between. A
// budget that ends during those reads still lets the fallback sell go out after the job marked the row failed-held
// budget-expired; since AUD-API-022 the late writer records the exit's outcome, so the row then flips to sold.
//
// Proof on the real path: a real snipe bought and armed on the simulated ETH V2 chain (fixtures/AUD-API-001-dashboard-
// sell.ts heldPosition); the real dashboard server with the real login and the real Emergency Sell All route. The
// private leg's strategy fails before it signs anything (its nonce read of the wallet is refused once: a not-landed
// escalation with no signed attempt, as a fee ceiling or an RPC failure before the first signature gives), so no sell
// is signed and the job's sell reaches its public fallback; at its budget the job gives the row up (nothing signed).
// The fallback's allowance read is parked while a test op takes the wallet (the graph's own nonce lock, priority lane;
// the lock-wait bound is raised above the budget, so the wait itself never ends the exit), and the test op holds it
// until six seconds before the budget ends. The fallback's swap body then starts inside the budget, its check passes,
// and its nonce read (eth_getTransactionCount of the wallet, the populate) is parked on the node until three seconds
// after the budget ended (inside RPC_TIMEOUT_MS). Measured: the row while the read is parked past the budget, the
// public sells submitted after the read is answered, and the row after.
//   Correct:  the row reads failed-held budget-expired, no public sell is submitted after the budget ended, and the
//             row stays failed-held budget-expired.
//   Observed before the 24-28 fix: the row reads failed-held budget-expired, then the fallback sell is signed and
//             submitted, lands, and the row flips to sold.
// Since the fix, executeFullSell passes the public fallbacks (V2 and V3) a hook that runs right after the fallback sell
// is signed and before anything of it is sent (the takeover path too): it checks the budget (ExitAbort
// 'budget-expired', nothing broadcast) and, when the check passes, marks the sell signed in the same step. The claim
// below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { holdWalletLock, openEmergencyDash, positionOf, senderOf } from './fixtures/AUD-API-004-emergency.ts';
import { jobOf } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** A reconcile's longest run (reconcileInclusionBoundMs): MEV_CONFIRM_WINDOW_MS 45 s + 4 x RPC_TIMEOUT_MS 15 s. */
const CONFIRM_BOUND_MS = 45_000 + 4 * 15_000;
/** The eth budget (src/utils/exitBudget.ts dashboardSellBudgetMs), as AUD-API-004.test.ts computes it. */
const ETH_BUDGET_MS = 3 * 12_000 + 15_000 + CONFIRM_BOUND_MS + (CONFIRM_BOUND_MS + 15_000) + 60_000;

function sellsOf(sc: Scenario, from: number, route?: string): Submitted[] {
    const router = sellRouterOf(sc);
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .slice(from)
        .filter((s) => senderOf(s) === wallet && decodeSellRaw(s.raw, router, sc.token) !== null && (route === undefined || s.route === route));
}

describe('AUD-API-032: the public fallback sell can still be signed after the job gave the position up at its budget', () => {
    it(
        'fallback-signed-after-budget-expired: a budget that ends while the fallback sell reads the nonce still lets it be signed and sent',
        { timeout: 600_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...LOOPBACK_DASHBOARD_ENV, NONCE_LOCK_PRIORITY_WAIT_MS: String(ETH_BUDGET_MS + 60_000) },
            });
            const pos = await heldPosition(sc);
            const tradeId = pos.tradeId;

            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            let pressed = false;
            // The private leg's strategy fails before it signs anything: its nonce read of the wallet is refused once.
            const privateNonce = sc.node.failNext('eth_getTransactionCount', { to: sc.wallet.address, times: 1, after: () => pressed });
            const p = d.press();
            pressed = true;
            // The budget's clock starts when the exit's first sell body starts (no approval is needed): right before the
            // strategy's nonce read.
            await driveChain(sc, { mode: 'miss', until: () => privateNonce.fired >= 1, what: "the private sell's nonce read refused" });
            const budgetStart = Date.now();
            // The private leg misses; the fallback quotes, then reads the router's allowance before its swap lock.
            const allowanceRead = sc.node.hold('eth_call', {
                selector: 'allowance(address,address)',
                to: sc.token,
                after: () => opEntries('exit.fallback.public.submit', fromLog).length > 0,
            });
            await driveChain(sc, {
                mode: 'miss',
                until: () => allowanceRead.parkedNow > 0,
                what: "the fallback's allowance read parked",
                maxVirtualMs: ETH_BUDGET_MS,
            });
            // Setup facts: the private leg signed nothing (not landed, no bundle), and the fallback began well inside the
            // budget.
            expect(opEntries('exit.private.not-landed', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(sellsOf(sc, from)).toHaveLength(0);
            expect(Date.now()).toBeLessThan(budgetStart + ETH_BUDGET_MS - 10_000);
            const holder = await holdWalletLock(sc);
            await driveChain(sc, { mode: 'miss', until: () => holder.holding(), what: 'the test op holding the wallet' });
            allowanceRead.release();

            let released = false;
            const nonceRead = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: () => released });
            await driveChain(sc, {
                mode: 'miss',
                until: () => Date.now() >= budgetStart + ETH_BUDGET_MS - 6_000,
                what: 'six seconds before the budget ends',
                maxVirtualMs: ETH_BUDGET_MS + 10_000,
            });
            holder.release();
            released = true;
            await driveChain(sc, { mode: 'miss', until: () => nonceRead.parkedNow > 0, what: "the fallback sell's nonce read parked" });
            const publicBefore = sellsOf(sc, from, 'public').length;
            await driveChain(sc, {
                mode: 'miss',
                until: () => Date.now() >= budgetStart + ETH_BUDGET_MS + 3_000,
                what: 'three seconds after the budget ended',
            });
            const atExpiry = positionOf(await jobOf(d, must(p.reply(), 'p.reply()')), tradeId);
            nonceRead.release();
            await driveChain(sc, {
                mode: 'miss',
                until: () => buyRow(sc)?.status === 'sold' || sellsOf(sc, from, 'public').length > publicBefore,
                what: 'a fallback sell after the read is answered',
                maxVirtualMs: 30_000,
            }).catch(() => undefined);
            await driveChain(sc, {
                mode: 'miss',
                until: () => buyRow(sc)?.status === 'sold',
                what: 'the late fallback sell landing',
                maxVirtualMs: 30_000,
            }).catch(() => undefined);
            await stepFor(3_000);
            const after = positionOf(await jobOf(d, must(p.reply(), 'p.reply()')), tradeId);
            // Setup fact: the body that was parked is the fallback's (its submit was logged once).
            expect(opEntries('exit.fallback.public.submit', fromLog)).toHaveLength(1);

            // closes-finding: AUD-API-032
            fixedBug(ctx, 'AUD-API-032', {
                claim: 'fallback-signed-after-budget-expired',
                correct: { atExpiry: ['failed-held', 'budget-expired'], publicSellsAfterExpiry: 0, after: ['failed-held', 'budget-expired'] },
                actual: {
                    atExpiry: [atExpiry?.state ?? null, atExpiry?.reason ?? null],
                    publicSellsAfterExpiry: sellsOf(sc, from, 'public').length - publicBefore,
                    after: [after?.state ?? null, after?.reason ?? null],
                },
            });
        },
    );
});
