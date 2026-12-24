// test/realpath/triage/AUD-EXIT-033.test.ts
// Phase 24 plan 24-27 Task 3 (AUD-EXIT-033, 24-REVIEW.md CR-08): a dashboard force-sell refused by the
// sell lock leaves the exit monitor cleared.
//
// The sites: src/api/routes/controls.ts POST /force-sell clears the token's exit timers first
// ("Pitfall 3"), then calls src/exitEngine.ts executeFullSell. When tryAcquireSellLock fails, the
// refusal returns false ("sell lock held by the partial-sell exit") and re-arms nothing. A partial sell
// (executePartialSell) holds the sell lock across its private sell; neither its success path nor its
// failure path re-arms the poll, and its finally re-arms only on 'upgrade-cancelled'. The position is
// left pending, anti-rug registered, with no poll interval: no stop-loss, trailing or urgency exit
// until a restart.
//
// Proof on the real path, claim force-sell-during-partial-clears-monitor: a real ETH V2 position,
// bought and armed by the running bot, with one partial tier (2x:25). A foreign buy doubles the
// price; the real poll dispatches the partial sell, which approves (mined) and signs its tier sell,
// whose Flashbots simulation is held at the relay, so the partial holds the sell lock. The operator
// presses force-sell on the real dashboard route: it is refused. The simulation is released, the
// tier sell lands, and the partial sell ends. Correct: the position, still held, has its poll armed.
//
// Converted to fixedBug with the fix: the partial sell's finally re-arms the poll of a still-held position
// when none is armed (after its tiers are stored), and the refusal re-arms it for any other holder.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { dashboardOverrides, driveChain, heldPosition, openDashboard, postDriven } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-EXIT-033: a force-sell refused by the sell lock leaves the exit monitor cleared', () => {
    it(
        'force-sell-during-partial-clears-monitor: a force-sell pressed while a partial sell holds the sell lock leaves the still-held position with no poll',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...(await dashboardOverrides()), PARTIAL_SELL_TARGETS: '2x:25', MEV_BUY_TARGET_BLOCKS: '6' },
            });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const { dash, cookie } = await openDashboard(sc);
            // node.hold never calls `after` while arming (test/realpath/harness/chain.ts hold), so sim is set by then.
            const sim: HoldHandle = node.hold('eth_callBundle', { after: () => opLogged('exit.partial.submitted') && sim.heldCount === 0 });
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await stepUntilTrue(
                () => {
                    const approves = node.submitted
                        .slice(fromSubmit)
                        .filter((s) => s.route === 'public' && s.status === 'accepted')
                        .map((s) => s.hash);
                    if (approves.length > 0) node.mine({ include: approves });
                    return must(sim, 'sim').parkedNow === 1;
                },
                { what: "the partial sell's tier-sell simulation being held", maxSteps: 20_000 },
            );
            expect(sc.graph.exitManager.sellLockHolder('eth', sc.token)).toBe('partial-sell');

            // The operator's force-sell, refused by the sell lock the partial holds.
            const reply = await postDriven(sc, dash, `/api/controls/force-sell/${pos.tradeId}`, cookie, 'land', 60_000);
            expect(reply.status).toBe(409);
            expect(JSON.stringify(reply.body)).toContain('sell lock held by the partial-sell exit');

            // The partial's tier sell lands and the partial sell ends (it gives the sell lock back).
            must(sim, 'sim').release();
            await driveChain(sc, {
                mode: 'land',
                until: () => opLogged('exit.partial.executed', fromLog) && sc.graph.exitManager.sellLockHolder('eth', sc.token) === null,
                what: 'the partial sell landing and ending',
            });
            await stepFor(5_000, 100);
            expect(buyRow(sc)?.status).toBe('pending');

            // closes-finding: AUD-EXIT-033
            fixedBug(ctx, 'AUD-EXIT-033', {
                claim: 'force-sell-during-partial-clears-monitor',
                correct: { pollArmed: true },
                actual: { pollArmed: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token) },
            });
            // The partial sell re-armed it once it ended (the refusal leaves a partial holder alone).
            expect(opLogged('exit.failed.held.rearm-timer', fromLog)).toBe(true);
        },
    );
});
