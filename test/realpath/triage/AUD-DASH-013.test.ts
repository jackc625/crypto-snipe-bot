// test/realpath/triage/AUD-DASH-013.test.ts
// Phase 24 plan 24-28 Task 6 (OD-65, D-44, D-46): AUD-DASH-013 (24-REVIEW.md WR-42), the Stop note states "Anti-rug
// still protects N held positions" without checking protection, before the positions load, and with the wrong plural.
//
// The site (dashboard/src/pages/ChainControls.tsx stoppedNote): N is the count of the chain's open positions from a
// page-local useWebSocket(), whose positions start as [] until the REST hydration answers, so the note reads
// "protects 0 held positions" while they load, "1 held positions" with one, and claims protection whatever the chain's
// anti-rug state is: unprotected, disconnected, reconnecting, or not reported to this page at all (chainWsHealth is
// filled only by pushes). D-44 exists to stop exactly that claim.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition),
// the real dashboard and login. Inputs: the chain's open positions from the real GET /api/positions, and the chain's
// anti-rug state from the last real chain_ws_health_change the bot broadcast (the harness broadcaster). The note is
// the page's own function: its source is taken from ChainControls.tsx with the TypeScript parser, transpiled and run
// on those inputs (the dashboard has no renderer, test/unit/dashboard/pauseBanner.test.ts:5-13; the one allowed source
// check). Three moments:
//   beforeLoad         the positions not loaded yet (the hook's [] before its REST answer)
//   protected          the one position loaded, anti-rug 'connected' as the bot broadcast it
//   healthNotReported  the one position loaded, no anti-rug state reported to the page
//   Correct: "Stopped: no new buys." / "... Anti-rug still protects 1 held position." / "... 1 held position; anti-rug
//            is not reported yet on this chain: check the Anti-Rug Monitor."
//   Observed before the fix: "protects 0 held positions" / "protects 1 held positions" / "protects 1 held positions".
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntil, type Scenario } from '../harness/world';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell';
import { dashboardSource, variableInit } from './fixtures/AUD-DASH-012-dashboard-source';

type Note = (chainName: string) => string;

/** ChainControls' own stoppedNote, transpiled and bound to the page state it closes over. */
function pageNote(state: { positions: unknown[]; positionsLoaded: boolean; chainWsHealth: Record<string, unknown> }): Note {
    const page = dashboardSource('pages/ChainControls.tsx');
    const fn = variableInit(page, 'stoppedNote');
    expect(fn, 'ChainControls stoppedNote').not.toBeNull();
    const js = ts.transpileModule(`(${fn!.getText()})`, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
    // The page's own function, with the names it reads from the page in scope.
    return new Function('positions', 'positionsLoaded', 'chainWsHealth', `return ${js.trim().replace(/;$/, '')};`)(state.positions, state.positionsLoaded, state.chainWsHealth) as Note;
}

describe('AUD-DASH-013: the Stop note claims anti-rug protection it never checked', () => {
    it('stop-note-claims-protection: before the positions load, with one position, and with no anti-rug state reported, the note claims protection', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } })) as Scenario<'v2'>;
        await heldPosition(sc);
        const { dash, cookie } = await openDashboard(sc);
        const reply = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
        expect(reply.status).toBe(200);
        const positions = (reply.body as { positions: Array<{ chain: string }> }).positions;
        expect(positions.filter((p) => p.chain === 'eth')).toHaveLength(1);
        const health = harnessState()
            .broadcasts.filter((b) => b.type === 'chain_ws_health_change' && (b.data as { chain?: string }).chain === 'eth')
            .map((b) => b.data as { chain: string; state: string })
            .at(-1);
        expect(health?.state, "the bot's last anti-rug state for eth").toBe('connected');

        const beforeLoad = pageNote({ positions: [], positionsLoaded: false, chainWsHealth: { eth: health } })('eth');
        const protectedNote = pageNote({ positions, positionsLoaded: true, chainWsHealth: { eth: health } })('eth');
        const healthNotReported = pageNote({ positions, positionsLoaded: true, chainWsHealth: {} })('eth');

        knownBug(ctx, 'AUD-DASH-013', {
            claim: 'stop-note-claims-protection',
            correct: {
                beforeLoad: 'Stopped: no new buys.',
                protected: 'Stopped: no new buys. Anti-rug still protects 1 held position.',
                healthNotReported: 'Stopped: no new buys. 1 held position; anti-rug is not reported yet on this chain: check the Anti-Rug Monitor.',
            },
            observed: {
                beforeLoad: 'Stopped: no new buys. Anti-rug still protects 0 held positions.',
                protected: 'Stopped: no new buys. Anti-rug still protects 1 held positions.',
                healthNotReported: 'Stopped: no new buys. Anti-rug still protects 1 held positions.',
            },
            actual: { beforeLoad, protected: protectedNote, healthNotReported },
            expectedPlain: 'The Stop note shows no count before the positions load, uses the right plural, and claims protection only while anti-rug is connected',
            actualPlain: 'The note reads "protects 0 held positions" while loading, "1 held positions", and claims protection with no anti-rug state known',
        });
    });
});
