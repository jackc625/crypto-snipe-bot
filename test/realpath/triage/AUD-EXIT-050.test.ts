// test/realpath/triage/AUD-EXIT-050.test.ts
// Phase 24 plan 24-31 Task 3 (AUD-EXIT-050, 24-REVIEW.md CR-22; ruling D-625, card OD-54, ruling D-04): a missed
// private sell holds the wallet lock for a second full confirm window.
//
// The sites: src/exitEngine.ts submitPrivateSell runs the caller's afterMiss inside its wallet-lock hold (plan
// 24-27, AUD-EXIT-034), and fullSellLocked's afterMiss runs reconcileInclusion on the last private attempt over the
// sell leg's full confirm window (rcfg.confirmWindowMs, 45 s; up to 105 s with its RPC bounds). The escalation's
// shared helper already ran that same window on that same last attempt before it gave up
// (src/utils/mevStrategies/reconciliation.ts), and a routine sell steps aside only between attempts, never in the
// guard. So every missed private sell keeps the wallet for a second window, and an anti-rug sell of another
// position waits behind it (AC-24).
//
// Proof on the real path, claim second-window-delays-antirug (ETH, real wallet lock): the world of
// AUD-TX-032.test.ts. The plan's token A is the second token (sushiswap-v2, fixtures/AUD-TX-003-second-launch.ts),
// sniped, landed and armed; the plan's token B is the scenario token, bought and armed. Both router allowances are
// in place. A's routine stop-loss exit (executeFullSell, two private attempts) runs and no builder includes A's
// private sells; every other transaction of the wallet lands one slot after it is first seen (driveChain). Right
// after A's escalation gives up (exit.private.not-landed, A's last attempt decided), B's anti-rug exit is dispatched
// through the real src/anti-rug/exitTrigger.ts and queues for the wallet while A's guard runs. Correct (D-625): B's
// anti-rug sell is signed within one attempt window (MEV_BUY_TARGET_BLOCKS x the chain's block time) after A's last
// attempt was decided, not after a second confirm window.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell';
import { decodeSellRaw, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live';
import { secondLaunch, type SecondLaunch } from './fixtures/AUD-TX-003-second-launch';

/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: { lpRemovedPct: 80, destination: '0x000000000000000000000000000000000000dead', allowlistHit: 'unsafe' as const, sellSimSlippagePct: 90, v2ReservePctBelow: null },
};

interface World {
    sc: Scenario<'v2'>;
    a: SecondLaunch;
    aTradeId: number;
    bTradeId: number;
    /** A's sells (the second token through its own router), every route. */
    aSells(): Submitted[];
    /** B's sells (the scenario token). */
    bSells(): Submitted[];
}

/** B (the scenario token) and A (the second token) both held and armed, their router allowances in place. */
async function heldAAndB(): Promise<World> {
    const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) })) as Scenario<'v2'>;
    const { node } = sc;
    liveGates(sc, 10);
    const wallet = sc.wallet.address.toLowerCase();
    const a = secondLaunch(sc);
    const b = await heldPosition(sc);
    node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    node.setRead(a.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    await sc.graph.bot.startDexListener(sc.ctx, a.dex, sc.registry);
    await stepUntilTrue(() => subscribedTo(sc, a.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
    // A is sniped 31 s later (past SNIPE_COOLDOWN_MS).
    await stepFor(31_000, 100);
    await a.fire();
    const aRow = (): { id: number } | undefined => sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(a.token.toLowerCase()) as { id: number } | undefined;
    await driveChain(sc, { mode: 'land', until: () => aRow() !== undefined && subscribedTo(sc, a.pair) && opEntries('exit.monitor.started').length >= 2, what: 'A bought and armed', maxVirtualMs: 180_000 });
    await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length >= 2, what: "A's anti-rug registration", maxVirtualMs: 60_000 });
    const aSells = (): Submitted[] => node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && decodeSellRaw(s.raw, a.dex.routerAddress, a.token) !== null);
    const bSells = (): Submitted[] => {
        const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
        return node.submitted.filter((s) => hashes.has(s.hash));
    };
    return { sc, a, aTradeId: aRow()!.id, bTradeId: b.tradeId, aSells, bSells };
}

/** The virtual time of the first timeline entry matching `pick`, or null. */
function firstAt(sc: Scenario, pick: (e: (typeof sc.timeline.entries)[number]) => boolean): number | null {
    const e = sc.timeline.entries.find(pick);
    return e ? e.at : null;
}

describe('AUD-EXIT-050: a missed private sell holds the wallet lock for a second confirm window', () => {
    it('second-window-delays-antirug: B\'s anti-rug sell queued while A\'s no-double-sell guard runs is signed within one attempt window after A\'s last attempt was decided', { timeout: 300_000 }, async (ctx) => {
        const w = await heldAAndB();
        const { sc, a } = w;
        const { bundleTargetBlocks } = await import('../../../src/utils/mevStrategies/flashbots');
        const attemptWindowMs = bundleTargetBlocks() * sc.ctx.chain.blockTimeMs;
        const fromLog = recordedLogs().length;
        const fromTimeline = sc.timeline.entries.length;
        const isAPrivate = (s: Submitted): boolean => s.route === 'bundle' && w.aSells().includes(s);
        let aResult: boolean | 'threw' | undefined;
        sc.graph.exitEngine.executeFullSell(sc.ctx, a.dex, a.token, null, 'stop-loss', { kind: 'trade', tradeId: w.aTradeId }, 'triage AUD-EXIT-050 routine exit').then(
            (v) => (aResult = v),
            () => (aResult = 'threw'),
        );
        await driveChain(sc, { mode: 'land', landIf: (s) => !isAPrivate(s), until: () => opLogged('exit.private.not-landed', fromLog), what: "A's private escalation giving up", maxVirtualMs: 300_000 });
        // Setup fact: A's escalation made its two private attempts, none landed.
        expect(w.aSells().filter((s) => s.route === 'bundle').length).toBe(2);
        const decidedAt = firstAt(sc, (e) => e.kind === 'op' && e.op === 'exit.private.not-landed' && sc.timeline.entries.indexOf(e) >= fromTimeline)!;

        // B's anti-rug exit, queued for the wallet while A's guard runs.
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        let bResult: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: w.bTradeId }, RUG).then(
            (v) => (bResult = v),
            () => (bResult = 'threw'),
        );
        await driveChain(sc, { mode: 'land', landIf: (s) => !isAPrivate(s), until: () => w.bSells().length > 0 || bResult !== undefined, what: "B's anti-rug sell signed (or its exit ending)", maxVirtualMs: 300_000 });
        const bFirst = w.bSells()[0];
        const bSignedAt = bFirst ? firstAt(sc, (e) => e.kind === 'submit' && e.hash === bFirst.hash) : null;

        knownBug(ctx, 'AUD-EXIT-050', {
            claim: 'second-window-delays-antirug',
            correct: { bSignedWithinOneAttemptWindow: true },
            observed: { bSignedWithinOneAttemptWindow: false },
            actual: { bSignedWithinOneAttemptWindow: bSignedAt !== null && bSignedAt - decidedAt <= attemptWindowMs },
            expectedPlain: "A missed private sell checks its last attempt once and releases the wallet: another position's anti-rug sell is signed within one attempt window.",
            actualPlain: "A missed private sell reconciles its last attempt again for a whole confirm window under the wallet lock: another position's anti-rug sell waits behind it.",
        });
        expect(getAddress(sc.token)).not.toBe(getAddress(a.token));

        // Let both exits end before teardown.
        await driveChain(sc, { mode: 'land', landIf: (s) => !isAPrivate(s), until: () => aResult !== undefined && bResult !== undefined, what: 'both exits ending', maxVirtualMs: 600_000 });
    });
});
