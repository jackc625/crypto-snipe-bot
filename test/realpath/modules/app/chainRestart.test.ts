// test/realpath/modules/app/chainRestart.test.ts
// Phase 28 plan 28-19 (TEST-06, D-07, D-08; AUD-TESTU-020): the dashboard Start's onRestart (src/app/boot.ts
// restartChainListeners, the private callback startMultiChainBot hands the API server) on the real boot. Rewritten
// from test/unit/chainRestart.test.ts, which never ran that callback: it called its own mocked MEV strategy and
// re-typed the flow in the test body, so a broken onRestart passed it.
//
// The one case left after D-09 (28-PRUNE-LIST.md names the covering tests of the others): a chain whose MEV relay
// answers the health check as unhealthy. It runs on BSC, whose strategy (bloXroute) pings its relay over HTTP; the
// relay is outside HTTP (the harness axios route), and it refuses the bot's Authorization header from the Start on
// (the header the relay checks is changed with vi.stubEnv, the one the bot loaded at boot stays), as a relay does
// once the key is revoked. Observed: the Start route's own answer (200, status running, the warning), the relay
// ping the Start sent, the warning log line, and every DEX listener of the chain resumed once on the one socket.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { harnessState } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { BOOT_OVERRIDES, chainRoute, deployBootContracts, withRealBoot } from '../../triage/fixtures/AUD-API-002-restart.ts';

// A real boot plus the cold import of the bot graph (as test/realpath/ordering/boot.test.ts).
const BOOT_TEST_TIMEOUT_MS = 60_000;

afterEach(() => {
    vi.unstubAllEnvs();
});

/** The bloXroute health-check pings that reached the relay since `from` (harness HTTP log index). */
function relayPings(from: number): number {
    return harnessState()
        .httpLog.slice(from)
        .filter((h) => h.method === 'post' && (h.data as { method?: unknown } | null)?.method === 'ping').length;
}

/** Log subscriptions on the node whose filter names `address`. */
function covering(sc: Scenario, address: string): number {
    return sc.node.subscriptions.filter((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(address.toLowerCase())).length;
}

describe('the dashboard Start runs the real onRestart (AUD-TESTU-020)', () => {
    it(
        'a Start while the MEV relay refuses the health check answers running with the warning "MEV service unreachable", after one relay ping, and resumes every DEX listener once',
        { timeout: BOOT_TEST_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2', overrides: BOOT_OVERRIDES });
            deployBootContracts(sc);
            expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
            await withRealBoot(sc, async ({ dash, cookie }) => {
                expect(await chainRoute(dash, cookie, 'bsc', 'stop')).toEqual({ ok: true, chain: 'bsc', status: 'stopped' });
                for (const dex of sc.ctx.chain.dexes) expect(covering(sc, dex.factoryAddress), `${dex.name} after Stop`).toBe(0);

                // The relay refuses the bot's key from here on.
                vi.stubEnv('BLOXROUTE_AUTH_HEADER', 'realpath-chain-restart-revoked-key');
                const fromHttp = harnessState().httpLog.length;
                const fromLog = recordedLogs().length;
                expect(await chainRoute(dash, cookie, 'bsc', 'start')).toEqual({
                    ok: true,
                    chain: 'bsc',
                    status: 'running',
                    warnings: ['MEV service unreachable'],
                });
                expect(relayPings(fromHttp), 'health-check pings the Start sent').toBe(1);
                const lines = recordedLogs().slice(fromLog);
                expect(lines.filter((l) => l.msg === 'MEV service unreachable during chain restart')).toHaveLength(1);
                expect(lines.filter((l) => l.msg === 'Chain restarted with warnings').map((l) => l.obj?.warnings)).toEqual([['MEV service unreachable']]);
                // Every DEX listener resumed on the owner, once each, on the one live socket.
                expect(lines.filter((l) => l.msg === 'DEX listener restarted').map((l) => l.obj?.dex)).toEqual(sc.ctx.chain.dexes.map((d) => d.name));
                for (const dex of sc.ctx.chain.dexes)
                    await stepUntilTrue(() => covering(sc, dex.factoryAddress) === 1, { what: `the ${dex.name} factory subscription after Start` });
                expect(new Set(sc.node.subscriptions.filter((s) => s.kind === 'logs').map((s) => s.connection.socket)).size).toBe(1);
                vi.unstubAllEnvs();
            });
        },
    );
});
