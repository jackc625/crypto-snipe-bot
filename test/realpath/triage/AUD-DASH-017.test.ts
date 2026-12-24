// test/realpath/triage/AUD-DASH-017.test.ts
// Phase 24 plan 24-28 Task 7: AUD-DASH-017 (24-REVIEW.md WR-50), the breaker banner's headline says "N triggers in
// last hour" for a configurable window and for a persisted trip.
//
// The site (dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx): the single-chain headline is
// `ANTI-RUG HALTED ON <CHAIN> — <triggerCount> triggers in last hour`, while the trip's window is the chain's
// ANTIRUG circuitBreakerWindowHours (src/anti-rug/circuitBreaker.ts sends it as windowHours in cb_tripped) and, since
// plan 24-19, a trip is persisted across restarts, so the next line can read "Tripped since <yesterday>".
//
// Proof: the banner's own headline expression (the `isSingle && single ?` arm of its h2), taken from its source with
// the TypeScript parser and run (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check)
// on a cb_tripped payload in the shape src/anti-rug/circuitBreaker.ts broadcasts: 3 triggers, a 6 h window, tripped
// a day ago.
//   Correct:  "ANTI-RUG HALTED ON ETH — 3 triggers within 6 h when it tripped".
//   Observed before the fix: "ANTI-RUG HALTED ON ETH — 3 triggers in last hour".
// Since the 24-28 fix the h2 shows dashboard/src/lib/antiRugSurfaces.ts breakerHeadline(trips); the claim runs the same
// h2 of the banner (now calling it) on the same trip: a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { dashboardSource, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { breakerHeadline } from '../../../dashboard/src/lib/antiRugSurfaces.ts';
import { must } from '../../helpers/must.ts';

/** A persisted trip as cb_tripped carries it (src/anti-rug/circuitBreaker.ts): 3 triggers within a 6 h window, a day ago. */
const TRIP = { chain: 'eth', triggers: [], windowHours: 6, triggerCount: 3, trippedAt: Date.now() - 24 * 3600 * 1000 };

/** The banner's h2 text for one tripped chain. */
function singleHeadline(): string {
    const banner = dashboardSource('components/anti-rug/CircuitBreakerBanner.tsx');
    const h2 = nodesUnder(banner.file).find((n): n is ts.JsxElement => ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'h2');
    expect(h2, 'the banner headline').toBeDefined();
    const trips = { eth: TRIP };
    return jsxText(must(h2, 'h2'), { trips, trippedChains: ['eth'], isSingle: true, single: TRIP, breakerHeadline }).trim();
}

describe('AUD-DASH-017: the breaker banner headline names a fixed one-hour window', () => {
    it('headline-says-last-hour: a persisted trip of 3 triggers within a 6 h window is headlined "in last hour"', (ctx) => {
        // closes-finding: AUD-DASH-017
        fixedBug(ctx, 'AUD-DASH-017', {
            claim: 'headline-says-last-hour',
            correct: { headline: 'ANTI-RUG HALTED ON ETH — 3 triggers within 6 h when it tripped' },
            actual: { headline: singleHeadline() },
        });
    });
});
