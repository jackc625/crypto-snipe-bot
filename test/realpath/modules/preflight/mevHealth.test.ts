// test/realpath/modules/preflight/mevHealth.test.ts
// The preflight MEV health check (src/ops/preflight/checks/mev.ts checkMevHealth, OPS-LIVE-04): a passthrough
// chain passes without a check; otherwise the chain's real MEV strategy (src/submission/txManager.ts
// createMevStrategy) runs its own healthCheck and the result is its verdict.
//
// Phase 28 plan 28-28 Task 3 (TEST-06, D-07, D-10): moved here from test/unit/preflight/mevHealth.test.ts, which
// faked the transaction manager (createMevStrategy and a healthCheck that answered what each case wanted), the
// database module, the notifier and the logger, and cast a hand-built chain to the chain type. Here each case
// runs the real check, and through it the real strategy, on a scenario's chain context:
//   - ETH, Flashbots: the strategy's check verifies its auth key; the scenario's key passes it, and a key that is
//     no private key, put in the chain config's mevConfig (the boot refuses such a FLASHBOTS_AUTH_KEY before any
//     check), fails it;
//   - BSC, bloXroute: the strategy pings its relay over HTTP (outside HTTP, the harness relay route); the relay
//     refuses the bot's key (the header it checks changes, as test/realpath/modules/app/periodicChecks.test.ts does);
//   - Base, passthrough: no strategy is made and nothing is sent.
//
// Only the harness mocks are in use (harness/setup.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';
import type { PreflightChain, PreflightResult } from '../../../../src/ops/preflight/index.ts';

const TEST_TIMEOUT_MS = 60_000;

afterEach(() => {
    vi.unstubAllEnvs();
});

/** The real check on the scenario's chain, under virtual time. */
async function checkMev(sc: Scenario, config = sc.ctx.chain): Promise<PreflightResult> {
    const { checkMevHealth } = await import('../../../../src/ops/preflight/index.ts');
    const chain: PreflightChain = { ...config, httpProvider: sc.ctx.httpProvider, wallet: sc.ctx.wallet };
    return stepUntil(checkMevHealth(chain));
}

/** The bloXroute health-check pings that reached the relay (harness HTTP log). */
function relayPings(): number {
    return harnessState().httpLog.filter((h) => h.method === 'post' && (h.data as { method?: unknown } | null)?.method === 'ping').length;
}

/** The log lines with this message since `from`. */
function linesSince(from: number, msg: string): number {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.msg === msg).length;
}

describe('checkMevHealth on the real path', () => {
    it('fails when Flashbots healthCheck returns false on ETH', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const fromLog = recordedLogs().length;
        // The chain config's Flashbots auth key is no private key (the boot refuses such a FLASHBOTS_AUTH_KEY
        // before any check runs, so the plainly wrong value is put in the chain's own mevConfig).
        const result = await checkMev(sc, { ...sc.ctx.chain, mevConfig: { ...sc.ctx.chain.mevConfig, authKey: 'not-a-private-key' } });
        expect(result).toEqual({
            chain: 'eth',
            check: 'mev-health',
            passed: false,
            reason: 'MEV health check failed for strategy flashbots',
            details: { strategy: 'flashbots' },
        });
        expect(linesSince(fromLog, 'Flashbots health check failed'), "the strategy's own check ran and failed").toBe(1);
    });

    it('fails when bloXroute healthCheck returns false on BSC', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        // The relay refuses the bot's key from now on (the bot's loaded key stays).
        vi.stubEnv('BLOXROUTE_AUTH_HEADER', 'realpath-preflight-mev-health-revoked-key');
        const pings = relayPings();
        const result = await checkMev(sc);
        expect(result).toEqual({
            chain: 'bsc',
            check: 'mev-health',
            passed: false,
            reason: 'MEV health check failed for strategy bloxroute',
            details: { strategy: 'bloxroute' },
        });
        expect(relayPings() - pings, 'one ping reached the relay').toBe(1);
    });

    it.each([401, 403])('fails when bloXroute answers the ping with the error code %i in its body', { timeout: TEST_TIMEOUT_MS }, async (code) => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const route = must(
            harnessState().httpRoutes.find((r) => r.prefix === sc.ctx.chain.mevConfig.endpoint),
            'the bloXroute route',
        );
        route.handler = () => ({ status: 200, data: { jsonrpc: '2.0', id: 1, error: { code, message: 'invalid credentials' } } });
        const fromLog = recordedLogs().length;
        expect(await checkMev(sc)).toMatchObject({ chain: 'bsc', passed: false, reason: 'MEV health check failed for strategy bloxroute' });
        expect(linesSince(fromLog, 'bloXroute auth failure')).toBe(1);
        expect(linesSince(fromLog, 'bloXroute health check passed')).toBe(0);
    });

    it(
        'passes (passed: true, reason: passthrough) for passthrough strategy (Base/Arb) WITHOUT invoking healthCheck',
        { timeout: TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v2' });
            // Let the chain context's own WebSocket subscription settle first.
            await stepFor(1_000);
            const http = harnessState().httpLog.length;
            const calls = sc.node.callLog.length;
            const result = await checkMev(sc);
            expect(result).toEqual({ chain: 'base', check: 'mev-health', passed: true, reason: 'passthrough', details: { strategy: 'passthrough' } });
            expect(harnessState().httpLog.length, 'no relay request').toBe(http);
            expect(
                sc.node.callLog.slice(calls).map((c) => c.method),
                'no node request',
            ).toEqual([]);
        },
    );

    it('passes when healthCheck returns true', { timeout: TEST_TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const fromLog = recordedLogs().length;
        const result = await checkMev(sc);
        expect(result.passed).toBe(true);
        expect(result.check).toBe('mev-health');
        expect(result.details).toEqual({ strategy: 'flashbots' });
        expect(linesSince(fromLog, 'Flashbots health check passed'), "the strategy's own check ran and passed").toBe(1);
    });
});
