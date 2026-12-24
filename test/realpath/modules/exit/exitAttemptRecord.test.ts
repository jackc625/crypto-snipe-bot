// test/realpath/modules/exit/exitAttemptRecord.test.ts
// Phase 28 plan 28-52 (TEST-10): what an exit does when the database refuses its exit attempt record
// (src/exit/attemptRecorder.ts). The record is written before every send (D-36). A take-profit it cannot record is
// not sent; a protective sell, and the bloXroute nonce cancel that frees the wallet's nonce, go anyway (D-122, D-600).
// The last case is an attempt whose record another pass resolves before its own exit does.
//
// Each case runs a real exit of a real position. The refusal is a real SQLite error from a trigger on the graph's own
// exit_attempts table. A protective sell that goes unrecorded and lands is characterization/fullSellLocked.test.ts; a
// record refused by a locked database is triage/AUD-EXIT-049.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import type { Submitted } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU, senderOf } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, allowanceInPlace, attemptRows, sellRows, sellsFrom, startSell } from './exitWorld.ts';

const FAULT = 'test: exit attempt write fault';

/** A real SQLite error on `event` of exit_attempts while `when` holds; the returned function ends it. */
function refuseAttempts(sc: Scenario, event: string, when = '1'): () => void {
    sc.graph.db.exec(`CREATE TRIGGER csb_test_attempt_fault BEFORE ${event} ON exit_attempts WHEN ${when} BEGIN SELECT RAISE(ABORT, '${FAULT}'); END;`);
    return () => {
        sc.graph.db.exec('DROP TRIGGER csb_test_attempt_fault');
    };
}

describe('an exit whose attempt record the database refuses (ExitAttemptRecorder.record)', () => {
    it(
        'a take-profit partial sell is signed but not sent, its tier stays open and no failure is counted; once the record can be written the next poll sells it',
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:50' } });
            const pos = await heldPosition(sc);
            allowanceInPlace(sc);
            const allow = refuseAttempts(sc, 'INSERT');
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromRelay = sc.node.relay.filter((r) => r.method === 'eth_sendBundle').length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await stepUntilTrue(() => opLogged('exit.partial.failed', fromLog), { what: 'the partial sell ending', maxSteps: 20_000 });
            expect(opLogged('exit.partial.submitted', fromLog)).toBe(true);
            expect((must(opEntries('exit.partial.failed', fromLog)[0], 'the failure').err as Error).message).toBe(FAULT);
            expect(sellsFrom(sc, fromSubmit)).toEqual([]);
            expect(sc.node.relay.filter((r) => r.method === 'eth_sendBundle')).toHaveLength(fromRelay);
            expect(sellRows(sc)).toEqual([]);
            expect(exitStatusOf(sc, pos.tradeId)).toMatchObject({ exit_failure_count: 0 });

            allow();
            await driveChain(sc, { mode: 'land', until: () => sellRows(sc).length > 0, what: 'the partial sell landing' });
            expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', amount_in: (pos.bought / 2n).toString() }]);
            expect(attemptRows(sc)).toMatchObject([{ kind: 'partial', state: 'landed' }]);
        },
    );

    it(
        "a bloXroute nonce cancel is sent anyway: the exit's unmined relayed sell is cancelled on its nonce, and the operator is told the cancel's record is missing",
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId } = await heldT('bsc');
            allowanceInPlace(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            refuseAttempts(sc, 'UPDATE OF signed_hashes', `NEW.signed_hashes LIKE '%"cancel":true%'`);
            const wallet = sc.wallet.address.toLowerCase();
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;
            const isCancel = (s: Submitted): boolean => s.route === 'public' && senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === wallet;
            const sell = startSell(sc, 'stop-loss', { kind: 'trade', tradeId });
            // No relayed sell of the wallet is ever mined; everything else is, in the next block.
            await driveWallet(sc, { forMs: 10 * 60_000, held: new Set(), holdIf: (s) => s.route === 'bloxroute', until: sell.done });
            const cancels = sc.node.submitted.slice(fromSubmit).filter(isCancel);
            const relayed = sellsFrom(sc, fromSubmit).filter((s) => s.route === 'bloxroute');
            expect(cancels.length).toBeGreaterThan(0);
            expect(must(cancels[0], 'the cancel').tx).toMatchObject({ value: 0n, data: '0x', nonce: must(relayed[0], 'the relayed sell').nonce });
            expect(sc.node.isMined(must(cancels[0], 'the cancel').hash)).toBe(true);
            const failed = opEntries('exit.attempt.write-failed', fromLog);
            expect(failed.length).toBe(cancels.length);
            expect(failed.map((e) => e.hash)).toEqual(cancels.map((c) => c.hash));
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[EXIT RECORD]*'))).toEqual([
                expect.stringContaining(`the exit attempt record could not be written (${FAULT}); the nonce cancel is sent anyway`),
            ]);
        },
    );

    it(
        "a routine fallback sell that has no attempt row and whose nonce another position's anti-rug exit takes over ends as preempted, not as a failed exit",
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            allowanceInPlace(sc);
            const { u, tradeId: uTradeId } = await heldU(sc);
            refuseAttempts(sc, 'INSERT', `NEW.trade_id = ${String(uTradeId)}`);
            const fromLog = recordedLogs().length;
            const r = await routineFallbackOfU(sc, u, uTradeId);
            await driveWallet(sc, { forMs: 6_000, held: r.held });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });
            expect(d.result()).toBe(true);
            expect(r.result()).toBe(false);
            expect(opEntries('exit.attempt.write-failed', fromLog).some((e) => e.tradeId === uTradeId && e.hash === r.fallback.hash)).toBe(true);
            expect(opEntries('exit.preempted-by-antirug', fromLog).filter((e) => e.tradeId === uTradeId)).toMatchObject([
                { what: 'sell', nonce: r.stuckNonce },
            ]);
            // Nothing recorded and nothing counted for U; it stays held and open.
            expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM exit_attempts WHERE trade_id = ?').get(uTradeId)).toEqual({ n: 0 });
            expect(exitStatusOf(sc, uTradeId)).toMatchObject({ exit_failure_count: 0 });
            expect(sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(uTradeId)).toEqual({ status: 'pending' });
            await stepFor(100, 10);
        },
    );
});

describe('an exit attempt that is resolved from chain truth while its exit still runs (ExitAttemptRecorder.resolve)', () => {
    it(
        "the boot's attempt pass meets a running exit (a position armed during that boot) and its per-block check sees the takeover first: the exit's own resolution changes and logs nothing more",
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            allowanceInPlace(sc);
            const { u, tradeId: uTradeId } = await heldU(sc);
            const r = await routineFallbackOfU(sc, u, uTradeId);
            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]));
            const attempt = must(
                attemptRows(sc).find((a) => a.kind === 'fallback'),
                "the fallback's attempt",
            );
            expect(opEntries('exit.attempt.open', fromLog)).toContainEqual(expect.objectContaining({ attemptId: attempt.id }));
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });
            expect(d.result()).toBe(true);
            expect(r.result()).toBe(false);
            const resolved = recordedLogs()
                .slice(fromLog)
                .filter((l) => l.obj?.op === 'exit.attempt.resolved' && l.obj.attemptId === attempt.id)
                .map((l) => l.msg);
            expect(resolved).toEqual(['Exit attempt resolved preempted-by-antirug from chain truth']);
            expect(opLogged('exit.preempted-by-antirug', fromLog)).toBe(true);
            expect(attemptRows(sc).find((a) => a.id === attempt.id)?.state).toBe('preempted-by-antirug');
        },
    );
});
