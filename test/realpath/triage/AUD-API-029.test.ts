// test/realpath/triage/AUD-API-029.test.ts
// Phase 24 plan 24-28 Task 3 (D-05, OD-44, D-21, D-37): AUD-API-029 (24-REVIEW.md IN-40), the live-value helper
// resolves the DEX by first match for legacy rows, and `valueWei` is derived from a float.
//
// The site (src/api/helpers/positions.ts buildPositionsWithLivePrices): a position row with no dex_name (a legacy
// row) is quoted on the first configured DEX of its pool type, while every sell resolves the position's DEX with
// storedPositionDex (src/utils/positionDex.ts, D-37) and refuses such a row; so the value shown can come from a DEX
// the position cannot be sold on. And queryPrice (src/exitEngine.ts) returns Number(amountOut), so the published
// valueWei, BigInt(Math.round(quotedWei)), labels a float as exact integer wei (D-21).
//
// Proof on the real path: a real ETH V2 snipe bought and armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition)
// and the real dashboard API (openDashboard, the real login); GET /api/positions is the route the position table
// reads. The router answers getAmountsOut with the constant-product quote on the scenario's reserves
// (harness/world.ts v2AmountOut), so the exact value of the held amount is known here.
//   - legacy-row-quoted-first-dex: the position's dex_name is cleared (a legacy row). Correct: no value, reason
//     'quote-failed' (the sell path cannot resolve its DEX either). Observed: the first V2 DEX's quote as its value.
//   - value-wei-from-float: the held amount's exact quote is not a float-representable number of wei. Correct: valueWei
//     is the exact quote. Observed: the quote rounded through a float.
// Since the 24-28 fix, the helper resolves the DEX with storedPositionDex (a row naming none is not quoted: no value,
// 'quote-failed') and queryPrice returns the exact bigint the router answered (valueWei is its text): both claims below
// are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, v2AmountOut, type Scenario } from '../harness/world.ts';
import { dashboardOverrides, heldPosition, openDashboard } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { must } from '../../helpers/must.ts';

type Row = { tradeId: number | null; valueWei: string | null; valueReason: string | null; currentPrice: number | null; dexName: string | null };

/** GET /api/positions on the real dashboard, logged in. */
async function positions(sc: Scenario): Promise<Row[]> {
    const { dash, cookie } = await openDashboard(sc);
    const r = await stepUntil(dash.request('GET', '/api/positions', { cookie }));
    expect(r.status).toBe(200);
    return (r.body as { positions: Row[] }).positions;
}

describe('AUD-API-029: the live-value helper guesses the DEX of a legacy row and publishes a float as wei', () => {
    it('legacy-row-quoted-first-dex: a position row with no dex_name is quoted on the first DEX of its pool type', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
        const pos = await heldPosition(sc);
        sc.graph.db.prepare('UPDATE trades SET dex_name = NULL WHERE id = ?').run(pos.tradeId);
        // Setup facts: the row is a legacy row now, and the sell path's own resolver finds no DEX for it.
        const { storedPositionDex } = await import('../../../src/chain/positionDex.ts');
        const row = sc.graph.db.prepare('SELECT dex_name, pool_type FROM trades WHERE id = ?').get(pos.tradeId) as {
            dex_name: string | null;
            pool_type: string;
        };
        expect(row.dex_name).toBeNull();
        expect(storedPositionDex(sc.ctx, row)).toBeNull();
        const p = must((await positions(sc))[0], 'the first position');
        expect(p.tradeId).toBe(pos.tradeId);

        // closes-finding: AUD-API-029
        fixedBug(ctx, 'AUD-API-029', {
            claim: 'legacy-row-quoted-first-dex',
            correct: { valueShown: false, valueReason: 'quote-failed' },
            actual: { valueShown: p.valueWei !== null, valueReason: p.valueReason },
        });
    });

    it('value-wei-from-float: valueWei is the quote rounded through a float, not the exact integer wei', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...(await dashboardOverrides()) } });
        const pos = await heldPosition(sc);
        const exact = v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth);
        // Setup fact: the exact quote is not a float-representable number of wei (above 2^53 and not on its grid).
        expect(BigInt(Number(exact))).not.toBe(exact);
        const p = must((await positions(sc))[0], 'the first position');
        expect(p.valueReason).toBeNull();

        // closes-finding: AUD-API-029
        fixedBug(ctx, 'AUD-API-029', {
            claim: 'value-wei-from-float',
            correct: { valueWei: exact.toString() },
            actual: { valueWei: p.valueWei },
        });
    });
});
