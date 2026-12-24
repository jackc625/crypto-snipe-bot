// test/realpath/wiring/twoStageSigint.test.ts
// Phase 28 plan 28-19 (TEST-06, D-08): the two-stage stop, driven from outside the whole bot. Rewritten from
// test/unit/bot/twoStageSigint.test.ts, which drove createTwoStageShutdown (src/infra/twoStageShutdown.ts) with an
// injected cleanup, and booted startMultiChainBot with its preflight, chain registry, database, providers, API
// server and transaction manager mocked.
//
// Here the real startMultiChainBot starts on the fake chain (inProcessBoot.ts), with its real cleanup
// (src/app/shutdown.ts) behind the real handler. Observed: the signal listeners the boot added, the bot's own
// cleanup lines, process.exit's codes (the permitted spy), the timer registry's armed backstops and the fake clock's
// timer count. The first signal's whole cleanup (what it stops and closes, in order) is pinned by
// test/realpath/ordering/boot.test.ts and test/realpath/shutdownTimers.test.ts; here it is checked to run once.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario } from '../harness/world.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot } from './inProcessBoot.ts';

// A real boot plus the cold import of the bot graph (as test/realpath/ordering/boot.test.ts).
const BOOT_TEST_TIMEOUT_MS = 60_000;
/** SIGINT_GRACE_MS for these boots (read when the handler is installed); not the 8000 default, so it is the knob's value that is seen. */
const GRACE_MS = 1234;

const FIRST_SIGNAL_LINE = 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now';
const SECOND_SIGNAL_LINE = 'Second signal — forcing immediate exit';

function linesFrom(from: number): Array<{ msg: string | undefined; obj: Record<string, unknown> | undefined }> {
    return recordedLogs()
        .slice(from)
        .map((l) => ({ msg: l.msg, obj: l.obj }));
}

describe('the two-stage stop of the whole bot (D-SIGINT-TWO-STAGE)', () => {
    it(
        'the first SIGINT runs the real cleanup once (exit 0) and arms one grace backstop; a second SIGINT exits 130 at once with no second cleanup or timer, and a SIGTERM after it exits 130 too',
        { timeout: BOOT_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...WIRING_BOOT_ENV, SIGINT_GRACE_MS: String(GRACE_MS) } });
            deployWiringContracts(sc);
            const timers = await import('../../../src/infra/timers.ts');
            await withBootedBot(sc, async (bot) => {
                await settleSubscriptionTraffic(sc, 'before the signal');
                expect(timers.armedBackstops(), 'backstops before the signal').toEqual([]);

                const first = recordedLogs().length;
                bot.sigint();
                const cleanup = linesFrom(first);
                expect(cleanup[0]).toEqual({ msg: FIRST_SIGNAL_LINE, obj: { signal: 'SIGINT', graceMs: GRACE_MS } });
                expect(cleanup.filter((l) => l.obj?.op === 'shutdown.cleanup')).toHaveLength(1);
                expect(cleanup.filter((l) => l.obj?.op === 'shutdown.complete').map((l) => l.obj)).toEqual([{ op: 'shutdown.complete', exitCode: 0 }]);
                expect(bot.exitCalls, 'exit calls on the first signal').toEqual([0]);
                expect(sc.graph.db.open, 'the database after the cleanup').toBe(false);
                expect(bot.server.listening, 'the dashboard server after the cleanup').toBe(false);
                // The one force-exit timer: the registry's named backstop, the only timer left on the clock.
                expect(timers.armedBackstops()).toEqual(['shutdown.grace']);
                expect(vi.getTimerCount(), 'fake timers after the first signal').toBe(1);

                const second = recordedLogs().length;
                bot.sigint();
                expect(bot.exitCalls, 'exit calls after the second SIGINT').toEqual([0, 130]);
                expect(linesFrom(second).map((l) => l.msg)).toEqual([SECOND_SIGNAL_LINE]);
                expect(timers.armedBackstops()).toEqual(['shutdown.grace']);
                expect(vi.getTimerCount(), 'fake timers after the second signal').toBe(1);

                const third = recordedLogs().length;
                bot.sigterm();
                expect(bot.exitCalls, 'exit calls after a SIGTERM').toEqual([0, 130, 130]);
                expect(linesFrom(third).map((l) => l.msg)).toEqual([SECOND_SIGNAL_LINE]);
                expect(vi.getTimerCount()).toBe(1);
            });
        },
    );

    it('the grace backstop the first signal armed forces exit 1 at SIGINT_GRACE_MS, not a millisecond before', { timeout: BOOT_TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...WIRING_BOOT_ENV, SIGINT_GRACE_MS: String(GRACE_MS) } });
        deployWiringContracts(sc);
        await withBootedBot(sc, async (bot) => {
            await settleSubscriptionTraffic(sc, 'before the signal');
            bot.sigint();
            // The process.exit spy returns, so the process is still here when the backstop comes due, as when a
            // cleanup step parks the loop.
            expect(bot.exitCalls).toEqual([0]);
            const from = recordedLogs().length;
            vi.advanceTimersByTime(GRACE_MS - 1);
            expect(bot.exitCalls, `exit calls at ${GRACE_MS - 1} ms`).toEqual([0]);
            vi.advanceTimersByTime(1);
            expect(bot.exitCalls, `exit calls at ${GRACE_MS} ms`).toEqual([0, 1]);
            expect(linesFrom(from)).toEqual([{ msg: 'Grace timeout elapsed — forcing exit', obj: { graceMs: GRACE_MS } }]);
            expect(vi.getTimerCount(), 'fake timers after the backstop fired').toBe(0);
        });
    });
});
