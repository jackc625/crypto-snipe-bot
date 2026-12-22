// test/realpath/triage/AUD-DASH-025.test.ts
// Phase 24 plan 24-28 Task 8: AUD-DASH-025 (24-REVIEW.md IN-49), the position table's keying and its failed-held
// badge.
//
// The sites (dashboard/src/components/PositionTable.tsx, dashboard/src/types/api.ts):
//   - rowKey is `${token}-${chain}`, so two positions in one token on one chain share a React key (a key warning,
//     and one expand state for both rows);
//   - the failed-held badge reads "Exit failed — still held (0 attempts)" when the count is 0 (an uncounted outcome
//     such as lock-wait-ended or no-sell-quote sets exit_failed_held with no count);
//   - the dashboard's Position.tradeId is typed `number`, while the server's LivePosition.tradeId
//     (src/api/helpers/positions.ts) is `number | null`.
//
// Proof: the table's own rowKey and the badge's span, taken from its source with the TypeScript parser and run
// (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check) on two positions of one token
// (trade ids 1 and 2) and on a failed-held position with a count of 0; and the dashboard's declared tradeId type (the
// server's, which allows null, is checked at the type level).
//   Correct:  distinct keys, "Exit failed — still held" with no count, and the dashboard type `number | null` as the
//             server's.
//   Observed before the fix: one key for both, "(0 attempts)", `number`.
// Since the 24-28 fix rowKey is dashboard/src/lib/positionRows.ts positionRowKey(pos, index) (the trade id), the badge
// shows failedHeldBadge(pos.exitFailureCount), and Position.tradeId is `number | null`; the claim runs the table's same
// rowKey and badge (now calling them) on the same inputs: a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { dashboardSource, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { evalNode, jsxText } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { failedHeldBadge, positionRowKey } from '../../../dashboard/src/lib/positionRows.ts';
import type { LivePosition } from '../../../src/api/helpers/positions.ts';
import { must } from '../../helpers/must.ts';

const TOKEN = '0x1111111111111111111111111111111111111111';

/** The declared type of `tradeId` in interface `name` of this parsed file. */
function tradeIdType(file: ts.SourceFile, name: string): string {
    for (const n of nodesUnder(file)) {
        if (!ts.isInterfaceDeclaration(n) || n.name.text !== name) continue;
        for (const m of n.members) if (ts.isPropertySignature(m) && m.name.getText() === 'tradeId' && m.type) return m.type.getText();
    }
    return '<none>';
}

/**
 * The server's LivePosition.tradeId allows null: a type-level fact (checked by tsc in strict mode on this file), read
 * without opening src/ as text (the AC-37 source-text gate, test/unit/sourceTextGate.test.ts).
 */
const SERVER_TRADE_ID_ALLOWS_NULL: null extends LivePosition['tradeId'] ? true : false = true;

/** The keys the table gives two positions in one token (trade ids 1 and 2). */
function keysOfTwoInOneToken(scope: Record<string, unknown> = {}): unknown[] {
    const table = dashboardSource('components/PositionTable.tsx');
    const rowKey = evalNode(must(variableInit(table, 'rowKey'), "variableInit(table, 'rowKey')"), scope) as (p: unknown, i: number) => unknown;
    return [1, 2].map((tradeId, i) => rowKey({ tradeId, token: TOKEN, chain: 'eth' }, i));
}

/** The failed-held badge's text for a count of 0 (the span titled "The last sell failed ..."). */
function badgeAtZero(scope: Record<string, unknown> = {}): string {
    const table = dashboardSource('components/PositionTable.tsx');
    const span = nodesUnder(table.file).find(
        (n): n is ts.JsxElement =>
            ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'span' && n.openingElement.attributes.getText().includes('The last sell failed'),
    );
    expect(span, 'the failed-held badge').toBeDefined();
    return jsxText(must(span, 'span'), { pos: { exitStatus: 'exit_failed_held', exitFailureCount: 0 }, ...scope }).trim();
}

describe('AUD-DASH-025: the position table keys rows by token and counts zero attempts', () => {
    it('row-key-badge-trade-id: two positions in one token share a key, a zero count reads "(0 attempts)", and tradeId is typed number', (ctx) => {
        const [a, b] = keysOfTwoInOneToken({ positionRowKey });
        expect(SERVER_TRADE_ID_ALLOWS_NULL).toBe(true);

        // closes-finding: AUD-DASH-025
        fixedBug(ctx, 'AUD-DASH-025', {
            claim: 'row-key-badge-trade-id',
            correct: { keysDistinct: true, badgeAtZero: 'Exit failed — still held', dashboardTradeIdType: 'number | null' },
            actual: {
                keysDistinct: a !== b,
                badgeAtZero: badgeAtZero({ failedHeldBadge }),
                dashboardTradeIdType: tradeIdType(dashboardSource('types/api.ts').file, 'Position'),
            },
        });
    });
});
