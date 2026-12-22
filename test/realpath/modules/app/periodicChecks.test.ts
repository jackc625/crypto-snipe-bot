// test/realpath/modules/app/periodicChecks.test.ts
// Phase 28 plan 28-19 (TEST-06, D-07, D-08): the repeating checks skip a tick while their previous tick still runs
// (OD-80, the D-33 skip rule; AC-33 to AC-35), and every await in a tick is bounded (NAC-9), so a call that never
// answers cannot silence its loop. Rewritten from test/unit/app/periodicChecks.test.ts, which mocked the MEV strategy,
// the wallet check, the database and the notifier, and built the WebSocket owner on a fake socket class.
//
// Here each loop runs on the fake chain with everything below it real: src/app/periodicChecks.ts with the real MEV
// strategy (BSC's bloXroute, whose check is an HTTP ping to its relay) and the real wallet check (the chain's HTTP
// provider, its RPC_TIMEOUT_MS bound, the pause state in the graph's database), and the chain context's own
// WebSocket owner (src/infra/providers/wsHealth.ts) with its head read on that provider. Only what the rules allow
// is controlled: the relay (outside HTTP: it refuses the key, or does not answer), the notifier (held or failing),
// and the node (a held balance or head read). Observed: the relay pings and node reads that went out, the bot's
// own log ops (the skip lines are debug lines of the bot's loggers), its alerts and the pause row.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { failAlerts, holdAlerts, recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { listen, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

const MEV_HEALTH_INTERVAL_MS = 5 * 60 * 1000;
/** RPC_TIMEOUT_MS in test/.env.test. */
const RPC_TIMEOUT_MS = 15_000;
const MEV_UNREACHABLE = 'MEV service unreachable -- snipes will be rejected';
/** The ETH chain's WebSocket health check interval: 3 block times (12 s), at least 30 s. */
const WS_CHECK_MS = 36_000;

afterEach(() => {
    vi.unstubAllEnvs();
});

async function periodicChecks(): Promise<typeof import('../../../../src/app/periodicChecks.ts')> {
    return import('../../../../src/app/periodicChecks.ts');
}

/** The bloXroute health-check pings that reached the relay (harness HTTP log). */
function relayPings(): number {
    return harnessState().httpLog.filter((h) => h.method === 'post' && (h.data as { method?: unknown } | null)?.method === 'ping').length;
}

/** The relay refuses the bot's key from now on (the header it checks changes; the bot's loaded one stays). */
function relayRefusesKey(): void {
    vi.stubEnv('BLOXROUTE_AUTH_HEADER', 'realpath-periodic-checks-revoked-key');
}

/**
 * The relay takes each health-check ping and gives no answer of its own: its gateway answers 504 once the request's
 * own `timeout` option has passed (bloXroute sets 5000 ms). Other relay methods are answered as before.
 */
function relayDoesNotAnswerPings(sc: Scenario): void {
    const endpoint = must(sc.ctx.chain.mevConfig.endpoint, 'the bloXroute relay endpoint');
    const route = must(
        harnessState().httpRoutes.find((r) => r.prefix === endpoint),
        'the scenario relay route',
    );
    const answer = route.handler;
    route.handler = (req) => {
        if ((req.data as { method?: unknown } | null)?.method !== 'ping') return answer(req);
        const timeout = Number((req.config as { timeout?: unknown } | undefined)?.timeout);
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve({ status: 504, data: { message: 'Gateway Timeout' } });
            }, timeout);
        });
    };
}

/** Node calls of `method` so far. */
function calls(sc: Scenario, method: string): number {
    return sc.node.callLog.filter((c) => c.method === method).length;
}

function pauseRow(sc: Scenario): { paused: number; paused_by: string | null } {
    return sc.graph.dbModule.getPauseState.get() as { paused: number; paused_by: string | null };
}

describe('the periodic MEV health check (OD-80, AC-33 to AC-35, NAC-9)', () => {
    it('a tick that comes while the previous check still runs (its unreachable alert not yet sent) is dropped, not queued, and logged at debug with op mev.health.skipped-in-flight', async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { startMevHealthCheck } = await periodicChecks();
        relayRefusesKey();
        const hold = holdAlerts();
        const fromLog = recordedLogs().length;
        startMevHealthCheck([sc.ctx]);

        await stepFor(MEV_HEALTH_INTERVAL_MS);
        expect(relayPings(), 'the first check pinged the relay').toBe(1);
        expect(recordedAlerts().filter((a) => a.message === MEV_UNREACHABLE)).toHaveLength(1);
        await stepFor(MEV_HEALTH_INTERVAL_MS);
        expect(relayPings(), 'the overlapping tick made no second check').toBe(1);
        expect(opEntries('mev.health.skipped-in-flight', fromLog)).toHaveLength(1);

        // The first tick ends; the dropped tick is not run late, and the next interval checks again.
        hold.release();
        await stepFor(1_000);
        expect(relayPings(), 'nothing queued').toBe(1);
        await stepFor(MEV_HEALTH_INTERVAL_MS - 1_000);
        expect(relayPings(), 'the next interval checks again').toBe(2);
        expect(opEntries('mev.health.skipped-in-flight', fromLog)).toHaveLength(1);
    });

    it('a tick whose unreachable alert fails ends (escalated as mev.health-check.failed) and the next tick checks again', async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { startMevHealthCheck } = await periodicChecks();
        relayRefusesKey();
        failAlerts();
        const fromLog = recordedLogs().length;
        startMevHealthCheck([sc.ctx]);

        await stepFor(MEV_HEALTH_INTERVAL_MS);
        expect(relayPings()).toBe(1);
        expect(opEntries('mev.health-check.failed', fromLog)).toHaveLength(1);
        await stepFor(MEV_HEALTH_INTERVAL_MS);
        expect(relayPings(), 'the next tick checked again').toBe(2);
        expect(opEntries('mev.health-check.failed', fromLog)).toHaveLength(2);
        expect(opEntries('mev.health.skipped-in-flight', fromLog)).toEqual([]);
    });

    it('a check whose relay does not answer ends its tick at RPC_TIMEOUT_MS (escalated), before the relay client gives up, and the next tick checks again (NAC-9)', async () => {
        // RPC_TIMEOUT_MS 2000 is below bloXroute's own 5000 ms request timeout, so the loop's bound is what ends the tick.
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2', overrides: { RPC_TIMEOUT_MS: '2000' } });
        const { startMevHealthCheck } = await periodicChecks();
        relayDoesNotAnswerPings(sc);
        const fromLog = recordedLogs().length;
        startMevHealthCheck([sc.ctx]);

        await stepFor(MEV_HEALTH_INTERVAL_MS);
        expect(relayPings()).toBe(1);
        await stepFor(1_990);
        expect(opEntries('mev.health-check.failed', fromLog), 'still within the bound').toEqual([]);
        await stepFor(20);
        const failed = opEntries('mev.health-check.failed', fromLog);
        expect(failed).toHaveLength(1);
        expect(String((must(failed[0], 'the escalation').err as Error | undefined)?.message)).toMatch(/after 2000 ?ms/);

        await stepFor(MEV_HEALTH_INTERVAL_MS - 2_010);
        expect(relayPings(), 'the next tick checked again').toBe(2);
        expect(opEntries('mev.health.skipped-in-flight', fromLog)).toEqual([]);
    });
});

describe('the mid-run wallet check (OD-80, AC-33 to AC-35, NAC-9)', () => {
    it('a tick that comes while the previous balance read still runs is dropped, not queued, and logged at debug with op wallet.midrun.skipped-in-flight', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { startMidRunWalletCheck } = await periodicChecks();
        // An interval shorter than the read's RPC_TIMEOUT_MS bound, so a held read is still running at the next tick.
        const intervalMs = 10_000;
        const read = sc.node.hold('eth_getBalance', { to: sc.wallet.address });
        const fromLog = recordedLogs().length;
        startMidRunWalletCheck([sc.ctx], intervalMs);

        await stepFor(intervalMs + 100);
        expect(read.heldCount, 'the first tick read the balance').toBe(1);
        await stepFor(intervalMs);
        expect(read.heldCount, 'the overlapping tick read nothing').toBe(1);
        expect(opEntries('wallet.midrun.skipped-in-flight', fromLog)).toHaveLength(1);

        read.release();
        await stepFor(1_000);
        expect(calls(sc, 'eth_getBalance'), 'nothing queued').toBe(1);
        await stepFor(intervalMs);
        expect(calls(sc, 'eth_getBalance'), 'the next interval reads again').toBe(2);
        expect(pauseRow(sc).paused, 'no pause on a funded wallet').toBe(0);
        expect(opEntries('wallet.midrun.skipped-in-flight', fromLog)).toHaveLength(1);
    });

    it('a tick whose pause alert fails ends (escalated as wallet.mid-run-check.failed) after pausing, and the next tick reads again', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { startMidRunWalletCheck } = await periodicChecks();
        const intervalMs = 300_000;
        sc.node.setBalance(sc.wallet.address, 0n);
        failAlerts();
        const fromLog = recordedLogs().length;
        startMidRunWalletCheck([sc.ctx], intervalMs);

        await stepFor(intervalMs + 1_000);
        expect(calls(sc, 'eth_getBalance')).toBe(1);
        expect(pauseRow(sc)).toMatchObject({ paused: 1, paused_by: 'preflight' });
        expect(opEntries('wallet.mid-run-check.failed', fromLog)).toHaveLength(1);
        await stepFor(intervalMs);
        expect(calls(sc, 'eth_getBalance'), 'the next tick read again').toBe(2);
        // Already paused: no second alert, so nothing more to escalate.
        expect(opEntries('wallet.mid-run-check.failed', fromLog)).toHaveLength(1);
        expect(opEntries('wallet.midrun.skipped-in-flight', fromLog)).toEqual([]);
    });

    it("a balance read that never answers ends the tick at RPC_TIMEOUT_MS with today's failed-read pause, and the next tick reads again (NAC-9)", async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { startMidRunWalletCheck } = await periodicChecks();
        const intervalMs = 300_000;
        const read = sc.node.hold('eth_getBalance', { to: sc.wallet.address });
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        startMidRunWalletCheck([sc.ctx], intervalMs);

        await stepFor(intervalMs + 100);
        expect(read.heldCount).toBe(1);
        const paused = (): Array<{ level: string; obj?: Record<string, unknown> }> =>
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Mid-run wallet balance check failed; bot paused');
        expect(paused(), 'still within the bound').toEqual([]);
        await stepFor(RPC_TIMEOUT_MS);
        // Today's outcome of a failed balance read: the check fails closed and the bot pauses, once.
        expect(paused()).toHaveLength(1);
        const line = must(paused()[0], 'the pause line');
        expect(line.level).toBe('fatal');
        expect(String(line.obj?.reason)).toMatch(/^wallet balance check threw: /);
        expect(pauseRow(sc)).toMatchObject({ paused: 1, paused_by: 'preflight' });
        expect(
            recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.startsWith('*BOT PAUSED* (wallet undercut)')),
        ).toHaveLength(1);

        await stepFor(intervalMs - RPC_TIMEOUT_MS);
        expect(read.heldCount, 'the next tick read again').toBe(2);
        expect(opEntries('wallet.midrun.skipped-in-flight', fromLog)).toEqual([]);
    });
});

describe('the WebSocket health check (OD-80, D-18, AC-33 to AC-35, NAC-9)', () => {
    it('a check that comes while the previous head read still runs is dropped, not queued, and logged at debug with op ws.health.skipped-in-flight', async () => {
        // RPC_TIMEOUT_MS 60000 is longer than the 36 s check interval, so a held head read is still running at the next check
        // (WATCHDOG_BUDGET_MS must then be at least MEV_CONFIRM_WINDOW_MS 45000 + RPC_TIMEOUT_MS).
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { RPC_TIMEOUT_MS: '60000', WATCHDOG_BUDGET_MS: '105000' } });
        await listen(sc);
        const head = sc.node.hold('eth_blockNumber');
        const fromLog = recordedLogs().length;

        await stepUntilTrue(() => head.heldCount === 1, { what: 'the first health check reading the head', maxSteps: 10_000 });
        await stepFor(WS_CHECK_MS);
        expect(head.heldCount, 'the overlapping check read no second head').toBe(1);
        expect(opEntries('ws.health.skipped-in-flight', fromLog)).toHaveLength(1);

        const before = calls(sc, 'eth_blockNumber');
        head.release();
        await stepFor(1_000);
        expect(calls(sc, 'eth_blockNumber'), 'nothing queued').toBe(before);
        // The answered read counts as the last sign of life, so the next read is at the first check after the
        // stream was silent for another 36 s: within two intervals of the release.
        await stepFor(2 * WS_CHECK_MS);
        expect(calls(sc, 'eth_blockNumber'), 'a later check reads again').toBe(before + 1);
        expect(opEntries('ws.health.skipped-in-flight', fromLog)).toHaveLength(1);
    });

    it('a head read that never answers ends the check at RPC_TIMEOUT_MS (ws.health.check-failed) and the next check reads again (NAC-9)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        const head = sc.node.hold('eth_blockNumber');
        const fromLog = recordedLogs().length;

        await stepUntilTrue(() => head.heldCount === 1, { what: 'the first health check reading the head', maxSteps: 10_000 });
        await stepFor(RPC_TIMEOUT_MS - 1_000);
        expect(opEntries('ws.health.check-failed', fromLog), 'still within the bound').toEqual([]);
        await stepFor(2_000);
        expect(opEntries('ws.health.check-failed', fromLog)).toHaveLength(1);
        await stepFor(WS_CHECK_MS - RPC_TIMEOUT_MS);
        expect(head.heldCount, 'the next check read again').toBe(2);
        expect(opEntries('ws.health.skipped-in-flight', fromLog)).toEqual([]);
    });
});
