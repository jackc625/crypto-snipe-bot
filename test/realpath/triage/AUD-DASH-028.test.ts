// test/realpath/triage/AUD-DASH-028.test.ts
// Phase 24 plan 24-28 (slice 6): AUD-DASH-028, the position table's halted anti-rug badge tooltip.
//
// The site: dashboard/src/components/PositionTable.tsx, antiRugTooltips.halted, the hover text of a position's anti-rug
// badge while its chain's circuit breaker is tripped: "Circuit breaker tripped on <CHAIN>. Anti-rug monitoring is
// paused until manual reset." What a trip does (src/anti-rug/exitTrigger.ts gate 2): it suppresses only the anti-rug
// exit (outcome 'breaker-tripped'); detection keeps running. The breaker banner beside the table says so since
// AUD-DASH-024 (dashboard/src/lib/antiRugSurfaces.ts breakerBody: "Anti-rug exits are halted on this chain ...").
//
// Proof: the tooltip table's own initializer, taken from the component source with the TypeScript parser and run
// (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check), then its 'halted' entry called
// for bsc, the way antiRugTooltipFor calls it.
//   Correct:  the text says the anti-rug exits are halted (the banner's word) and does not say monitoring is paused.
//   Observed: "Anti-rug monitoring is paused until manual reset."
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { knownBug } from '../harness/knownBug';
import { dashboardSource, variableInit } from './fixtures/AUD-DASH-012-dashboard-source';
import { evalNode } from './fixtures/AUD-DASH-016-dashboard-eval';

/** The position table's halted badge tooltip for this chain, run from the component's own tooltip table. */
function haltedTooltip(chain: string): string {
    const table = dashboardSource('components/PositionTable.tsx');
    const init = variableInit(table, 'antiRugTooltips');
    expect(init && ts.isObjectLiteralExpression(init), 'the antiRugTooltips object literal').toBe(true);
    const tooltips = evalNode(init!, {}) as Record<string, (c: string) => string>;
    expect(typeof tooltips.halted, "the tooltip table's 'halted' entry").toBe('function');
    return tooltips.halted(chain);
}

describe("AUD-DASH-028: the position table's halted anti-rug badge tooltip", () => {
    it('halted-tooltip-wording: the tooltip says anti-rug monitoring is paused, while a trip halts only the anti-rug exits', (ctx) => {
        const text = haltedTooltip('bsc');
        const actual = {
            namesTheChain: text.includes('BSC'),
            saysExitsHalted: /\bexits are halted\b/i.test(text),
            saysMonitoringPaused: /\bmonitoring is paused\b/i.test(text),
        };

        knownBug(ctx, 'AUD-DASH-028', {
            claim: 'halted-tooltip-wording',
            correct: { namesTheChain: true, saysExitsHalted: true, saysMonitoringPaused: false },
            observed: { namesTheChain: true, saysExitsHalted: false, saysMonitoringPaused: true },
            actual,
            expectedPlain: "The halted badge's tooltip says the chain's anti-rug exits are halted until the breaker is reset, in the banner's words.",
            actualPlain: "The halted badge's tooltip says anti-rug monitoring is paused, though detection keeps running and only the exits are halted.",
        });
    });
});
