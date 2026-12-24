// test/realpath/triage/AUD-DASH-016.test.ts
// Phase 24 plan 24-28 Task 7 (D-44): AUD-DASH-016 (24-REVIEW.md WR-49), the Anti-Rug Monitor's empty state always
// says "Anti-rug monitoring is active".
//
// The site (dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx): with no event to list, the tile shows "No
// anti-rug events yet" and "Anti-rug monitoring is active on {CHAIN}." whatever the chain's anti-rug state: next to
// a red disconnected or unprotected indicator, while reconnecting, and before any state reached the page (no
// indicator at all). D-44 exists to stop the dashboard claiming protection it does not have.
//
// Proof: the tile's own empty-state branch (the `lastTen.length === 0 ?` arm), taken from its source with the
// TypeScript parser and run on each anti-rug state the bot's chain_ws_health_change can carry (the union in
// dashboard/src/types/api.ts, read from the source so a new state is not missed) and on no state at all
// (fixtures/AUD-DASH-016-dashboard-eval.ts; the dashboard has no renderer, the one allowed source check). What is
// measured: the first sentence after the "No anti-rug events yet" heading, for each state.
//   Correct: active only for 'connected'; armed with no positions; reconnecting for 'reconnecting' and 'starting';
//            NOT protecting for 'disconnected' and 'unprotected'; not received yet with no state.
//   Observed before the fix: "Anti-rug monitoring is active on ETH." for every state.
// Since the 24-28 fix the branch says dashboard/src/lib/antiRugSurfaces.ts monitorStatusSentence(chain, wsHealth); the
// claim runs the same branch of the tile (now calling it) on the same states: a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { dashboardSource, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { antiRugView, monitorStatusSentence } from '../../../dashboard/src/lib/antiRugSurfaces.ts';
import { must } from '../../helpers/must.ts';

const HEADING = 'No anti-rug events yet';

/** The anti-rug states the dashboard's ChainWsHealthChange type allows, read from dashboard/src/types/api.ts. */
function healthStates(): string[] {
    const api = dashboardSource('types/api.ts');
    for (const n of nodesUnder(api.file)) {
        if (!ts.isInterfaceDeclaration(n) || n.name.text !== 'ChainWsHealthChange') continue;
        for (const m of n.members) {
            if (ts.isPropertySignature(m) && m.name.getText() === 'state' && m.type && ts.isUnionTypeNode(m.type)) {
                return m.type.types.map((t) => (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? t.literal.text : t.getText()));
            }
        }
    }
    return [];
}

/** The tile's empty-state branch, run for one state (undefined: no state reached the page); its first sentence. */
function emptyStateSentence(state: string | undefined): string {
    const tile = dashboardSource('components/anti-rug/AntiRugMonitorTile.tsx');
    const branch = nodesUnder(tile.file).find(
        (n): n is ts.ConditionalExpression => ts.isConditionalExpression(n) && n.condition.getText() === 'lastTen.length === 0',
    );
    expect(branch, "the tile's empty-state branch").toBeDefined();
    const wsHealth = state === undefined ? undefined : { chain: 'eth', state, lastPongTs: Date.now() };
    const text = jsxText(must(branch, 'branch').whenTrue, {
        chain: 'eth',
        wsHealth,
        view: wsHealth ? antiRugView(wsHealth.state as never) : null,
        monitorStatusSentence,
    })
        .replace(/\s+/g, ' ')
        .trim();
    expect(text.startsWith(HEADING), `the empty state starts with "${HEADING}": ${text}`).toBe(true);
    const rest = text.slice(HEADING.length).trim();
    return rest.slice(0, rest.indexOf('.') + 1);
}

describe("AUD-DASH-016: the Anti-Rug Monitor's empty state claims protection whatever the state", () => {
    it('empty-state-claims-active: with no events, the tile says monitoring is active for every anti-rug state and for none', (ctx) => {
        expect(healthStates().sort()).toEqual(['armed-no-positions', 'connected', 'disconnected', 'reconnecting', 'starting', 'unprotected']);
        const actual = {
            notReceived: emptyStateSentence(undefined),
            connected: emptyStateSentence('connected'),
            armedNoPositions: emptyStateSentence('armed-no-positions'),
            reconnecting: emptyStateSentence('reconnecting'),
            starting: emptyStateSentence('starting'),
            disconnected: emptyStateSentence('disconnected'),
            unprotected: emptyStateSentence('unprotected'),
        };

        // closes-finding: AUD-DASH-016
        fixedBug(ctx, 'AUD-DASH-016', {
            claim: 'empty-state-claims-active',
            correct: {
                notReceived: 'Anti-rug status on ETH has not been received yet.',
                connected: 'Anti-rug monitoring is active on ETH.',
                armedNoPositions: 'Anti-rug is armed on ETH, with no open position to watch.',
                reconnecting: 'Anti-rug is reconnecting on ETH.',
                starting: 'Anti-rug is reconnecting on ETH.',
                disconnected: 'Anti-rug is NOT protecting positions on ETH.',
                unprotected: 'Anti-rug is NOT protecting positions on ETH.',
            },
            actual,
        });
    });
});
