// test/realpath/triage/AUD-TX-032.test.ts
// Phase 24 plan 24-16 (registered mid-phase under D-STOP-THE-LINE by the second 24-16 executor):
// AUD-TX-032. A routine private sell escalation steps aside at its attempt boundary for a queued
// anti-rug exit (24-05, AUD-EXIT-014, D-03: src/utils/nonceAuthority.ts stepAsideFor), but an anti-rug
// exit takes the wallet lock TWICE, its approval wrap first and its sell second (src/exitEngine.ts, the
// two-acquisition structure 24-16 keeps). The step-aside serves only the first acquisition: when the
// approval wrap releases (signing nothing, the allowance already in place), the anti-rug sell's own
// acquisition is not queued yet, so the lock goes back to the stepped-aside routine escalation, which
// signs its next attempt; the anti-rug sell then waits that whole attempt too, and the exit's 60 s
// watchdog ends it before it can sign (antirug.exit.bounded-abort). 24-05's step-aside tests model the
// priority side as a single test acquisition (test/realpath/nonceLock.test.ts), so they never saw it.
//
// Proof on the real path, claim antirug-sell-waits-routine-next-attempt: a real ETH V2 snipe of token A
// (the scenario token), bought and armed, its router allowance in place; a second token B (sushiswap-v2,
// fixtures/AUD-TX-003-second-launch.ts) sniped, landed and armed, its router allowance in place. B's
// routine stop-loss exit (src/exitEngine.ts executeFullSell) runs its private escalation, whose bundles
// no builder includes; once its first attempt is signed, an anti-rug exit of A is dispatched through
// the real src/anti-rug/exitTrigger.ts. Every other transaction of the wallet lands one slot after it
// is first seen (fixtures/AUD-API-001-dashboard-sell.ts driveChain). Correct: A's anti-rug sell is
// signed at B's attempt boundary, before B's next attempt, and the anti-rug exit succeeds. Today: B
// steps aside, A's approval wrap runs and releases, B resumes and signs its next attempt, and A's exit
// ends at its watchdog with no sell signed.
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
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch';

/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: { lpRemovedPct: 80, destination: '0x000000000000000000000000000000000000dead', allowlistHit: 'unsafe' as const, sellSimSlippagePct: 90, v2ReservePctBelow: null },
};

describe('AUD-TX-032: a routine sell escalation that steps aside for an anti-rug exit serves only its approval acquisition', () => {
    // Own time limit: about 4 minutes of fake time (two buys, the cooldown, the escalation and the
    // anti-rug exit's 60 s watchdog) in 50 ms steps with a real event-loop turn each.
    it('antirug-sell-waits-routine-next-attempt: an anti-rug exit queued behind another position\'s routine private sell is not signed at the routine attempt boundary and ends at its watchdog', { timeout: 300_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) })) as Scenario<'v2'>;
        const { node } = sc;
        liveGates(sc, 10);
        const wallet = sc.wallet.address.toLowerCase();
        const b = secondLaunch(sc);
        // A: the scenario token, bought and armed, its router allowance in place.
        const a = await heldPosition(sc);
        node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        // B: sniped 31 s later (past SNIPE_COOLDOWN_MS), landed and armed, its router allowance in place.
        node.setRead(b.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        await sc.graph.bot.startDexListener(sc.ctx, b.dex, sc.registry);
        await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
        await stepFor(31_000, 100);
        await b.fire();
        const bRow = (): { id: number } | undefined => sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(b.token.toLowerCase()) as { id: number } | undefined;
        await driveChain(sc, { mode: 'land', until: () => bRow() !== undefined && subscribedTo(sc, b.pair) && opEntries('exit.monitor.started').length >= 2, what: 'B bought and armed', maxVirtualMs: 180_000 });
        await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length >= 2, what: "B's anti-rug registration", maxVirtualMs: 60_000 });
        const bTradeId = bRow()!.id;

        // B's routine stop-loss exit: its private sell bundles are never included.
        const bSells = (): Submitted[] => node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && decodeSellRaw(s.raw, b.dex.routerAddress, b.token) !== null);
        const aSells = (): Submitted[] => {
            const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
            return node.submitted.filter((s) => hashes.has(s.hash));
        };
        const fromLog = recordedLogs().length;
        let bResult: boolean | 'threw' | undefined;
        sc.graph.exitEngine.executeFullSell(sc.ctx, b.dex, b.token, null, 'stop-loss', { kind: 'trade', tradeId: bTradeId }, 'triage AUD-TX-032 routine escalation').then(
            (v) => (bResult = v),
            () => (bResult = 'threw'),
        );
        await driveChain(sc, { mode: 'land', landIf: (s) => !bSells().includes(s), until: () => bSells().length === 1, what: "B's first private sell attempt", maxVirtualMs: 60_000 });
        const bFirst = bSells()[0];
        expect(bFirst.route).toBe('bundle');
        // Setup fact: B's first attempt holds the wallet's next nonce.
        expect(node.minedCount(sc.wallet.address)).toBe(bFirst.tx.nonce);

        // The anti-rug exit of A, queued behind B's escalation.
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        let aResult: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: a.tradeId }, RUG).then(
            (v) => (aResult = v),
            () => (aResult = 'threw'),
        );
        const bNext = (): Submitted | undefined => bSells().find((s) => s.hash !== bFirst.hash);
        await driveChain(sc, { mode: 'land', landIf: (s) => !bSells().includes(s), until: () => aResult !== undefined && (aSells().length > 0 || bNext() !== undefined), what: "A's anti-rug exit ending", maxVirtualMs: 180_000 });
        const aSell = aSells()[0];
        const index = (s: Submitted | undefined): number => (s ? node.submitted.indexOf(s) : -1);
        const sellBeforeNext = aSell !== undefined && (bNext() === undefined || index(aSell) < index(bNext()));

        knownBug(ctx, 'AUD-TX-032', {
            claim: 'antirug-sell-waits-routine-next-attempt',
            correct: { antiRugSellBeforeRoutineNextAttempt: true, antiRugExitSucceeded: true },
            observed: { antiRugSellBeforeRoutineNextAttempt: false, antiRugExitSucceeded: false },
            actual: { antiRugSellBeforeRoutineNextAttempt: sellBeforeNext, antiRugExitSucceeded: aResult === true },
            expectedPlain: "An anti-rug exit queued behind another position's routine private sell is signed at that sell's attempt boundary (the routine escalation steps aside), before the routine sell's next attempt, and succeeds.",
            actualPlain: "B's routine sell stepped aside for A's anti-rug approval acquisition only; after it released, B resumed and signed its next attempt, and A's anti-rug exit ended at its 60 s watchdog with no sell signed.",
        });
        // Bug details, after the marker: the step-aside happened once, B resumed and signed its next
        // attempt, and A's exit was aborted at its watchdog without signing a sell.
        expect(opEntries('mev.escalation.step-aside', fromLog).length).toBeGreaterThanOrEqual(1);
        expect(opLogged('mev.escalation.resumed', fromLog)).toBe(true);
        expect(bNext()).toBeDefined();
        expect(aSells()).toEqual([]);
        expect(opLogged('antirug.exit.bounded-abort', fromLog)).toBe(true);
        expect(getAddress(sc.token)).not.toBe(getAddress(b.token));
        // Let B's escalation end (its public fallback lands) before teardown.
        await driveChain(sc, { mode: 'land', landIf: (s) => !bSells().includes(s) || s.route === 'public', until: () => bResult !== undefined, what: "B's routine exit ending", maxVirtualMs: 300_000 });
    });
});
