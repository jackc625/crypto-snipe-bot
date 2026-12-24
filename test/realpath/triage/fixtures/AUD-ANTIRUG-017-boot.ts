// test/realpath/triage/fixtures/AUD-ANTIRUG-017-boot.ts
// Phase 24 plan 24-09 Task 3 fixture (not a test file): one in-process boot of the real src/bot.ts
// startMultiChainBot on the scenario's graph, for AUD-ANTIRUG-017's duration-suffix claim. The boot
// either refuses (the promise rejects: its message is returned) or starts; a started bot is ended
// through its own real SIGINT listener, exactly as test/realpath/ordering/boot.test.ts ends its boot
// (the cleanup stops the API server and destroys the chain's WebSocket owner; the harness teardown
// closes what the cleanup does not reach under Vitest), and everything the boot added to the
// process (signal listeners, a listening server) is removed whatever happens. process.exit is
// replaced by a recorder for the call (the AC-02 mock gate's permitted spy). Nothing else is mocked.
//
// Create the scenario with BOOT_OVERRIDES and call deployBootContracts first (both from
// fixtures/AUD-API-002-restart.ts, used unchanged).

import * as dc from 'node:diagnostics_channel';
import type * as net from 'node:net';
import { vi } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { subscribedTo } from './AUD-EXIT-002-position.ts';

const LISTEN_END = 'tracing:net.server.listen:asyncEnd';

export interface BootOutcome {
    /** The boot's rejection message, or null when the bot started. */
    refused: string | null;
    /** budgetMs of the boot's own 'watchdog.installed' log line, or null when there was none. */
    watchdogBudgetMs: number | null;
    /** process.exit calls during the boot (the spy records and returns). */
    exitCalls: unknown[];
}

/** Boot once; a started bot is ended through its own SIGINT listener (see the file header). */
export async function bootOnce(sc: Scenario): Promise<BootOutcome> {
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const bound: net.Server[] = [];
    const onEnd = (m: unknown): void => void bound.push((m as { server: net.Server }).server);
    dc.subscribe(LISTEN_END, onEnd);
    const exitCalls: unknown[] = [];
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: unknown) => {
        exitCalls.push(code);
        return undefined as never;
    });
    const fromLog = recordedLogs().length;
    let refused: string | null = null;
    try {
        try {
            await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
        } catch (e) {
            refused = e instanceof Error ? e.message : String(e);
        }
        const installed = recordedLogs()
            .slice(fromLog)
            .find((l) => l.obj?.op === 'watchdog.installed');
        const watchdogBudgetMs = typeof installed?.obj?.budgetMs === 'number' ? installed.obj.budgetMs : null;
        if (refused === null) {
            // The bot started: let its listen callback and its DEX subscriptions land, then end it
            // through its own SIGINT listener (the two-stage handler's first stage).
            await stepUntilTrue(
                () =>
                    recordedLogs()
                        .slice(fromLog)
                        .some((l) => l.msg === 'Dashboard API server started'),
                { what: "the API server's listen callback" },
            );
            for (const dex of sc.ctx.chain.dexes)
                await stepUntilTrue(() => subscribedTo(sc, dex.factoryAddress), { what: `the booted ${dex.name} listener subscribing to its factory` });
            const added = process.listeners('SIGINT').filter((l) => !sigintBefore.includes(l));
            for (const l of added) (l as () => void)();
            for (let i = 0; i < 50; i++) await Promise.resolve();
        }
        return { refused, watchdogBudgetMs, exitCalls };
    } finally {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        dc.unsubscribe(LISTEN_END, onEnd);
        exitSpy.mockRestore();
        for (const s of bound) if (s.listening) s.close();
    }
}
