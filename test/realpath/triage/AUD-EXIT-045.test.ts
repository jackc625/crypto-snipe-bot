// test/realpath/triage/AUD-EXIT-045.test.ts
// Phase 24 plan 24-27 Task 1 (AUD-EXIT-045, 24-REVIEW.md IN-13; ruling D-48): the two legs of an Emergency
// Sell All sell use different slippage. The private floor (src/exitEngine.ts emergencySellFloor) uses
// MEV_SELL_ANTIRUG_SLIPPAGE_PCT as set; the public fallback (fallbackSlippagePct('operator-emergency')) uses
// max(that, 10, the routine slippage). D-48 names MEV_SELL_ANTIRUG_SLIPPAGE_PCT for both. And boot accepts
// a value below 0.005, which rounds to 0 bps, so every Emergency floor is then refused.
//
// Claims, on the real path:
//   - emergency-fallback-slippage-differs (the reviewer's case): MEV_SELL_ANTIRUG_SLIPPAGE_PCT=3, a held ETH
//     V2 position, Emergency Sell All pressed on the real dashboard, every bundle missed so the job reaches
//     its public fallback. Correct: the private floor and the public fallback both use 3 %. Observed: the
//     private floor uses 3 %, the fallback 10 %.
//   - emergency-slippage-under-min-accepted (the review's second case): MEV_SELL_ANTIRUG_SLIPPAGE_PCT=0.004
//     through the settings check boot and preflight run (collectEnvProblems) and the strict reader.
//     Correct: the key is reported and the read refuses it. Observed: both accept it.
//
// Converted to fixedBug with the fix: one slippage function for both Emergency legs
// (src/exitEngine.ts emergencySlippagePct, the setting as set, D-48), and the spec's minimum is 0.01
// (src/utils/envNumber.ts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil } from '../harness/world.ts';
import { collectEnvProblems, readEnvNumber } from '../../../src/config/envNumber.ts';
import { floorFromQuote } from '../../../src/submission/minOut.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { openEmergencyDash } from './fixtures/AUD-API-004-emergency.ts';
import { must } from '../../helpers/must.ts';

/** What a read gave: its value, or `refused <key>` when it threw an error carrying a key. */
function readOrRefusal<T>(read: () => T): T | string {
    try {
        return read();
    } catch (err) {
        const key = (err as { key?: unknown }).key;
        return typeof key === 'string' ? `refused ${key}` : `threw ${err instanceof Error ? err.message : String(err)}`;
    }
}

describe('AUD-EXIT-045: the Emergency fallback slippage can differ from the private Emergency floor', () => {
    it(
        'emergency-fallback-slippage-differs: with MEV_SELL_ANTIRUG_SLIPPAGE_PCT=3 the private Emergency floor and its public fallback both use 3 %',
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...LOOPBACK_DASHBOARD_ENV, MEV_SELL_ANTIRUG_SLIPPAGE_PCT: '3' },
            });
            const pos = await heldPosition(sc);
            const quote = await stepUntil(
                sc.graph.exitEngine.sellQuoteForFloor(
                    sc.ctx,
                    { dex: sc.dex, tokenAddress: sc.token, feeTier: null, ref: { kind: 'trade', tradeId: pos.tradeId } },
                    pos.bought,
                ),
            );
            if (quote === null) throw new Error('no sell quote for the held position');
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            d.press();
            // Every bundle misses, so the job's sell reaches its public fallback, which the chain mines.
            await driveChain(sc, {
                mode: 'miss',
                until: () => opEntries('operator.emergency.finished', fromLog).length > 0,
                what: 'the emergency job finishing',
            });
            const router = sellRouterOf(sc);
            const sells = sellsSince(sc, from);
            const privateSell = sells.find((s) => s.route === 'bundle');
            const publicSell = sells.find((s) => s.route === 'public');
            const submit = opEntries('exit.fallback.public.submit', fromLog)[0];
            const fallbackMinOut = publicSell
                ? must(decodeSellRaw(publicSell.raw, router, sc.token), 'decodeSellRaw(publicSell.raw, router, sc.token)').minOut
                : null;
            const expectedOut = submit ? BigInt(String(submit.expectedOut)) : null;

            // closes-finding: AUD-EXIT-045
            fixedBug(ctx, 'AUD-EXIT-045', {
                claim: 'emergency-fallback-slippage-differs',
                correct: { privateFloorAt3Pct: true, fallbackSlippagePct: 3, fallbackMinOutAt3Pct: true },
                actual: {
                    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    privateFloorAt3Pct: privateSell !== undefined && decodeSellRaw(privateSell.raw, router, sc.token)!.minOut === floorFromQuote(quote, 300),
                    fallbackSlippagePct: submit?.slippagePct ?? null,
                    fallbackMinOutAt3Pct: fallbackMinOut !== null && expectedOut !== null && fallbackMinOut === (expectedOut * 9_700n) / 10_000n,
                },
            });
        },
    );

    it('emergency-slippage-under-min-accepted: MEV_SELL_ANTIRUG_SLIPPAGE_PCT=0.004 is reported by the settings check and refused by the reader', (ctx) => {
        const env = { ...process.env, MEV_SELL_ANTIRUG_SLIPPAGE_PCT: '0.004' };
        const reported = collectEnvProblems(env).errors.some((e) => e.key === 'MEV_SELL_ANTIRUG_SLIPPAGE_PCT');
        const read = readOrRefusal(() => readEnvNumber('MEV_SELL_ANTIRUG_SLIPPAGE_PCT', env));

        // closes-finding: AUD-EXIT-045
        fixedBug(ctx, 'AUD-EXIT-045', {
            claim: 'emergency-slippage-under-min-accepted',
            correct: { reported: true, read: 'refused MEV_SELL_ANTIRUG_SLIPPAGE_PCT' },
            actual: { reported, read },
        });
    });
});
