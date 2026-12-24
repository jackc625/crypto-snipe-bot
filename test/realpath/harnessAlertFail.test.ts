// test/realpath/harnessAlertFail.test.ts
// Phase 24 plan 24-27 slice 6 (AUD-EXIT-046; 24-FIX-PROTOCOL.md section 4: an additive harness capability lands in
// its own commit with a self-test): failAlerts() makes the harness notifier behave as a notifier whose send throws.
// While failing, every notifier call is recorded at once and its promise rejects when a caller first attaches a
// handler (then, catch, finally, await, Promise.resolve); a promise discarded with no handler never rejects in the
// worker and is counted as unobserved (in the bot process it is an unhandledRejection). restore() ends it; the
// teardown clears a failing channel left behind.

import { describe, expect, it } from 'vitest';
import { failAlerts, recordedAlerts } from './harness/capture.ts';
import { harnessState } from './harness/chain.ts';
import { createScenario } from './harness/world.ts';
import { sendChainAlert, sendCtxAlert, sendTelegramAlert } from '../../src/infra/notifier.ts';

async function drain(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('harness: failAlerts (a notifier whose send throws)', () => {
    it('records each call, rejects it for every kind of handler, and counts only the discarded ones as unobserved', async () => {
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        const from = recordedAlerts().length;
        const fail = failAlerts(new Error('send threw'));
        // Discarded with no handler: never rejects here, counted unobserved.
        void sendCtxAlert(ctx, 'discarded');
        // Each handled form sees the rejection.
        const seen: string[] = [];
        sendChainAlert('[ETH]', 'caught').catch((e: unknown) => seen.push(`catch:${e instanceof Error ? e.message : String(e)}`));
        void Promise.resolve(sendTelegramAlert('resolved')).catch((e: unknown) => seen.push(`resolve:${e instanceof Error ? e.message : String(e)}`));
        await sendCtxAlert(ctx, 'awaited').then(
            () => seen.push('awaited:fulfilled'),
            (e: unknown) => seen.push(`awaited:${e instanceof Error ? e.message : String(e)}`),
        );
        let thrown: unknown;
        try {
            await sendCtxAlert(ctx, 'await-throw');
        } catch (e) {
            thrown = e;
        }
        await drain();
        expect((thrown as Error).message).toBe('send threw');
        expect(seen.sort()).toEqual(['awaited:send threw', 'catch:send threw', 'resolve:send threw']);
        expect(
            recordedAlerts()
                .slice(from)
                .map((a) => a.message),
        ).toEqual(['discarded', 'caught', 'resolved', 'awaited', 'await-throw']);
        expect(fail.calls).toBe(5);
        expect(fail.unobserved).toBe(1);
        fail.restore();
        expect(harnessState().alertFail).toBeNull();
        // After restore the channel answers normally again.
        await expect(sendCtxAlert(ctx, 'after restore')).resolves.toBeUndefined();
    });

    it('a failing channel left at the end of a test is cleared by the teardown', () => {
        failAlerts();
        expect(harnessState().alertFail).not.toBeNull();
    });

    it('the next test starts with the channel answering', async () => {
        expect(harnessState().alertFail).toBeNull();
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        await expect(sendCtxAlert(ctx, 'answering')).resolves.toBeUndefined();
    });
});
