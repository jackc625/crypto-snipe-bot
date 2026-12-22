// test/realpath/harnessAlertHold.test.ts
// Phase 24 plan 24-17 Task 4 (AUD-EXIT-021; 24-FIX-PROTOCOL.md section 4: an additive harness capability
// lands in its own commit with a self-test): holdAlerts() makes the harness notifier behave as a
// Telegram endpoint that never answers. While held, every notifier call is recorded at once but its
// promise stays pending; release() answers every held call; the teardown releases a hold left behind.

import { describe, expect, it } from 'vitest';
import { holdAlerts, recordedAlerts } from './harness/capture.ts';
import { harnessState } from './harness/chain.ts';
import { createScenario } from './harness/world.ts';
import { sendChainAlert, sendCtxAlert, sendTelegramAlert } from '../../src/infra/notifier.ts';

/** Whether `p` settled after the pending microtasks drained. */
async function settled(p: Promise<unknown>): Promise<boolean> {
    let done = false;
    void p.then(() => {
        done = true;
    });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return done;
}

describe('harness: holdAlerts (a notifier that never answers)', () => {
    it('records each held call at once, keeps its promise pending, and answers all on release', async () => {
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        const from = recordedAlerts().length;
        expect(await settled(sendCtxAlert(ctx, 'before the hold'))).toBe(true);
        const hold = holdAlerts();
        const a = sendCtxAlert(ctx, 'held one');
        const b = sendChainAlert('[ETH]', 'held two');
        const c = sendTelegramAlert('held three');
        expect(
            recordedAlerts()
                .slice(from)
                .map((x) => x.message),
        ).toEqual(['before the hold', 'held one', 'held two', 'held three']);
        expect(hold.heldCount).toBe(3);
        expect(await settled(a)).toBe(false);
        expect(await settled(b)).toBe(false);
        expect(await settled(c)).toBe(false);
        hold.release();
        expect(hold.heldCount).toBe(0);
        expect(await settled(Promise.all([a, b, c]))).toBe(true);
        // After release the channel answers at once again.
        expect(await settled(sendCtxAlert(ctx, 'after release'))).toBe(true);
        expect(harnessState().alertHold).toBeNull();
    });

    it('a hold left at the end of a test is released by the teardown (the next test starts unheld)', async () => {
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        holdAlerts();
        const pending = sendCtxAlert(ctx, 'left held');
        expect(await settled(pending)).toBe(false);
        expect(harnessState().alertHold).not.toBeNull();
    });

    it('the next test starts with no hold', async () => {
        expect(harnessState().alertHold).toBeNull();
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(await settled(sendCtxAlert(ctx, 'unheld'))).toBe(true);
    });
});
