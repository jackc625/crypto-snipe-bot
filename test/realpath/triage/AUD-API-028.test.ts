// test/realpath/triage/AUD-API-028.test.ts
// Phase 24 plan 24-28 Task 4 (D-259, OD-29): AUD-API-028 (24-REVIEW.md IN-39), Stop marks the chain stopped before
// pause('dex'), and the stop does not survive a restart.
//
// The site (src/api/routes/chains.ts POST /:name/stop, src/chainStop.ts): the stopped set is module memory only, so a
// crash or restart silently resumes buying on a chain the operator stopped. And the route marks the chain stopped,
// then awaits wsOwner.pause('dex'); when that rejects, Express answers 500 with the chain already stopped and no
// chain_status_change broadcast, so the UI says "Failed to stop" while the card still shows running, and a retry gets
// "Chain already stopped".
//
// Proof on the real path:
//   - stop-lost-on-restart: the real dashboard server and login over a file database, the real POST
//     /api/chains/eth/stop (200, the chain shown stopped); then a restart on the same database and the same simulated
//     chain (harness restartGraph), a fresh dashboard on the new graph, the real DEX listener started, and the
//     scenario's V2 launch delivered. Measured: the status the new dashboard shows for eth, and whether the bot
//     bought the launch.
//       Correct:  eth is shown stopped and nothing is bought (the stop holds until Start).
//       Observed: eth is shown running and the launch is bought.
//   - pause-reject-500: the real route over a chain context whose WebSocket owner is a stand-in whose pause('dex')
//     rejects (the real owner's detach errors are contained, so only a stand-in reaches this branch). Measured: the
//     reply, the chain status shown afterwards, and the chain_status_change broadcasts (the harness broadcaster).
//       Correct:  200 { ok: true, ... status: 'stopped', warning }, eth shown stopped, the status broadcast.
//       Observed: 500, eth shown stopped, no broadcast.
// Fixed by plan 24-28 Task 4 (D-259): schema step 18 creates chain_stop (chain TEXT PRIMARY KEY, stopped_at INTEGER NOT
// NULL); Stop writes the chain's row, Start deletes it, and src/chainStop.ts seeds its set from the table on first read
// (op chain.stop.restored); the route catches a rejected pause, still broadcasts the status and answers
// { ok: true, ..., warning }. Both claims below are fixedBug (observed values were the ones above).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything (the stand-in owner is a plain
// object on a copy of the scenario's context, given to the real route).

import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil } from '../harness/world.ts';
import { LOOPBACK_DASHBOARD_ENV, startDashboard, type Dashboard } from './fixtures/AUD-BUY-011-dashboard.ts';
import { buyRow, listen, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The real dashboard over `contexts` on this scenario's graph, logged in. */
async function dashboardOver(contexts: unknown[]): Promise<{ dash: Dashboard; cookie: string }> {
    const { startApiServer } = await import('../../../src/api/server.ts');
    const dash = await startDashboard(startApiServer, contexts);
    const cookie = await stepUntil(dash.login());
    return { dash, cookie };
}

/** What GET /api/chains shows for each chain, as [name, status]. */
async function shown(dash: Dashboard, cookie: string): Promise<Array<[string, string]>> {
    const r = await stepUntil(dash.request('GET', '/api/chains', { cookie }));
    expect(r.status).toBe(200);
    return (r.body as { chains: Array<{ name: string; status: string }> }).chains.map((c) => [c.name, c.status]);
}

describe('AUD-API-028: the dashboard Stop does not survive a restart, and a pause that rejects answers 500', () => {
    it('stop-lost-on-restart: a chain stopped from the dashboard buys again after a restart on the same database', { timeout: 180_000 }, async (ctx) => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            db: { file: createTempDbFile() },
            overrides: { ...LOOPBACK_DASHBOARD_ENV },
        });
        const before = await dashboardOver([sc.ctx]);
        const stop = await stepUntil(before.dash.request('POST', '/api/chains/eth/stop', { cookie: before.cookie }));
        expect(stop.status).toBe(200);
        expect(await shown(before.dash, before.cookie)).toEqual([['eth', 'stopped']]);

        await restartGraph(sc);
        const after = await dashboardOver([sc.ctx]);
        const statusAfter = await shown(after.dash, after.cookie);
        await listen(sc);
        await sc.fireNewPair();
        const end = Date.now() + 30_000;
        while (sc.node.submitted.length === 0 && buyRow(sc) === undefined && Date.now() < end) await stepFor(500);

        // closes-finding: AUD-API-028
        fixedBug(ctx, 'AUD-API-028', {
            claim: 'stop-lost-on-restart',
            correct: { statusAfterRestart: [['eth', 'stopped']], boughtAfterRestart: false },
            actual: { statusAfterRestart: statusAfter, boughtAfterRestart: sc.node.submitted.length > 0 || buyRow(sc) !== undefined },
        });
        // The restored stop is logged once, naming the chain.
        const restored = opEntries('chain.stop.restored');
        expect(restored).toHaveLength(1);
        expect((must(restored[0], 'restored[0]').chains as Array<{ chain: string }>).map((c) => c.chain)).toEqual(['eth']);
    });

    it(
        'pause-reject-500: when pausing the DEX listeners rejects, Stop answers 500 with the chain stopped and broadcasts nothing',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const standInOwner = {
                pause: (): Promise<void> => Promise.reject(new Error('stand-in: pausing the DEX subscribers failed')),
                resume: (): Promise<void> => Promise.resolve(),
                isUp: (): boolean => true,
                subscribers: (): unknown[] => [],
                destroyed: false,
            };
            const standInCtx = { ...sc.ctx, wsOwner: standInOwner };
            const { dash, cookie } = await dashboardOver([standInCtx]);
            const fromBroadcast = harnessState().broadcasts.length;
            const stop = await stepUntil(dash.request('POST', '/api/chains/eth/stop', { cookie }));
            await stepFor(2_000);
            const statusShown = await shown(dash, cookie);
            const body = stop.body as Record<string, unknown> | null;
            const broadcastsAfter = harnessState()
                .broadcasts.slice(fromBroadcast)
                .filter((b) => b.type === 'chain_status_change').length;

            // closes-finding: AUD-API-028
            fixedBug(ctx, 'AUD-API-028', {
                claim: 'pause-reject-500',
                correct: { status: 200, ok: true, stopped: true, warned: true, statusShown: [['eth', 'stopped']], statusBroadcast: true },
                actual: {
                    status: stop.status,
                    ok: body?.ok === true,
                    stopped: body?.status === 'stopped',
                    warned: typeof body?.warning === 'string',
                    statusShown,
                    statusBroadcast: broadcastsAfter > 0,
                },
            });
        },
    );
});
