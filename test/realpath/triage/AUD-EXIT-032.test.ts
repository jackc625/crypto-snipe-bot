// test/realpath/triage/AUD-EXIT-032.test.ts
// Phase 24 plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): both exit watchdogs give up at
// WATCHDOG_BUDGET_MS (60 s by default). The worker watchdog (src/utils/exitWatchdog.ts, installed by
// src/bot.ts installExitWatchdog) and the anti-rug dispatch's bound (src/anti-rug/exitTrigger.ts
// antiRugBudgetMs) abort the exit's give-up signal then, and executeFullSell passes that signal to
// every wallet nonce-lock acquisition, the public fallback's included. A private attempt that misses
// waits its target blocks and its confirm window, then the no-double-sell guard reconciles it again,
// so the public fallback is reached long after 60 s: its acquisition is refused and it never signs.
//
// Both claims run one real ETH V2 position, bought and armed by the running bot (heldPosition), its
// router allowance in place; every private bundle misses its blocks and every public transaction of
// the wallet is mined in the next 200 ms step. Correct: the public fallback sell is signed and
// mines, and no watchdog gives the exit up. Read within a bounded fake-clock window (20 minutes).
//   - antirug-missed-private-fallback-never-signs: the anti-rug exit, dispatched through the real
//     src/anti-rug/exitTrigger.ts (one private attempt).
//   - routine-missed-private-fallback-never-signs: a routine stop-loss exit queued on the real exit
//     worker (src/exitEngine.ts enqueueExit) with the bot's own watchdog installed (two private
//     attempts, MEV_SELL_FALLBACK_ATTEMPTS in test/.env.test).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, vi } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, type Scenario } from '../harness/world';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path';
import { opEntries } from './fixtures/AUD-EXIT-002-position';
import { RUG } from './fixtures/AUD-TX-036-takeover';

const WINDOW_MS = 20 * 60_000;

function isFallbackSell(sc: Scenario, s: Submitted): boolean {
    return s.route === 'public' && s.tx.to !== null && getAddress(s.tx.to) === getAddress(sc.dex.routerAddress) && decodeSellRaw(s.raw, sellRouterOf(sc), sc.token) !== null;
}

/**
 * Drive the chain in 200 ms fake steps until `done()` or the window ends: a bundle gets one 12 s slot
 * from when it was first seen, then an empty block is mined (it misses); every other accepted
 * transaction of the wallet is mined in the next step; with nothing pending an empty block every 12 s.
 */
async function driveMissingBundles(sc: Scenario, fromSubmit: number, done: () => boolean, windowMs = WINDOW_MS): Promise<void> {
    const { node } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const seenAt = new Map<string, number>();
    const end = Date.now() + windowMs;
    let lastBlockAt = Date.now();
    while (!done() && Date.now() < end) {
        await vi.advanceTimersByTimeAsync(200);
        let mined = false;
        for (const s of node.submitted.slice(fromSubmit)) {
            if (s.status !== 'accepted' || (s.tx.from ?? '').toLowerCase() !== wallet) continue;
            if (s.route === 'bundle') {
                if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
                if (Date.now() - seenAt.get(s.hash)! >= 12_000) {
                    node.mine({ include: [] });
                    seenAt.set(s.hash, Date.now());
                    mined = true;
                }
                continue;
            }
            node.mine({ include: [s.hash] });
            mined = true;
        }
        if (mined) lastBlockAt = Date.now();
        else if (Date.now() - lastBlockAt >= 12_000) {
            node.mine({ include: [] });
            lastBlockAt = Date.now();
        }
    }
}

async function heldEthV2(): Promise<{ sc: Scenario<'v2'>; tradeId: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
    const pos = await heldPosition(sc);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return { sc, tradeId: pos.tradeId };
}

describe('AUD-EXIT-032: with default settings the 60 s exit watchdog makes the public fallback unreachable after a missed private sell', () => {
    it('antirug-missed-private-fallback-never-signs: an anti-rug exit whose one private attempt misses never signs its public fallback', { timeout: 240_000 }, async (ctx) => {
        const { sc, tradeId } = await heldEthV2();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        let result: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId }, RUG).then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        const fallbackMined = (): boolean => sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s) && sc.node.succeeded(s.hash));
        await driveMissingBundles(sc, fromSubmit, () => result !== undefined && (result !== true || fallbackMined()));

        // closes-finding: AUD-EXIT-032
        knownBug(ctx, 'AUD-EXIT-032', {
            claim: 'antirug-missed-private-fallback-never-signs',
            correct: { fallbackSigned: true, fallbackMined: true, dispatchSold: true, watchdogAborts: 0 },
            observed: { fallbackSigned: false, fallbackMined: false, dispatchSold: false, watchdogAborts: 1 },
            actual: {
                fallbackSigned: sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s)),
                fallbackMined: fallbackMined(),
                dispatchSold: result ?? null,
                watchdogAborts: opEntries('antirug.exit.bounded-abort', fromLog).length,
            },
            expectedPlain: 'After the one private anti-rug attempt misses, the public fallback sell is signed and mines, and the dispatch reports the position sold.',
            actualPlain: 'The anti-rug watchdog gives the exit up at 60 s, before the private attempt and its no-double-sell check end, so the public fallback never signs.',
        });
    });

    it('routine-missed-private-fallback-never-signs: a routine exit on the worker whose two private attempts miss never signs its public fallback', { timeout: 240_000 }, async (ctx) => {
        const { sc, tradeId } = await heldEthV2();
        sc.graph.bot.installExitWatchdog();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        sc.graph.exitEngine.enqueueExit({ ctx: sc.ctx, dex: sc.dex, tokenAddress: sc.token, feeTier: null, ref: { kind: 'trade', tradeId }, reason: 'stop-loss', reasonDetail: 'triage AUD-EXIT-032' });
        const fallbackMined = (): boolean => sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s) && sc.node.succeeded(s.hash));
        const ended = (): boolean => opEntries('watchdog.abort', fromLog).length > 0 || fallbackMined();
        await driveMissingBundles(sc, fromSubmit, ended);
        // After the give-up (or the landed fallback), two more minutes: a late fallback would show here.
        await driveMissingBundles(sc, fromSubmit, () => fallbackMined(), 2 * 60_000);

        // closes-finding: AUD-EXIT-032
        knownBug(ctx, 'AUD-EXIT-032', {
            claim: 'routine-missed-private-fallback-never-signs',
            correct: { fallbackSigned: true, fallbackMined: true, watchdogAborts: 0 },
            observed: { fallbackSigned: false, fallbackMined: false, watchdogAborts: 1 },
            actual: {
                fallbackSigned: sc.node.submitted.slice(fromSubmit).some((s) => isFallbackSell(sc, s)),
                fallbackMined: fallbackMined(),
                watchdogAborts: opEntries('watchdog.abort', fromLog).length,
            },
            expectedPlain: 'After both private routine attempts miss, the public fallback sell is signed and mines, and the worker watchdog does not give the exit up.',
            actualPlain: 'The worker watchdog gives the exit up at 60 s, during the private attempts, so the public fallback never signs.',
        });
    });
});
