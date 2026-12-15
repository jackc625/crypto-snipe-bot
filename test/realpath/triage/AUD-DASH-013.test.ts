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
// Since the 24-28 fix, stoppedNote is dashboard/src/lib/stopNote.ts stopNote(chainName, positions, positionsLoaded,
// chainWsHealth), all three read from the shared useWs() context (positionsLoaded is new in the hook: false until the
// first positions arrive). The claim checks that wiring in the page's source and runs the module on the same real
// inputs: a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { stopNote } from '../../../dashboard/src/lib/stopNote.ts';
import { createScenario, stepUntil, type Scenario } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { callsOf, dashboardSource, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';

/** True when ChainControls' stoppedNote is stopNote(chainName, positions, positionsLoaded, chainWsHealth), all from useWs(). */
function pageUsesModule(): boolean {
    const page = dashboardSource('pages/ChainControls.tsx');
    const fn = variableInit(page, 'stoppedNote');
    if (fn === null) return false;
    const call = callsOf(fn, 'stopNote')[0];
    const args = call?.arguments.map((a) => a.getText()) ?? [];
    const fromContext = callsOf(page.file, 'useWs').some((c) => {
        const decl = c.parent;
        if (!ts.isVariableDeclaration(decl) || !ts.isObjectBindingPattern(decl.name)) return false;
        const names = decl.name.elements.map((e) => e.name.getText());
        return ['positions', 'positionsLoaded', 'chainWsHealth'].every((n) => names.includes(n));
    });
    return JSON.stringify(args) === JSON.stringify(['chainName', 'positions', 'positionsLoaded', 'chainWsHealth']) && fromContext;
}

describe('AUD-DASH-013: the Stop note claims anti-rug protection it never checked', () => {
    it(
        'stop-note-claims-protection: before the positions load, with one position, and with no anti-rug state reported, the note claims protection',
        { timeout: 120_000 },
        async (ctx) => {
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

            const wired = pageUsesModule();
            const note = (list: Array<{ chain: string }>, loaded: boolean, healthMap: Record<string, { state: string } | undefined>): string | null =>
                wired ? stopNote('eth', list, loaded, healthMap) : null;
            const beforeLoad = note([], false, { eth: health });
            const protectedNote = note(positions, true, { eth: health });
            const healthNotReported = note(positions, true, {});

            // closes-finding: AUD-DASH-013
            fixedBug(ctx, 'AUD-DASH-013', {
                claim: 'stop-note-claims-protection',
                correct: {
                    beforeLoad: 'Stopped: no new buys.',
                    protected: 'Stopped: no new buys. Anti-rug still protects 1 held position.',
                    healthNotReported: 'Stopped: no new buys. 1 held position; anti-rug is not reported yet on this chain: check the Anti-Rug Monitor.',
                },
                actual: { beforeLoad, protected: protectedNote, healthNotReported },
            });
        },
    );
});
