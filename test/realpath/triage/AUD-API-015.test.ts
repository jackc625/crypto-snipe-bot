// test/realpath/triage/AUD-API-015.test.ts
// Phase 24 plan 24-18 Task 5 (OD-65, D-48): AUD-API-015, Emergency Sell All neither pauses nor stops
// buying, so the bot keeps sniping during and after an emergency sell-all and a position bought
// meanwhile is left open.
//
// The site. src/api/routes/controls.ts POST /emergency-sell selects every pending buy and sells each
// one; nothing in it sets the global pause (pause_state) or stops any chain, so every buy entry point
// keeps buying while the sells run and after they end.
//
// Proof on the real path: a real ETH uniswap-v2 snipe, bought and armed (heldPosition). A second
// token B is set up on sushiswap-v2 (fixtures/AUD-TX-003-second-launch.ts), the real sushiswap listener
// subscribes, and the per-chain snipe cooldown passes. The operator presses Emergency Sell All on the real dashboard (real login, real
// route behind the real auth middleware, over node:http). The chain is driven with every private
// bundle missing its slot until the emergency sell of the held position is submitted; at that moment
// the pause row is read. Then B launches (its real PairCreated log, the real listener) while the
// emergency sell is still running, and the chain is driven with bundles landing until the request
// answers and a window passes.
//   - emergency-sell-keeps-buying: correct: the global pause is set before the first emergency sell
//     is submitted and B is not bought; observed today: no pause, and B is bought (a pending buy row).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';
import { subscribedTo } from './fixtures/AUD-EXIT-002-position';
import { driveChain, heldPosition, openDashboard, sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { LOOPBACK_DASHBOARD_ENV, type DashboardReply } from './fixtures/AUD-BUY-011-dashboard';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch';

describe('AUD-API-015: Emergency Sell All keeps buying', () => {
    it('emergency-sell-keeps-buying: a qualifying launch during Emergency Sell All is bought, and the bot was never paused', { timeout: 180_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { node } = sc;
        const b = secondLaunch(sc as Scenario<'v2'>);
        const pos = await heldPosition(sc);
        await sc.graph.bot.startDexListener(sc.ctx, b.dex, sc.registry);
        await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
        // The per-chain snipe cooldown passes, so B qualifies when it launches.
        await stepFor(31_000, 100);
        const pausedNow = (): boolean => (sc.graph.dbModule.getPauseState.get() as { paused: number }).paused === 1;
        const buyRowsOfB = (): number =>
            (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE lower(token) = lower(?) AND action = 'buy'").get(b.token) as { n: number }).n;
        expect(pausedNow()).toBe(false);
        expect(buyRowsOfB()).toBe(0);

        // The operator presses Emergency Sell All.
        const { dash, cookie } = await openDashboard(sc);
        const fromSubmit = node.submitted.length;
        let reply: DashboardReply | null = null;
        void dash.request('POST', '/api/controls/emergency-sell', { cookie, json: {} }).then((r) => (reply = r));
        await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length > 0, what: 'the emergency sell of the held position being submitted' });
        const pausedAtFirstSell = pausedNow();
        expect(reply).toBeNull();

        // B launches while the emergency sell is still running; bundles land from here on.
        await b.fire();
        await driveChain(sc, { mode: 'land', until: () => reply !== null, what: 'the answer to Emergency Sell All' });
        // Bundles keep landing for a window after the answer (a buy of B in flight lands in it).
        const windowEnd = Date.now() + 90_000;
        await driveChain(sc, { mode: 'land', until: () => buyRowsOfB() > 0 || Date.now() >= windowEnd, what: 'a buy of B, or the end of the window' });
        const launchBought = buyRowsOfB() > 0;

        knownBug(ctx, 'AUD-API-015', {
            claim: 'emergency-sell-keeps-buying',
            correct: { pausedBeforeFirstSell: true, launchBought: false },
            observed: { pausedBeforeFirstSell: false, launchBought: true },
            actual: { pausedBeforeFirstSell: pausedAtFirstSell, launchBought },
            expectedPlain: 'Emergency Sell All sets the global pause before its first sell, so a launch that arrives while it runs is not bought.',
            actualPlain: 'Emergency Sell All set no pause: a qualifying launch that arrived while it ran was bought and left open.',
        });
        expect(reply!.status).toBe(200);
        expect(pos.tradeId).toBeGreaterThan(0);
    });
});
