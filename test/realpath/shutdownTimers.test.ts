// test/realpath/shutdownTimers.test.ts
// Phase 27 plan 27-20 Task 1 (QUAL-05; AC-41, AC-42; CONTEXT D-17; RESEARCH Pitfalls 10 and 11): after a
// completed shutdown the bot leaves no timer running, except the named shutdown backstop.
//
// What runs: the real startMultiChainBot, in this process on the fake chain (never a bot process), through
// fixtures/AUD-API-002-restart.ts withRealBoot (plan 23-24's recipe: real preflight, the DEX listeners, the
// anti-rug lifecycle, the real dashboard API and the real signal handler). The body buys and arms one ETH
// V2 position through the listeners the boot started, so the exit poll, the anti-rug lifecycle and the
// boot's own intervals are all running. withRealBoot then ends the boot through its real SIGINT listener and
// pins the whole cleanup (its log lines, closeDb, exit 0).
//
// What is measured, as the cleanup closes the database (an observer on the connection's close, the
// pattern of the harness's own installDbCapture, calling the real close through) and after it:
//   - the registry was disposed before the database closed, with no live handle (AC-42);
//   - nothing was in flight at disposal: no in-flight buy (the drain 'in-flight-buys' had nothing to wait
//     for) and no sell lock held on the position;
//   - the registry's live count is 0 and its only armed backstop is 'shutdown.grace' (D-17: excluded by
//     name, unref'd, ends with the process);
//   - process.getActiveResourcesInfo() lists no Timeout or Immediate the boot added (AC-41). The harness
//     runs on fake timers, so this sees a real timer only if some code captured the real globals; the
//     live count covers the fake and the unref'd ones (Pitfall 10);
//   - the fake clock holds exactly one timer, the backstop: no bot timer outside the registry, and none of
//     ethers' (measured at 27-20 after every src/ timer moved to the registry).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { createScenario } from './harness/world.ts';
import { BOOT_OVERRIDES, deployBootContracts, withRealBoot } from './triage/fixtures/AUD-API-002-restart.ts';
import { buyAndMine, buyRow, opLogged, waitAntiRugArmed } from './triage/fixtures/AUD-EXIT-002-position.ts';

// A real boot plus the cold import of the bot graph (as test/realpath/ordering/boot.test.ts).
const BOOT_TEST_TIMEOUT_MS = 60_000;

/** How many of each timer-like resource the process holds now (Timeout, Immediate). */
function timerResources(): { Timeout: number; Immediate: number } {
    const info = process.getActiveResourcesInfo();
    return { Timeout: info.filter((r) => r === 'Timeout').length, Immediate: info.filter((r) => r === 'Immediate').length };
}

interface AtClose {
    disposed: boolean;
    live: number;
    liveNames: string[];
    inFlightBuys: number;
    sellLockHolder: string | null;
}

describe('AC-41, AC-42, D-17: a completed shutdown leaves no timer but the named backstop', () => {
    it(
        'after a boot with an armed position and its SIGINT shutdown, the registry was disposed before the database closed with nothing in flight, its live count is 0, shutdown.grace is the only backstop, and no Timeout or Immediate was added',
        { timeout: BOOT_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            // The scenario graph's own modules (loadGraph reset the registry and imported this graph).
            const timers = await import('../../src/infra/timers.ts');
            const buyState = await import('../../src/execution/buyState.ts');
            const before = timerResources();

            let atClose: AtClose | null = null;
            const conn = sc.graph.db;
            const close = conn.close.bind(conn);
            Object.defineProperty(conn, 'close', {
                configurable: true,
                writable: true,
                value: function observeClose(this: typeof conn): typeof conn {
                    atClose ??= {
                        disposed: timers.isDisposed(),
                        live: timers.liveCount(),
                        liveNames: timers.liveNames(),
                        inFlightBuys: buyState.inFlightBuys.size,
                        sellLockHolder: sc.graph.exitManager.sellLockHolder('eth', sc.token),
                    };
                    return close();
                },
            });

            await withRealBoot(
                sc,
                async () => {
                    await buyAndMine(sc);
                    await waitAntiRugArmed(sc);
                    expect(opLogged('exit.monitor.started')).toBe(true);
                    expect(buyRow(sc)?.status).toBe('pending');
                    // The bot's timers are running through the registry before the signal.
                    expect(timers.isDisposed()).toBe(false);
                    expect(timers.liveCount(), 'live registry handles before the signal').toBeGreaterThan(0);
                },
                { armedToken: sc.token },
            );

            // AC-42: drain, then dispose, then close the database.
            expect(atClose, 'the cleanup closed the database').not.toBeNull();
            expect(atClose).toEqual({ disposed: true, live: 0, liveNames: [], inFlightBuys: 0, sellLockHolder: null });
            // AC-41 and D-17: nothing live after the shutdown, the force-exit backstop excluded by name.
            expect(timers.liveCount()).toBe(0);
            expect(timers.liveNames()).toEqual([]);
            expect(timers.armedBackstops()).toEqual(['shutdown.grace']);
            expect(vi.getTimerCount(), 'fake timers after the shutdown (shutdown.grace only)').toBe(1);
            const after = timerResources();
            expect(after.Timeout, 'Timeout resources added since before the boot').toBeLessThanOrEqual(before.Timeout);
            expect(after.Immediate, 'Immediate resources added since before the boot').toBeLessThanOrEqual(before.Immediate);
        },
    );
});
