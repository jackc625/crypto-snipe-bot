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
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { ancestorsOf, dashboardSource, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source';
import { jsxText } from './fixtures/AUD-DASH-016-dashboard-eval';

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
    return jsxText(body!, { trips, trippedChains: chains, isSingle: chains.length === 1, single: chains.length === 1 ? trips[chains[0]] : null }).replace(/\s+/g, ' ').trim();
}

/** How many Anti-Rug Monitor tiles the Overview renders for two enabled chains: 1 unless the element is in a .map. */
function tilesForTwoChains(): number {
    const page = dashboardSource('pages/Overview.tsx');
    const tiles = nodesUnder(page.file).filter(
        (n) => (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && n.tagName.getText() === 'AntiRugMonitorTile',
    );
    expect(tiles, 'the Overview\'s Anti-Rug Monitor tile element').toHaveLength(1);
    const inMap = ancestorsOf(tiles[0]).some((a) => ts.isCallExpression(a) && ts.isPropertyAccessExpression(a.expression) && a.expression.name.text === 'map');
    return inMap ? -1 : 1;
}

describe('AUD-DASH-024: the breaker banner\'s wording and the Overview\'s single anti-rug chain', () => {
    it('banner-wording-single-chain-tile: the body says "paused" against "HALTED", "this chain" for two chains, and the Overview has one anti-rug tile for two enabled chains', (ctx) => {
        const one = bannerBody(['eth']);
        const two = bannerBody(['eth', 'bsc']);
        const actual = {
            bodyUsesHeadlineWord: /\bhalted\b/i.test(one) && !/\bpaused\b/i.test(one),
            twoChainBodySaysTheseChains: two.includes('these chains') && !two.includes('this chain'),
            tilesForTwoEnabledChains: tilesForTwoChains(),
        };

        knownBug(ctx, 'AUD-DASH-024', {
            claim: 'banner-wording-single-chain-tile',
            correct: { bodyUsesHeadlineWord: true, twoChainBodySaysTheseChains: true, tilesForTwoEnabledChains: 2 },
            observed: { bodyUsesHeadlineWord: false, twoChainBodySaysTheseChains: false, tilesForTwoEnabledChains: 1 },
            actual,
            expectedPlain: 'the banner says "halted" throughout, "these chains" for several, and each enabled chain has its anti-rug tile',
            actualPlain: 'the body says "paused" and "this chain" for several chains, and only one chain\'s anti-rug tile is shown',
        });
    });
});
