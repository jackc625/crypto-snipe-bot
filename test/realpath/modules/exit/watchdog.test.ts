// test/realpath/modules/exit/watchdog.test.ts
// Phase 28 plan 28-16 (TEST-06, D-07, D-08; AUD-TESTU-002): the exit worker's watchdog (src/app/exitWatchdog.ts,
// installed by the bot's installExitWatchdog) around the real executeFullSell, on the real path. Rewritten from
// test/unit/bot/watchdog.test.ts, which raced the watchdog against a bare never-resolving promise (no lock, no
// sell) and swapped the worker's executor for a hand-made one, with the database, the tx manager, the receipt
// decoder and the anti-rug registry faked.
//
// The hung exit here is a real routine exit of a held position whose private attempts miss and whose public
// fallback sell is never mined (stuckFallback.ts): its settle keeps the wallet nonce lock while the nonce is
// unsettled, so the watchdog gives the exit up at its own bound (exitGiveUpMs). Merged (28-PRUNE-LIST.md): the old
// "frees the awaiting path", "op:watchdog.abort log + alert" and "processes the next queued exit" cases are the
// first case below; the old "passes a value straight through" and "leaks no timer" cases are the second.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, sellsSince } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import type { ExitReason, ExitWorkItem } from '../../../../src/exit/exitEngine.ts';
import { driveStuck, heldForStuckExit, lockHolder } from './stuckFallback.ts';
import { must } from '../../../helpers/must.ts';

function workItem(sc: Scenario, token: string, reason: ExitReason, tradeId: number): ExitWorkItem {
    return { ctx: sc.ctx, dex: sc.dex, tokenAddress: token, feeTier: null, ref: { kind: 'trade', tradeId }, reason, reasonDetail: `${reason} detail` };
}

/** The log seq of each entry with `op` for `token` at or after `from`. */
function opSeqs(op: string, token: string, from: number): number[] {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.obj?.op === op && String(l.obj.token).toLowerCase() === token.toLowerCase())
        .map((l) => l.seq);
}

function watchdogAlerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes('Watchdog abort'));
}

function sellRows(sc: Scenario): Array<{ action: string }> {
    return sc.graph.db.prepare("SELECT action FROM trades WHERE token = ? AND chain = ? AND action != 'buy'").all(sc.token.toLowerCase(), sc.chain) as Array<{
        action: string;
    }>;
}

describe('exit watchdog: a sell that never settles', () => {
    it(
        'a worker exit whose fallback sell is never mined is given up at its bound with watchdog.abort and an alert, the position stays held, and the next queued exit runs',
        { timeout: 240_000 },
        async () => {
            const { sc, pos } = await heldForStuckExit();
            sc.graph.bot.installExitWatchdog();
            const budgetMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'stop-loss');
            // A second exit queued behind it: a token the wallet holds none of, so it closes without signing.
            const next = labelAddress('28-16 watchdog next exit');
            sc.node.setRead(next, 'balanceOf(address)', encodeResult(['uint256'], [0n]));
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const start = Date.now();
            expect(sc.graph.exitEngine.enqueueExit(workItem(sc, sc.token, 'stop-loss', pos.tradeId))).toBe(true);
            expect(sc.graph.exitEngine.enqueueExit(workItem(sc, next, 'stop-loss', pos.tradeId + 1))).toBe(true);

            const seen: { abortAt: number | null } = { abortAt: null };
            await driveStuck(sc, {
                until: () => {
                    if (seen.abortAt === null && opSeqs('watchdog.abort', sc.token, fromLog).length > 0) seen.abortAt = Date.now();
                    return seen.abortAt !== null && opSeqs('exit.cleanup.zero-balance', next, fromLog).length > 0;
                },
                what: 'the watchdog giving the exit up and the next exit closing',
                maxVirtualMs: budgetMs + 120_000,
            });

            // The hang was the fallback sell's wait: signed and sent publicly, never mined.
            const sells = sellsSince(sc, fromSubmit);
            expect(sells.filter((s) => s.route === 'public').length).toBeGreaterThan(0);
            expect(sells.filter((s) => s.status === 'mined')).toEqual([]);

            // Given up at its own bound, with one log and one alert.
            const at = must(seen.abortAt, 'the watchdog abort time');
            expect(at - start).toBeGreaterThanOrEqual(budgetMs);
            expect(at - start).toBeLessThanOrEqual(budgetMs + 200);
            expect(opEntries('watchdog.abort', fromLog)).toEqual([
                expect.objectContaining({ token: sc.token, reason: 'stop-loss', tradeId: pos.tradeId, budgetMs }),
            ]);
            expect(watchdogAlerts(fromAlert)).toEqual([
                `*Watchdog abort:* stop-loss submit for ${sc.token} exceeded ${budgetMs}ms. ` +
                    'Bot stays alive; the position is still held + monitored and will retry. ' +
                    'Check RPC/relay health; if it persists, exit manually via the public-mempool path.',
            ]);

            // The position is still held: no sell row, the buy row open.
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sellRows(sc)).toEqual([]);
            // The stuck fallback sell still holds the wallet nonce lock (its nonce is unsettled).
            expect(await lockHolder(sc)).toBe('exit.sell');

            // The worker was freed: the next queued exit ran after the abort.
            const abortSeq = must(opSeqs('watchdog.abort', sc.token, fromLog)[0], 'the watchdog.abort log');
            expect(must(opSeqs('exit.cleanup.zero-balance', next, fromLog)[0], 'the next exit closing')).toBeGreaterThan(abortSeq);
        },
    );

    it(
        'a worker exit that lands under its bound passes through: sold, no watchdog.abort or alert even past the bound, and no budget timer left',
        { timeout: 240_000 },
        async () => {
            const { sc, pos } = await heldForStuckExit();
            sc.graph.bot.installExitWatchdog();
            const budgetMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'stop-loss');
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            expect(sc.graph.exitEngine.enqueueExit(workItem(sc, sc.token, 'stop-loss', pos.tradeId))).toBe(true);
            await driveChain(sc, {
                mode: 'land',
                until: () => buyRow(sc)?.status === 'sold' && sc.graph.exitManager.sellLockHolder(sc.chain, sc.token) === null,
                what: 'the worker exit selling the position',
            });
            // The settled submit cleared its budget timer.
            const { liveNames } = await import('../../../../src/infra/timers.ts');
            await stepUntilTrue(() => !liveNames().includes('exit.watchdog-budget'), { what: 'the watchdog budget timer cleared' });

            // Past the bound, nothing is aborted after the fact.
            await stepFor(budgetMs + 1_000, 1_000);
            expect(opEntries('watchdog.abort', fromLog)).toEqual([]);
            expect(watchdogAlerts(fromAlert)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(sellRows(sc)).toEqual([{ action: 'sell' }]);
        },
    );
});
