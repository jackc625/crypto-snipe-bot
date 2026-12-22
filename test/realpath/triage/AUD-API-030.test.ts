// test/realpath/triage/AUD-API-030.test.ts
// Phase 24 plan 24-28 Task 1 (OD-65, D-48): AUD-API-030 (24-REVIEW.md IN-41), a job row reads "selling" while its
// sell acquisition waits for the wallet after the approval body ran.
//
// The site (src/api/emergencyJob.ts viewOf): a selling row reads waiting-for-wallet only while its budget's
// bodyEntered is false. An exit that needs an exit-time approval enters the approval body first, so once the
// approval ran and another op takes the wallet before the sell acquisition is granted, the row reads "selling"
// although the exit is queued on the wallet lock.
//
// Proof on the real path: a real snipe bought and armed on the simulated chain whose approve-at-buy was refused, so
// its exit needs an exit-time approval (AUD-API-004's heldShortAllowance recipe); the real dashboard server with the
// real login and the real route. The exit-time approval is submitted, a test op queues on the graph's own nonce lock
// (priority lane, op test.holder) and holds the wallet once the approval lands, and the job's sell acquisition queues
// behind it. Measured three seconds later: the row's state and reason.
//   Correct: waiting-for-wallet, reason test.holder (the op holding the wallet).
//   Observed before the 24-28 fix: selling, no reason.
// The holder then releases and the position sells.
// Since the fix, the job reads "waiting for the wallet" from the exit run's nonce-lock ticket (attached to the
// position's budget; the nonce authority's ticketLockWait answers whether one of the run's acquisitions is queued
// and who holds the lock), at any acquisition of the exit: the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { Submitted } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { holdWalletLock, isApproveOf, openEmergencyDash, positionOf, senderOf } from './fixtures/AUD-API-004-emergency.ts';
import { driveFor, jobOf } from './fixtures/AUD-API-019-job.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

function approvalsOf(sc: Scenario, token: string, from: number): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => senderOf(s) === wallet && isApproveOf(s, token));
}

describe('AUD-API-030: a job row reads selling while its sell acquisition waits for the wallet', () => {
    it(
        'selling-while-waiting-after-approval: after the exit-time approval ran, a sell acquisition queued behind another op reads selling',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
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
            const holder = await holdWalletLock(sc);
            await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: 'the test op holding the wallet after the approval' });
            await driveFor(sc, 3_000, 'three seconds with the sell acquisition queued');
            const waiting = await jobOf(d, must(p.reply(), 'p.reply()'));
            const row = positionOf(waiting, tradeId);

            // closes-finding: AUD-API-030
            fixedBug(ctx, 'AUD-API-030', {
                claim: 'selling-while-waiting-after-approval',
                correct: { state: 'waiting-for-wallet', reason: 'test.holder' },
                actual: { state: row?.state ?? null, reason: row?.reason ?? null },
            });

            holder.release();
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the position selling after the release' });
        },
    );
});
