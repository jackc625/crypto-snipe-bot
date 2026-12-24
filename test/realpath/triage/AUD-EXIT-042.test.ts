// test/realpath/triage/AUD-EXIT-042.test.ts
// Phase 24 plan 24-27 Task 4 (AUD-EXIT-042, 24-REVIEW.md IN-09): a wallet lock wait that ends after part of
// the exit was signed is counted as 'exit-error', so the counted 'lock-wait-ended' outcome (its alert "its
// wallet lock wait ended after part of the exit was signed") never appears.
//
// The site: src/exitEngine.ts fullSellLocked's catch routes a NonceLockError NONCE_LOCK_WAIT_TIMEOUT or
// NONCE_LOCK_ABORTED to the uncounted 'lock-wait-ended' only when the attempt's signedAny flag is false;
// with it set, the error falls to the generic counted 'exit-error', which hides the real cause.
//
// Proof on the real path, claim lock-wait-after-signature-counted-as-exit-error: a real ETH V2 position,
// bought and armed by the running bot, its router allowance in place, and a second token B on the chain's
// other V2 DEX (fixtures/AUD-TX-003-second-launch.ts). A routine stop-loss exit runs through
// executeFullSell with a give-up signal of its caller (as the exit worker's watchdog and the anti-rug
// dispatch pass theirs, opts.signal), and every bundle of the wallet misses its blocks. While the exit's last
// private attempt is out, B launches and the bot's real listener snipes it: its buy queues for the wallet lock
// behind the exit's private sell and takes the lock when the private sell's hold (its guard included) ends, so
// the exit's public fallback queues behind it. (Plan 24-31, AUD-EXIT-050, D-625: the guard no longer holds the
// lock for a confirm window, so B now launches before the escalation gives up rather than right after it; a buy
// launched after it could come after the fallback.) Once the buy's first bundle is sent, the caller gives
// the exit up (the signal aborts): the fallback's queued acquisition ends NONCE_LOCK_ABORTED, after the
// private sells were signed. Correct: one counted failure, named 'lock-wait-ended'.
//
// Converted to fixedBug with the fix: fullSellLocked's catch routes a lock wait that ended after a signature
// to the counted 'lock-wait-ended' (with its alert), never 'exit-error'.
//
// Why a caller's signal and not the installed watchdog: with AUD-EXIT-032's fix the worker watchdog gives a
// routine exit up at its ladder bound, which also covers this buy's whole hold (a probe run: the fallback
// signed and sold after the buy's four attempts). The signal is the same one the watchdog aborts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-EXIT-042: a lock wait that ends after a signature is counted as exit-error', () => {
    it(
        'lock-wait-after-signature-counted-as-exit-error: the public fallback wallet lock wait ending (its caller gave up) after the private sells were signed is counted as exit-error',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const b = secondLaunch(sc);
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: "B's listener subscribing to PairCreated" });

            const bRouter = getAddress(b.dex.routerAddress);
            const bBuys = (): string[] => node.submitted.filter((s) => s.tx.to !== null && getAddress(s.tx.to) === bRouter).map((s) => s.hash);
            const fromLog = recordedLogs().length;
            const giveUp = new AbortController();
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-042', {
                    signal: giveUp.signal,
                })
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            const router = sellRouterOf(sc);
            const privateSells = (): number => node.submitted.filter((s) => s.route === 'bundle' && decodeSellRaw(s.raw, router, sc.token) !== null).length;
            await driveChain(sc, { mode: 'miss', until: () => privateSells() === 2, what: "the exit's last private attempt sent" });
            expect(opLogged('exit.private.not-landed', fromLog)).toBe(false);
            await b.fire();
            await driveChain(sc, { mode: 'miss', until: () => bBuys().length > 0, what: "B's first buy bundle" });
            giveUp.abort();
            await driveChain(sc, { mode: 'miss', until: () => result !== undefined, what: 'the exit returning' });

            // Preconditions: the exit returned held and its fallback never sold.
            expect(result).toBe(false);
            expect(opLogged('exit.fallback.public.mined', fromLog)).toBe(false);
            const failedEntries = opEntries('exit.failed.held', fromLog);
            expect(failedEntries).toHaveLength(1);
            const failed: [(typeof failedEntries)[number], ...typeof failedEntries] = [
                must(failedEntries[0], 'the exit.failed.held entry'),
                ...failedEntries.slice(1),
            ];
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
            expect(String(failed[0].detail ?? '')).toMatch(/abort/i);

            // closes-finding: AUD-EXIT-042
            fixedBug(ctx, 'AUD-EXIT-042', {
                claim: 'lock-wait-after-signature-counted-as-exit-error',
                correct: { why: 'lock-wait-ended', failureCount: 1 },
                actual: { why: failed[0].why, failureCount: exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? 0 },
            });
            expect(String(failed[0].detail)).toContain('NONCE_LOCK_ABORTED');
            expect(recordedAlerts().some((a) => a.message.includes('its wallet lock wait ended after part of the exit was signed'))).toBe(true);
        },
    );
});
