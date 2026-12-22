// test/realpath/modules/exit/antiRugBounded.test.ts
// Phase 28 plan 28-16 (TEST-06, D-07, D-08; AUD-TESTU-002): the anti-rug exit's wall-clock bound
// (src/anti-rug/exitTrigger.ts, withTimeout around executeFullSell at exitGiveUpMs) on the real path. Rewritten from
// test/unit/exitEngine/antiRugBounded.test.ts, which replaced executeFullSell with a never-resolving fake and faked
// the exit manager, the circuit breaker and the dry-run evidence writer.
//
// The stalled exit here is the real anti-rug executeFullSell of a held position whose private attempt misses and
// whose public fallback sell is never mined (stuckFallback.ts). The old "a timed-out anti-rug exit still records
// toward the circuit breaker" case is merged into the first case. Covered elsewhere (D-09; 28-PRUNE-LIST.md): the
// old "a FAST anti-rug submit passes its value straight through" case, by
// test/realpath/characterization/dispatchAntiRugExit.test.ts (the dispatch that sells: 'sold', success true, the
// breaker's exit-fired-success).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { sellsSince } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { RUG } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { driveStuck, heldForStuckExit, lockHolder } from './stuckFallback.ts';
import { must } from '../../../helpers/must.ts';

describe('anti-rug exit: wall-clock bound on a sell that never settles', () => {
    it(
        'a stalled anti-rug exit is freed at its bound: false, the bounded-abort log and alert, a failure toward the breaker, and the position still held',
        { timeout: 240_000 },
        async () => {
            const { sc, pos } = await heldForStuckExit({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const { triggerAntiRugExit } = await import('../../../../src/anti-rug/exitTrigger.ts');
            const { getRecentTriggers } = await import('../../../../src/anti-rug/circuitBreaker.ts');
            const budgetMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug');
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const start = Date.now();
            const out: { result: boolean | 'threw' | undefined; settledAt: number | null } = { result: undefined, settledAt: null };
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: pos.tradeId }, RUG).then(
                (v) => {
                    out.result = v;
                    out.settledAt = Date.now();
                },
                () => {
                    out.result = 'threw';
                    out.settledAt = Date.now();
                },
            );
            await driveStuck(sc, { until: () => out.result !== undefined, what: 'the anti-rug dispatch settling', maxVirtualMs: budgetMs + 60_000 });

            // The stall was the fallback sell's wait: signed and sent publicly, never mined.
            const sells = sellsSince(sc, fromSubmit);
            expect(sells.filter((s) => s.route === 'public').length).toBeGreaterThan(0);
            expect(sells.filter((s) => s.status === 'mined')).toEqual([]);

            // Freed at its bound as a failed exit.
            expect(out.result).toBe(false);
            const at = must(out.settledAt, 'the dispatch settle time');
            expect(at - start).toBeGreaterThanOrEqual(budgetMs);
            expect(at - start).toBeLessThanOrEqual(budgetMs + 200);
            const aborts = opEntries('antirug.exit.bounded-abort', fromLog);
            expect(aborts).toEqual([expect.objectContaining({ token: sc.token, tradeId: pos.tradeId, budgetMs })]);
            expect(String(must(aborts[0], 'the bounded-abort log').err)).toContain('anti-rug executeFullSell');
            const alerts = recordedAlerts()
                .slice(fromAlert)
                .map((a) => a.message)
                .filter((m) => m.includes('Watchdog abort'));
            expect(alerts).toEqual([
                `*[ANTI-RUG EXIT] Watchdog abort:* exit for \`${sc.token}\` exceeded ${budgetMs}ms ` +
                    '(or failed). Bot stays alive; the position is still held + monitored and will retry. ' +
                    'Check RPC/relay health.',
            ]);

            // A consumed trigger slot: one failure toward the circuit breaker.
            expect(getRecentTriggers('eth').map((t) => t.outcome)).toEqual(['exit-fired-failure']);

            // The position is still held, and the stuck fallback sell still holds the wallet nonce lock.
            expect(buyRow(sc)?.status).toBe('pending');
            expect(
                sc.graph.db.prepare("SELECT action FROM trades WHERE token = ? AND chain = ? AND action != 'buy'").all(sc.token.toLowerCase(), sc.chain),
            ).toEqual([]);
            expect(await lockHolder(sc)).toBe('antirug.sell');
        },
    );
});
