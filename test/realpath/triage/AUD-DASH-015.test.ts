// test/realpath/triage/AUD-DASH-015.test.ts
// Phase 24 plan 24-28 Task 8 (D-21): AUD-DASH-015 (24-REVIEW.md WR-48), when a position's value is unavailable the
// P&L column shows the realized P&L, which for an unsold position is its whole cost as a loss.
//
// The site (dashboard/src/components/PositionTable.tsx): the P&L cell renders formatPnL(pos.unrealizedPnl ?? pos.pnl)
// and the table sorts on the same fallback. Since plan 24-09 Task 11 a failed quote makes unrealizedPnl null (no
// made-up number, D-21), and for a position with no sells pnl is -(cost + buy gas) (src/utils/db.ts, "negative when
// no sells"), so a quote failure shows a red loss of the whole cost, which can push the operator into a Force Sell;
// and the position sorts as if that loss were real.
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition),
// the real dashboard API (openDashboard), and GET /api/positions while every router getAmountsOut call fails (the
// route's own quote fails, as AUD-API-016 quote-fail-shows-hwm): the real position with unrealizedPnl null. The
// table's own P&L cell expression and its sort comparator, taken from its source with the TypeScript parser and run
// on that position (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check); the sort
// beside a second position of known unrealized P&L one unit of currency below the first's realized P&L.
//   Correct:  "P&L unavailable", and the position with no P&L sorts after the one with a P&L.
//   Observed before the fix: formatPnL of the realized P&L (the whole cost as a loss), and it sorts first.
// Since the 24-28 fix the cell shows dashboard/src/lib/positionRows.ts pnlCellText(pos) and the table sorts with
// comparePositionsByPnl; the claim runs the table's same cell and sort (now calling them) on the same real position:
// a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, type Scenario } from '../harness/world.ts';
import { formatPnL } from '../../../dashboard/src/utils/formatters.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { dashboardSource, nodesUnder } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { evalNode, jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { comparePositionsByPnl, pnlCellText } from '../../../dashboard/src/lib/positionRows.ts';
import { must } from '../../helpers/must.ts';
import { mayBeMissing } from '../../../src/infra/guardReads.ts';

const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';

/** GET /api/positions on the real dashboard while every router quote fails. */
async function positionsWithQuoteFailing(sc: Scenario<'v2'>): Promise<Array<Record<string, unknown>>> {
    const { dash, cookie } = await openDashboard(sc);
    let failing = false;
    const fault = sc.node.failNext('eth_call', { selector: GET_AMOUNTS_OUT, to: sc.dex.routerAddress, times: 1_000, after: () => failing });
    failing = true;
    const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
    failing = false;
    expect(fault.fired).toBeGreaterThanOrEqual(1);
    expect(r.status).toBe(200);
    return (r.body as { positions: Array<Record<string, unknown>> }).positions;
}

/** The table's P&L cell for this position (the td whose expression formats the P&L). */
function pnlCell(pos: Record<string, unknown>, scope: Record<string, unknown> = {}): string {
    const table = dashboardSource('components/PositionTable.tsx');
    const cell = nodesUnder(table.file).find(
        (n): n is ts.JsxExpression =>
            ts.isJsxExpression(n) &&
            mayBeMissing(n.parent) !== undefined &&
            ts.isJsxElement(n.parent) &&
            n.parent.openingElement.tagName.getText() === 'td' &&
            /formatPnL|pnlCell/.test(n.getText()),
    );
    expect(cell, "the table's P&L cell").toBeDefined();
    return jsxText(must(must(cell, 'cell').expression, 'cell.expression'), { pos, formatPnL, ...scope }).trim();
}

/** The table's sort comparator, run on these positions; the trade ids in the order it gives. */
function sortedIds(list: Array<Record<string, unknown>>, scope: Record<string, unknown> = {}): unknown[] {
    const table = dashboardSource('components/PositionTable.tsx');
    const sort = nodesUnder(table.file).find(
        (n): n is ts.CallExpression =>
            ts.isCallExpression(n) &&
            ts.isPropertyAccessExpression(n.expression) &&
            n.expression.name.text === 'sort' &&
            n.expression.expression.getText() === '[...positions]',
    );
    expect(sort, "the table's sort").toBeDefined();
    const compare = evalNode(must(must(sort, 'sort').arguments[0], 'sort.arguments[0]'), scope) as (a: unknown, b: unknown) => number;
    return [...list].sort(compare).map((p) => (p as { tradeId: unknown }).tradeId);
}

describe('AUD-DASH-015: a position with no live value shows its whole cost as a loss', () => {
    it(
        'null-pnl-shows-cost-loss: with the quote failing, the P&L cell shows the realized P&L and the position sorts first',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
            await heldPosition(sc);
            const p = must((await positionsWithQuoteFailing(sc))[0], 'the held position');
            // Setup facts: no live value, no unrealized P&L, and the realized P&L is the whole cost as a loss.
            expect(p).toMatchObject({ currentPrice: null, valueReason: 'quote-failed', unrealizedPnl: null });
            expect(typeof p.pnl === 'number' && p.pnl < 0).toBe(true);
            const other = { ...p, tradeId: Number(p.tradeId) + 1, unrealizedPnl: (p.pnl as number) - 1 };

            // closes-finding: AUD-DASH-015
            fixedBug(ctx, 'AUD-DASH-015', {
                claim: 'null-pnl-shows-cost-loss',
                correct: { pnlCell: 'P&L unavailable', order: [other.tradeId, p.tradeId] },
                actual: { pnlCell: pnlCell(p, { pnlCellText }), order: sortedIds([p, other], { comparePositionsByPnl }) },
            });
        },
    );
});
