// test/realpath/triage/AUD-EXIT-038.test.ts
// Phase 24 plan 24-27 Task 5 (AUD-EXIT-038, 24-REVIEW.md WR-13): a second anti-rug dispatch joins a pending upgrade
// that carries the first dispatch's aborted signal.
//
// The sites: src/utils/exitManager.ts requestAntiRugUpgrade returns the pending upgrade's promise on a repeat request
// and keeps the first requester's handoff and signal; releaseSellLock, when the routine exit ends, sees that signal
// aborted (the first dispatch's watchdog gave up), frees the sell lock and resolves false for every requester, the
// live second dispatch included (the D-40 per-block retry is the normal second requester). No handoff runs for it,
// and that dispatch reads as a failed anti-rug exit whatever the position's state.
//
// Proof on the real path, claim live-dispatch-joins-aborted-upgrade: a real ETH V2 position, bought and armed by the
// running bot, its router allowance in place. A routine stop-loss exit (executeFullSell) runs and holds the token's
// sell lock; every private bundle misses, the public fallback is mined. While its first private attempt is in
// flight, a first anti-rug exit of the token (the real executeFullSell with reason 'anti-rug' and its own give-up
// signal) upgrades it, and its signal is aborted at once (its watchdog gave up); then a second anti-rug exit with a
// live signal is dispatched. The chain is driven until all three exits return. Correct: the sell lock is handed to
// the live dispatch (exit.antirug.handoff), no upgrade-cancelled release, and the live dispatch reports the
// position's result (sold: true).
//
// Converted to fixedBug with the fix: requestAntiRugUpgrade gives a pending upgrade whose requester's signal aborted
// the live requester's handoff and signal (op exit.antirug.upgrade-rejoined), keeping the promise.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

type Outcome = boolean | 'threw' | undefined;

describe('AUD-EXIT-038: a live anti-rug dispatch that joins an upgrade whose first requester gave up gets no handoff', () => {
    it(
        'live-dispatch-joins-aborted-upgrade: the second anti-rug dispatch joins the pending upgrade of an aborted first one and is resolved false with no handoff',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const ref = { kind: 'trade' as const, tradeId: pos.tradeId };
            const fromLog = recordedLogs().length;
            const settle = (p: Promise<boolean>, set: (v: Outcome) => void): void => {
                p.then(
                    (v) => {
                        set(v);
                    },
                    () => {
                        set('threw');
                    },
                );
            };
            let routine: Outcome;
            settle(sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', ref, 'triage AUD-EXIT-038'), (v) => (routine = v));
            await stepUntilTrue(() => opLogged('exit.attempt.recorded', fromLog), { what: "the routine exit's first private attempt" });

            // The first anti-rug dispatch upgrades the routine exit, then its watchdog gives up.
            const first = new AbortController();
            let firstResult: Outcome;
            settle(
                sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'anti-rug', ref, 'triage AUD-EXIT-038 rug 1', { signal: first.signal }),
                (v) => (firstResult = v),
            );
            expect(opLogged('exit.antirug.upgrade-requested', fromLog)).toBe(true);
            first.abort();
            // The second (live) dispatch joins the pending upgrade.
            const second = new AbortController();
            let secondResult: Outcome;
            settle(
                sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'anti-rug', ref, 'triage AUD-EXIT-038 rug 2', { signal: second.signal }),
                (v) => (secondResult = v),
            );

            await driveChain(sc, {
                mode: 'miss',
                until: () => routine !== undefined && firstResult !== undefined && secondResult !== undefined,
                what: 'the three exits returning',
            });

            // Precondition: the upgraded routine exit sold the position (its anti-rug fallback mined).
            expect(routine).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');

            // closes-finding: AUD-EXIT-038
            fixedBug(ctx, 'AUD-EXIT-038', {
                claim: 'live-dispatch-joins-aborted-upgrade',
                correct: { handedOff: true, upgradeCancelled: false, liveDispatchResult: true },
                actual: {
                    handedOff: opLogged('exit.antirug.handoff', fromLog),
                    upgradeCancelled: opLogged('exit.antirug.upgrade-cancelled', fromLog),
                    liveDispatchResult: secondResult,
                },
            });
            expect(opLogged('exit.antirug.upgrade-rejoined', fromLog)).toBe(true);
        },
    );
});
