// test/realpath/triage/AUD-DASH-024.test.ts
// Phase 24 plan 24-28 Task 7 (D-44): AUD-DASH-024 (24-REVIEW.md IN-48), the breaker banner's wording and the
// single-chain anti-rug surfaces of the Overview.
//
// The sites:
//   - dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx: the headline says "ANTI-RUG HALTED" while the body
//     says "Anti-rug monitoring is paused on this chain", and the body says "this chain" in the multi-chain variant
//     too. What a trip does (src/anti-rug/exitTrigger.ts gate 2): anti-rug exits are suppressed until the reset.
//   - dashboard/src/pages/Overview.tsx: one Anti-Rug Monitor tile and one dry-run panel, for `activeChain` (the first
//     chain seen in the positions or the anti-rug events, else 'eth'), so a second enabled chain's anti-rug state is
//     never on the Overview.
//
// Proof: the banner's body paragraph, taken from its source with the TypeScript parser and run
// (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check) for one and for two tripped
// chains; and the Overview's Anti-Rug Monitor tile elements, counted for two enabled chains (eth and bsc, as GET
// /api/chains lists them): one per chain only when the element is rendered once per chain.
//   Correct:  the body uses the headline's word ("halted"), names "these chains" for two, and two tiles.
//   Observed before the fix: "paused", "this chain" for two chains, one tile.
// Since the 24-28 fix the body is dashboard/src/lib/antiRugSurfaces.ts breakerBody(trippedChains.length) (the claim
// runs the banner's same paragraph, now calling it), and the Overview renders the tile inside a .map over
// antiRugChains = antiRugTileChains(chainStatuses, positions, antiRugEvents, chainWsHealth): the claim checks that
// wiring in the page's source and runs the module on the two enabled chains. A fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { ancestorsOf, callsOf, dashboardSource, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { antiRugTileChains, breakerBody } from '../../../dashboard/src/lib/antiRugSurfaces.ts';
import { must } from '../../helpers/must.ts';

const TRIP = (chain: string) => ({ chain, triggers: [], windowHours: 1, triggerCount: 3, trippedAt: Date.now() });

/** The banner's body paragraph text for these tripped chains. */
function bannerBody(chains: string[]): string {
    const banner = dashboardSource('components/anti-rug/CircuitBreakerBanner.tsx');
    const body = nodesUnder(banner.file).find(
        (n): n is ts.JsxElement =>
            ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'p' && n.openingElement.attributes.getText().includes('text-text-muted'),
    );
    expect(body, 'the banner body paragraph').toBeDefined();
    const trips = Object.fromEntries(chains.map((c) => [c, TRIP(c)]));
    return jsxText(must(body, 'body'), {
        trips,
        trippedChains: chains,
        isSingle: chains.length === 1,
        single: chains.length === 1 ? trips[must(chains[0], 'the one tripped chain')] : null,
        breakerBody,
    })
        .replace(/\s+/g, ' ')
        .trim();
}

/** How many Anti-Rug Monitor tiles the Overview renders for two enabled chains: one per entry of the list it maps over. */
function tilesForTwoChains(): number {
    const page = dashboardSource('pages/Overview.tsx');
    const tiles = nodesUnder(page.file).filter(
        (n) => (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === 'AntiRugMonitorTile',
    );
    expect(tiles, "the Overview's Anti-Rug Monitor tile element").toHaveLength(1);
    const map = ancestorsOf(must(tiles[0], 'tiles[0]')).find(
        (a): a is ts.CallExpression => ts.isCallExpression(a) && ts.isPropertyAccessExpression(a.expression) && a.expression.name.text === 'map',
    );
    if (!map) return 1;
    const listInit = variableInit(page, (map.expression as ts.PropertyAccessExpression).expression.getText());
    const call = listInit ? callsOf(listInit, 'antiRugTileChains')[0] : undefined;
    const args = call?.arguments.map((a) => a.getText()) ?? [];
    if (JSON.stringify(args) !== JSON.stringify(['chainStatuses', 'positions', 'antiRugEvents', 'chainWsHealth'])) return -1;
    return antiRugTileChains([{ name: 'eth' }, { name: 'bsc' }], [], {}, {}).length;
}

describe("AUD-DASH-024: the breaker banner's wording and the Overview's single anti-rug chain", () => {
    it('banner-wording-single-chain-tile: the body says "paused" against "HALTED", "this chain" for two chains, and the Overview has one anti-rug tile for two enabled chains', (ctx) => {
        const one = bannerBody(['eth']);
        const two = bannerBody(['eth', 'bsc']);
        const actual = {
            bodyUsesHeadlineWord: /\bhalted\b/i.test(one) && !/\bpaused\b/i.test(one),
            twoChainBodySaysTheseChains: two.includes('these chains') && !two.includes('this chain'),
            tilesForTwoEnabledChains: tilesForTwoChains(),
        };

        // closes-finding: AUD-DASH-024
        fixedBug(ctx, 'AUD-DASH-024', {
            claim: 'banner-wording-single-chain-tile',
            correct: { bodyUsesHeadlineWord: true, twoChainBodySaysTheseChains: true, tilesForTwoEnabledChains: 2 },
            actual,
        });
    });
});
