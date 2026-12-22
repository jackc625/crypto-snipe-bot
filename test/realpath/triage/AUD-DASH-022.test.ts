// test/realpath/triage/AUD-DASH-022.test.ts
// Phase 24 plan 24-28 Task 7: AUD-DASH-022 (24-REVIEW.md IN-43), the dry-run panel trusts the stored JSON shape; a
// non-array `signals` crashes the whole page.
//
// The sites. src/api/routes/antiRug.ts parseStored answers a stored JSON column that does not parse as
// { unparsed: <text> }. dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx renders the signals cell as
// `(e.signals ?? []).map(...)`, which throws on that object, and there is no ErrorBoundary anywhere in dashboard/src,
// so the throw unmounts the whole Overview (the positions table and its Force Sell with it). An outcome that parses
// but has no `position` renders ", change unknown" (24-REVIEW.md reads it "undefined, change unknown": the undefined
// position is in the JSX, which React prints as nothing).
//
// Proof on the real path: a real ETH scenario's database holds one dry-run detection whose signals_json does not
// parse and whose outcome_json has no position (written straight into antirug_dryrun_events, the stored-row
// corruption the finding names); the real dashboard API (openDashboard, the real login) answers GET
// /api/anti-rug/dry-run-events/eth with it. The panel's own signals-cell expression and its OutcomeCell (taken from
// its source with the TypeScript parser and run on that answer, fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer,
// the one allowed source check), and whether App.tsx renders an ErrorBoundary around the routes.
//   Correct:  the signals cell shows "--", the outcome cell "outcome unreadable", and a top-level ErrorBoundary.
//   Observed before the fix: the signals cell throws (TypeError), the outcome reads ", change unknown", no
//             ErrorBoundary.
// Since the 24-28 fix the cells read the row through dashboard/src/lib/dryRunRows.ts (signalLines, outcomeCellText),
// which never trusts the stored shape, and App.tsx wraps its routes in an ErrorBoundary (the Overview wraps each
// anti-rug panel in one too). The claim runs the panel's same cells (now calling the module) on the same real answer:
// a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil } from '../harness/world.ts';
import { outcomeCellText, signalLines } from '../../../dashboard/src/lib/dryRunRows.ts';
import { dashboardOverrides, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { dashboardSource, functionNamed, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { evalNode, jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { must } from '../../helpers/must.ts';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

/** What the signals cell shows for this row, or 'throws: <name>' when rendering it throws. */
function signalsCell(row: Record<string, unknown>): string {
    const panel = dashboardSource('components/anti-rug/FrontrunDistributionPanel.tsx');
    const cell = nodesUnder(panel.file).find(
        (n): n is ts.JsxExpression =>
            ts.isJsxExpression(n) &&
            n.expression !== undefined &&
            mayBeMissing(n.parent) !== undefined &&
            ts.isJsxElement(n.parent) &&
            n.getText().includes('signals') &&
            n.parent.openingElement.tagName.getText() === 'td',
    );
    expect(cell, "the panel's signals cell").toBeDefined();
    try {
        return jsxText(must(must(cell, 'cell').expression, 'cell.expression'), { e: row, signalLines }).trim();
    } catch (err) {
        return `throws: ${(err as Error).name}`;
    }
}

/** What the panel's OutcomeCell shows for this row. */
function outcomeCell(row: Record<string, unknown>): string {
    const panel = dashboardSource('components/anti-rug/FrontrunDistributionPanel.tsx');
    const LATE_SHOWN_MS = evalNode(must(variableInit(panel, 'LATE_SHOWN_MS'), "variableInit(panel, 'LATE_SHOWN_MS')"), {});
    const cell = evalNode(must(functionNamed(panel, 'OutcomeCell'), "functionNamed(panel, 'OutcomeCell')"), { outcomeCellText, LATE_SHOWN_MS }) as (p: {
        e: unknown;
    }) => unknown;
    return String(cell({ e: row }))
        .replace(/\s+/g, ' ')
        .trim();
}

/** Whether App.tsx renders an ErrorBoundary element. */
function appHasErrorBoundary(): boolean {
    const app = dashboardSource('App.tsx');
    return nodesUnder(app.file).some((n) => (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === 'ErrorBoundary');
}

describe('AUD-DASH-022: a stored dry-run row the panel does not expect takes the Overview down', () => {
    it('corrupt-row-crashes-overview: a stored row whose signals do not parse and whose outcome has no position', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
        sc.graph.db
            .prepare(
                `INSERT INTO antirug_dryrun_events (chain, token, pool, block, detected_at, signals_json, verdict, trade_id, price_at_detection, outcome_json, outcome_at)
                 VALUES ('eth', ?, NULL, 1, ?, ?, 'rug-confirmed', NULL, NULL, ?, ?)`,
            )
            .run(sc.token.toLowerCase(), Date.now() - 2 * 3600 * 1000, '{"name":"lp-removed-pct"', '{"measured_at":1,"late_ms":0}', Date.now());
        const { dash, cookie } = await openDashboard(sc);
        const reply = await stepUntil(dash.request('GET', '/api/anti-rug/dry-run-events/eth', { cookie }));
        expect(reply.status).toBe(200);
        const row = must((reply.body as { events: Array<Record<string, unknown>> }).events[0], 'the stored anti-rug event row');
        // Setup facts: the real route answers the stored row with a non-array signals and an outcome with no position.
        expect(row.signals).toEqual({ unparsed: '{"name":"lp-removed-pct"' });
        expect(row.outcome).toEqual({ measured_at: 1, late_ms: 0 });

        // closes-finding: AUD-DASH-022
        fixedBug(ctx, 'AUD-DASH-022', {
            claim: 'corrupt-row-crashes-overview',
            correct: { signalsCell: '--', outcomeCell: 'outcome unreadable', topLevelErrorBoundary: true },
            actual: { signalsCell: signalsCell(row), outcomeCell: outcomeCell(row), topLevelErrorBoundary: appHasErrorBoundary() },
        });
    });
});
