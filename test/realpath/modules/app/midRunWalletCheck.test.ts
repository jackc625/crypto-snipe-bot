// test/realpath/modules/app/midRunWalletCheck.test.ts
// Phase 28 plan 28-25 (TEST-06, D-07, D-08; AUD-TESTI-015): the mid-run wallet balance check (Phase 20,
// D-MID-RUN-CHECK, OPS-LIVE-02; src/app/periodicChecks.ts startMidRunWalletCheck, started by
// src/app/orchestrator.ts startMultiChainBot every MID_RUN_CHECK_INTERVAL_SEC). Rewritten from
// test/integration/midRunWalletCheck.test.ts, which replaced the wallet check itself, preflight, the chain
// registry and context, the database, the providers, the API server, the Telegram listener and the transaction
// manager, and wrote MID_RUN_CHECK_INTERVAL_SEC straight into process.env.
//
// Here the wallet's balance is read from the fake node by the real check. The interval cases boot the whole bot
// in process (test/realpath/wiring/inProcessBoot.ts), MID_RUN_CHECK_INTERVAL_SEC through the scenario overrides;
// the undercut cases run the real startMidRunWalletCheck over the scenario's chain context. Observed: the node's
// eth_getBalance reads of the bot's wallet and the virtual time between them, the pause row, the dashboard
// broadcasts (the allowed fake broadcaster), the fatal log line and the Telegram alert. The skip of an
// overlapping tick and the bounded read are test/realpath/modules/app/periodicChecks.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { WIRING_BOOT_ENV, deployWiringContracts, settleSubscriptionTraffic, withBootedBot } from '../../wiring/inProcessBoot.ts';
import { must } from '../../../helpers/must.ts';

// A real boot and up to ten virtual minutes of ticks, plus the cold import of the bot graph.
const TEST_TIMEOUT_MS = 120_000;
const FLOOR_REASON = /^wallet balance below floor: 0\.000000000000000001 < \d+(\.\d+)? ETH$/;

interface PauseRow {
    paused: number;
    paused_at: number | null;
    paused_by: string | null;
    reason: string | null;
}

/** The node's eth_getBalance reads of the bot's wallet so far. */
function walletReads(sc: Scenario): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.callLog.filter((c) => c.method === 'eth_getBalance' && String((c.params as unknown[])[0]).toLowerCase() === wallet).length;
}

/** Step the clock (100 ms at a time) until the wallet is read again after `count` reads; the virtual time it was read at. */
async function nextWalletRead(sc: Scenario, count: number, maxMs: number): Promise<number> {
    await stepUntilTrue(() => walletReads(sc) > count, { stepMs: 100, maxSteps: Math.ceil(maxMs / 100), what: `wallet read ${count + 1}` });
    expect(walletReads(sc), 'one read per tick').toBe(count + 1);
    return Date.now();
}

/** Boot the whole bot with `intervalSec` (or the default) and measure the virtual time between two mid-run reads. */
async function midRunIntervalMs(intervalSec?: string): Promise<number> {
    const overrides = intervalSec === undefined ? WIRING_BOOT_ENV : { ...WIRING_BOOT_ENV, MID_RUN_CHECK_INTERVAL_SEC: intervalSec };
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    deployWiringContracts(sc);
    let gap = 0;
    await withBootedBot(sc, async (bot) => {
        const afterBoot = walletReads(sc);
        const first = await nextWalletRead(sc, afterBoot, 610_000);
        const second = await nextWalletRead(sc, afterBoot + 1, 610_000);
        gap = second - first;
        await settleSubscriptionTraffic(sc, 'before the signal');
        bot.sigint();
        expect(bot.exitCalls).toEqual([0]);
    });
    return gap;
}

function pauseBroadcasts(): unknown[] {
    return harnessState()
        .broadcasts.filter((b) => b.type === 'pause_state_change')
        .map((b) => b.data);
}

describe('the mid-run wallet check of the booted bot', () => {
    it(
        'with MID_RUN_CHECK_INTERVAL_SEC unset in the scenario (test/.env.test: 300) the bot reads its wallet balance once per 300 s',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const gap = await midRunIntervalMs();
            expect(Math.abs(gap - 300_000)).toBeLessThanOrEqual(100);
        },
    );

    it('with MID_RUN_CHECK_INTERVAL_SEC=60 the bot reads its wallet balance once per 60 s', { timeout: TEST_TIMEOUT_MS }, async () => {
        const gap = await midRunIntervalMs('60');
        expect(Math.abs(gap - 60_000)).toBeLessThanOrEqual(100);
    });
});

describe('a mid-run undercut (startMidRunWalletCheck on the fake chain)', () => {
    it(
        'a balance below the floor pauses the bot (paused_by preflight, the floor reason), broadcasts pause_state_change, logs it fatal and sends the *BOT PAUSED* alert',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { startMidRunWalletCheck } = await import('../../../../src/app/periodicChecks.ts');
            sc.node.setBalance(sc.wallet.address, 1n);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = pauseBroadcasts().length;
            startMidRunWalletCheck([sc.ctx], 300_000);

            await stepFor(300_000 + 1_000, 100);
            expect(walletReads(sc)).toBe(1);
            const row = sc.graph.dbModule.getPauseState.get() as PauseRow;
            expect(row).toMatchObject({ paused: 1, paused_by: 'preflight' });
            expect(must(row.reason, 'the pause reason')).toMatch(FLOOR_REASON);
            expect(pauseBroadcasts().slice(fromBroadcast)).toEqual([{ paused: true, pausedBy: 'preflight', reason: row.reason }]);
            const fatal = recordedLogs()
                .slice(fromLog)
                .filter((l) => l.level === 'fatal');
            expect(fatal.map((l) => l.msg)).toEqual(['Mid-run wallet balance check failed; bot paused']);
            expect(must(fatal[0], 'the fatal line').obj).toMatchObject({ chain: 'eth', check: 'wallet-balance', passed: false, reason: row.reason });
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message),
            ).toEqual([`*BOT PAUSED* (wallet undercut) -- ${must(row.reason, 'the pause reason')}`]);
        },
    );

    it(
        'T-20-04: already paused, an undercut tick reads the balance but leaves the pause row as it was and broadcasts and alerts nothing',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { startMidRunWalletCheck } = await import('../../../../src/app/periodicChecks.ts');
            sc.graph.dbModule.setPauseState.run(1_700_000_123, 'preflight', 'prior');
            sc.node.setBalance(sc.wallet.address, 1n);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromBroadcast = pauseBroadcasts().length;
            startMidRunWalletCheck([sc.ctx], 300_000);

            await stepFor(2 * 300_000 + 1_000, 100);
            expect(walletReads(sc), 'two ticks read the balance').toBe(2);
            expect(sc.graph.dbModule.getPauseState.get()).toEqual({ paused: 1, paused_at: 1_700_000_123, paused_by: 'preflight', reason: 'prior' });
            expect(pauseBroadcasts().slice(fromBroadcast)).toEqual([]);
            expect(recordedAlerts().slice(fromAlert)).toEqual([]);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.level === 'fatal'),
            ).toEqual([]);
        },
    );
});
