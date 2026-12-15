// test/realpath/triage/AUD-EXIT-046.test.ts
// Phase 24 plan 24-27 Task 6 (AUD-EXIT-046, 24-REVIEW.md IN-14): un-caught fire-and-forget alerts.
//
// The sites: src/exitEngine.ts sends five alerts as `void sendCtxAlert(...)` with no handler: the dust check's
// decimals-unknown alert (readPositionDecimals), the stop-loss history reset, an intent close with no handler, and
// the two trades-row write failures (full and partial sell). sendCtxAlert calls broadcast() outside its own try
// (src/utils/notifier.ts), so a throw there rejects the discarded promise: an unhandledRejection, which the D-01
// process net turns into a full controlled shutdown that leaves every position unmonitored. alertNoWait exists
// for exactly this (it catches and logs exit.alert.failed).
//
// Proof on the real path, claim discarded-alert-rejection-unhandled, at the decimals site: a real ETH V2 position,
// bought and armed by the running bot. The routine sell quote fails (the router's getAmountsOut reverts) and the
// token's decimals() read fails once; the notifier's send throws (harness failAlerts: a rejection no caller handles
// is counted, as the process would see it). A routine stop-loss exit (executeFullSell) finds no floor, sends
// nothing, and its balance-truth check reads the decimals, fails and alerts. Correct: every rejected alert is
// handled (0 unobserved) and the failure is logged (exit.alert.failed).
//
// Converted to fixedBug with the fix: the five sites send through alertNoWait (not awaited, its failure caught and
// logged exit.alert.failed); src/exitEngine.ts has no `void sendCtxAlert(` left.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY } from '../harness/chain.ts';
import { failAlerts, recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-EXIT-046: a fire-and-forget exit alert whose send throws is an unhandled rejection', () => {
    it(
        'discarded-alert-rejection-unhandled: the decimals-unknown alert of a dust check is discarded unhandled when the notifier throws',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            // No routine floor: the sell quote reverts. The token's decimals() read fails once (the dust check's).
            node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', REVERT_EMPTY);
            const decimalsFault = node.failNext('eth_call', {
                selector: 'decimals()',
                to: sc.token,
                times: 1,
                error: { code: 3, message: 'execution reverted', data: '0x' },
            });
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fail = failAlerts();
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-046')
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            for (let i = 0; i < 100 && result === undefined; i++) await stepFor(50);
            await stepFor(200);
            fail.restore();

            // Precondition: the exit found no floor, the decimals read failed and its alert was sent.
            expect(result).toBe(false);
            expect(decimalsFault.fired).toBe(1);
            expect(opLogged('exit.dust.decimals-unknown', fromLog)).toBe(true);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .some((a) => String(a.message).includes('decimals could not be read')),
            ).toBe(true);

            // closes-finding: AUD-EXIT-046
            fixedBug(ctx, 'AUD-EXIT-046', {
                claim: 'discarded-alert-rejection-unhandled',
                correct: { unobservedRejections: 0, failureLogged: true },
                actual: { unobservedRejections: fail.unobserved, failureLogged: opLogged('exit.alert.failed', fromLog) },
            });
        },
    );
});
