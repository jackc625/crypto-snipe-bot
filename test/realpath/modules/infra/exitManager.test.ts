// test/realpath/modules/infra/exitManager.test.ts
// Phase 28 plan 28-53 (TEST-10): the sell lock's anti-rug takeover and the per-position exit-monitor timers
// (src/infra/concurrency/exitManager.ts). The takeover's callers run on the real exit engine against a real held
// position; the wait a running exit takes and the timer registry are called on the loaded graph's own instance.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { allowanceInPlace, armedV2, minedSell, minedSold, startSell } from '../exit/exitWorld.ts';

const TOKEN = '0x1234567890ABCDEF1234567890abcdef12345678';
const OTHER_TOKEN = '0x00000000000000000000000000000000000000aa';

describe('anti-rug exits of a token whose exit is already running', () => {
    it('a second anti-rug exit arrives while an anti-rug exit runs: it is refused, and the position is sold once', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armedV2({ overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
        allowanceInPlace(sc);
        const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
        const fromLog = recordedLogs().length;
        const from = sc.node.submitted.length;
        const first = startSell(sc, 'anti-rug', ref);
        await stepUntilTrue(() => sc.node.submitted.length > from, { what: 'the first anti-rug sell' });
        const report = { sold: null, reason: null };
        const second = startSell(sc, 'anti-rug', ref, { report });
        await stepFor(500);
        expect([second.done(), second.result(), first.done()]).toEqual([true, false, false]);
        expect(report).toMatchObject({ sold: false, reason: 'sell lock held by the anti-rug exit' });
        expect(opLogged('exit.antirug.upgrade-requested', fromLog)).toBe(false);

        await driveChain(sc, { mode: 'land', until: () => first.done(), what: 'the first anti-rug exit' });
        expect(first.result()).toBe(true);
        expect(minedSell(sc, from).amountIn).toBe(pos.bought);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('a third anti-rug exit arrives while a second still waits to take the running exit over: both report the one sale', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armedV2({ overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
        allowanceInPlace(sc);
        const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
        const fromLog = recordedLogs().length;
        const from = sc.node.submitted.length;
        const routine = startSell(sc, 'stop-loss', ref);
        await stepUntilTrue(() => sc.node.submitted.length > from, { what: 'the routine sell' });
        const second = startSell(sc, 'anti-rug', ref);
        const third = startSell(sc, 'anti-rug', ref);
        await driveChain(sc, { mode: 'land', until: () => routine.done() && second.done() && third.done(), what: 'the three exits' });
        expect([second.result(), third.result()]).toEqual([true, true]);
        expect(opEntries('exit.antirug.upgrade-requested', fromLog)).toHaveLength(1);
        expect(opEntries('exit.antirug.handoff', fromLog)).toHaveLength(1);
        expect(opLogged('exit.antirug.upgrade-rejoined', fromLog)).toBe(false);
        expect(minedSold(sc)).toBe(pos.bought);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('a running exit that starts its wait after the takeover was asked for wakes at once, and one woken before it stops waiting stops cleanly', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const exits = sc.graph.exitManager;
        const { createNonceLockTicket } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
        const woken: string[] = [];
        const wait = (name: string) => {
            const w = exits.whenAntiRugUpgradeRequested('eth', TOKEN);
            void w.promise.then(() => woken.push(name));
            return w;
        };
        exits.tryAcquireSellLock('eth', TOKEN, { ticket: createNonceLockTicket(), holder: 'stop-loss' });
        const early = wait('before the request');
        await stepFor(100);
        expect(woken).toEqual([]);
        const answer = exits.requestAntiRugUpgrade('eth', TOKEN, async () => true);
        const late = wait('after the request');
        await stepFor(100);
        expect(woken).toEqual(['before the request', 'after the request']);
        early.dispose();
        late.dispose();
        expect(exits.releaseSellLock('eth', TOKEN)).toBe('handed-off');
        expect(await answer).toBe(true);
        await stepFor(100);

        // The ended waits left nothing behind: the next exit of the token waits for its own takeover.
        exits.tryAcquireSellLock('eth', TOKEN, { ticket: createNonceLockTicket(), holder: 'stop-loss' });
        const next = wait('the next exit');
        await stepFor(100);
        expect(woken).toHaveLength(2);
        next.dispose();
        expect(exits.releaseSellLock('eth', TOKEN)).toBe('released');
    });
});

describe('the exit-monitor timers', () => {
    it("starting a position's monitor again stops its old timer, and moving it to its trades row leaves every other token's and chain's monitor running", async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const exits = sc.graph.exitManager;
        const { every } = await import('../../../../src/infra/timers.ts');
        const ticks: string[] = [];
        const poll = (name: string) => every(`test.${name}`, 1_000, () => ticks.push(name));
        exits.registerExitMonitor('bsc', TOKEN, poll('bsc'), 'intent:5');
        exits.registerExitMonitor('eth', OTHER_TOKEN, poll('eth-other'), 'trade:3');
        exits.registerExitMonitor('eth', TOKEN, poll('eth-old'), 'intent:5');
        exits.registerExitMonitor('eth', TOKEN, poll('eth-new'), 'intent:5');
        await stepFor(1_000, 100);
        expect(ticks.sort()).toEqual(['bsc', 'eth-new', 'eth-other']);

        expect(exits.rebindExitMonitor('eth', 'intent:5', 'trade:9')).toBe(true);
        expect([exits.hasExitMonitorTimer('eth', TOKEN, 'intent:5'), exits.hasExitMonitorTimer('eth', TOKEN, 'trade:9')]).toEqual([false, true]);
        expect(exits.hasExitMonitorTimer('bsc', TOKEN, 'intent:5')).toBe(true);
        ticks.length = 0;
        await stepFor(1_000, 100);
        expect(ticks.sort()).toEqual(['bsc', 'eth-new', 'eth-other']);
        for (const [chain, token] of [
            ['bsc', TOKEN],
            ['eth', TOKEN],
            ['eth', OTHER_TOKEN],
        ] as const)
            exits.clearAllTimersForToken(chain, token);
        ticks.length = 0;
        await stepFor(1_000, 100);
        expect(ticks).toEqual([]);
    });
});
