// test/realpath/triage/AUD-EXIT-021.test.ts
// Phase 24 plan 24-17 Task 4 (AUD-EXIT-021, card OD-38, ruling D-33; 24-FIX-PROTOCOL.md section 3 step 2,
// RED first): exits await Telegram alerts that have no timeout before the money action, so a hung
// Telegram request delays the sell (and the watchdog awaits one after an overrun).
//
// The sites (src/exitEngine.ts): the full sell awaits sendCtxAlert(<header> <reason>) before it builds or
// signs anything; the partial sell and the public fallback await theirs before their submits;
// src/utils/exitWatchdog.ts awaits its overrun alert; src/utils/notifier.ts axios.post has no timeout.
//
// Proof on the real path: a real ETH V2 snipe, armed by the running bot. The alert channel is then held
// (harness holdAlerts: every notifier call is recorded at once but never answered, as a Telegram endpoint
// that never answers). Another wallet sells into the pool (a real router swap mined with the pair's own
// events) so the price falls about half, and two poll intervals of fake time pass.
//
// What is measured: whether the stop-loss's private sell is signed (its bundle reaches the relay) while
// the alert channel is held. Correct: the sell is signed within those polls, and its alert is sent
// without blocking it. Today: the trigger fires and the alert is recorded, but the sell waits on the
// alert and nothing is signed.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.
//
// Fixed in plan 24-17 Task 4 (OD-38, D-33): every exit-path alert is sent without being awaited (with its
// failure contained), the watchdogs never await their overrun alerts, and the notifier's axios.post is
// bounded by RPC_TIMEOUT_MS. The claim is converted to fixedBug with `correct` unchanged; details after
// the marker, old -> new: nothing reached the relay -> the stop-loss's private sell was signed while the
// alert channel was still held, its alert recorded and still unanswered.

import { describe, expect, it } from 'vitest';
import { holdAlerts, recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, v2AmountOut } from '../harness/world.ts';
import { buyAndMine, listen, opEntries, settleApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { foreignTrade, installSellPath, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';

describe('AUD-EXIT-021: exit sells wait on Telegram alerts that never answer (RC-21)', () => {
    // Measured on Node 22 (plan 24-17): about 2 s alone.
    it(
        'sell-waits-on-hung-alert: with the alert channel never answering, a stop-loss fires but its sell is not signed within two polls',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pollMs = sc.graph.exitEngine.exitConfig.pollIntervalMs;
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            const fromLogArm = recordedLogs().length;
            await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            installSellPath(sc, { bought });
            await settleApproveAtBuy(sc, { fromLog: fromLogArm });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const sellsBefore = sellsSubmitted(sc).length;

            const hold = holdAlerts();
            await foreignTrade(sc, { sellTokens: sc.reserves.token });
            await stepFor(2 * pollMs, 50);

            // Setup facts, true under the bug and the fix: the stop-loss fired and its alert reached the
            // (held) channel.
            expect(opEntries('exit.trigger.stop-loss', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(recordedAlerts().length).toBeGreaterThan(fromAlert);
            const sellSignedWhileAlertHeld = sellsSubmitted(sc).length > sellsBefore;

            // closes-finding: AUD-EXIT-021
            fixedBug(ctx, 'AUD-EXIT-021', {
                claim: 'sell-waits-on-hung-alert',
                correct: { sellSignedWhileAlertHeld: true },
                actual: { sellSignedWhileAlertHeld },
            });
            // How it behaves now: the sell reached the relay while its alert was still unanswered.
            expect(hold.heldCount).toBeGreaterThanOrEqual(1);
            expect(sellsSubmitted(sc).slice(sellsBefore)[0]).toEqual(expect.objectContaining({ route: 'bundle' }));
            hold.release();
        },
    );
});
