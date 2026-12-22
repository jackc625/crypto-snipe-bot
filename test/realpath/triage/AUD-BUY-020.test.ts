// test/realpath/triage/AUD-BUY-020.test.ts
// Phase 24 plan 24-10 Task 5 (OD-27, D-12): AUD-BUY-020 (fixed in 24-10 Task 5: every link uses the
// id its own trades insert returned). Before the fix the buy bookkeeping found its trade id by
// "the latest pending row of this token" (src/utils/db.ts getTradeIdForPendingToken: ORDER BY the
// whole-second timestamp DESC LIMIT 1) instead of the id its own insert returned, so with two
// pending rows of one token on one chain the later buy can seed its exit_state and register its
// anti-rug position under the OTHER row.
//
// How the second pending row arises here (plan 24-13, operator ruling D-70 and its second answer,
// 24-CONTEXT.md, review DELIBERATE-HELD-REVIEW-01: "A: test injects the row"). Until D-70 a deliberate
// buy (src/bot.ts executeDeliberateBuy) of a token already held ran no held check, so the test bought
// the token by a snipe and then deliberately bought it again. D-70 refuses a deliberate buy while the
// chain holds an open position of the token or an unresolved buy intent of it, so no bot path now
// reaches a second pending row of one token during a buy. The test keeps the bookkeeping code under
// test the same: while the real deliberate buy is in flight (its private bundle held at the fake relay,
// so it has passed its in-lock D-70 check and signed, and has not recorded yet), the test writes a
// second open buy row of the token into its own temp database. That row stands for one the refusal
// did not see. The lookup returns the wrong row whenever the other row's timestamp is not older than
// the new one: two buys in the same second, or the wall clock stepping back between them (an NTP
// correction). The test steps the fake wall clock back 60 s after writing the row (vi.setSystemTime),
// so the written row reads as the latest.
//
// Proof on the real path, claim link-by-latest-pending-row: the other open row of the token exists
// (trade 1, written by the test); the clock steps back; a real ETH V2 deliberate buy of the token
// lands and is recorded (trade 2). Correct: trade 2's exit_state row and anti-rug registration
// reference trade 2.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

function buyRows(sc: Scenario): Array<{ id: number; tx_hash: string; timestamp: number }> {
    return sc.graph.db
        .prepare("SELECT id, tx_hash, timestamp FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id")
        .all(sc.token.toLowerCase(), sc.chain) as Array<{
        id: number;
        tx_hash: string;
        timestamp: number;
    }>;
}

function exitStateIds(sc: Scenario): number[] {
    return (sc.graph.db.prepare('SELECT trade_id FROM exit_state ORDER BY trade_id').all() as Array<{ trade_id: number }>).map((r) => r.trade_id);
}

describe('AUD-BUY-020: the buy bookkeeping links by the latest pending row, not its own inserted id', () => {
    it(
        'link-by-latest-pending-row: a second buy of a held token (the clock stepped back between them) seeds its exit_state and registers its anti-rug position under the first trade',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            // The token's pair launches on chain (no listener runs, so nothing snipes it); the factory answers
            // getPair for it, as the real one does, for the deliberate buy's record-and-arm step.
            await sc.fireNewPair();
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));

            // A real deliberate buy of the token, its private bundle held at the relay: by then it has passed
            // its in-lock checks (D-70's held check included), written its intent row and signed.
            const send = sc.node.hold('eth_sendBundle');
            let settled = false;
            const deliberate = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex);
            deliberate.then(
                () => (settled = true),
                () => (settled = true),
            );
            await stepUntilTrue(() => send.parkedNow === 1 || settled, { what: "the deliberate buy's bundle reaching the relay", maxSteps: 20_000 });
            expect(settled).toBe(false);
            expect(buyRows(sc)).toEqual([]);

            // Plan 24-13 (AUD-BUY-020, D-70, the operator's answer A): the other open row of the token, written
            // by the test while the deliberate buy is in flight (it stands for a row the D-70 refusal did not
            // see). It is written as a landed buy is recorded (src/bot.ts writeLandedBuy): the trades row and
            // its LP baseline, read from the live pair, in one transaction. Then the wall clock steps back
            // 60 s (an NTP correction), and the deliberate buy lands in its target block.
            const { readLpBaseline, persistLpBaseline } = await import('../../../src/anti-rug/lpBaseline.ts');
            const baseline = await stepUntil(readLpBaseline(sc.ctx, sc.dex, sc.pair, null));
            sc.graph.dbModule.insertTradeInTransaction(
                {
                    token: sc.token.toLowerCase(),
                    chain: sc.chain,
                    action: 'buy',
                    txHash: `0x${'b0'.repeat(32)}`,
                    block: null,
                    timestamp: Math.floor(Date.now() / 1000),
                    amountIn: parseEther('0.01').toString(),
                    amountOut: null,
                    gasCost: null,
                    priceAtAction: null,
                    status: 'pending',
                    poolType: 'v2',
                    feeTier: null,
                    dexName: sc.dex.name,
                },
                (tradeId) => {
                    persistLpBaseline(tradeId, baseline);
                },
            );
            const first = must(buyRows(sc)[0], 'the first buy row');
            expect(first).toBeDefined();
            expect(exitStateIds(sc)).toEqual([]);
            vi.setSystemTime(Date.now() - 60_000);
            send.release();
            await driveChain(sc, { mode: 'land', until: () => settled, what: 'the deliberate buy landing', maxVirtualMs: 300_000 });
            const hash = await stepUntil(deliberate);
            await settleAntiRugArming(sc, 1);

            // Setup facts: two pending buy rows of the token, the second the deliberate buy's, with the
            // older timestamp (the clock stepped back).
            const rows = buyRows(sc);
            expect(rows).toHaveLength(2);
            const second = must(rows[1], 'second');
            expect(second.tx_hash).toBe(hash);
            expect(second.timestamp).toBeLessThan(first.timestamp);

            const registered = sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId);
            // closes-finding: AUD-BUY-020
            fixedBug(ctx, 'AUD-BUY-020', {
                claim: 'link-by-latest-pending-row',
                correct: { secondExitStateFor: second.id, secondRegisteredFor: second.id },
                // prettier-ignore
                actual: { secondExitStateFor: exitStateIds(sc).includes(second.id) ? second.id : null, secondRegisteredFor: registered.includes(second.id) ? second.id : null },
            });
            // Counterparts (old: both links went to the first trade, exit_state [first], a registration of
            // the first trade): the second trade has its own exit_state row and exactly one registration, and
            // nothing is linked to the first trade (the test wrote only its trades row; no buy of this process
            // armed it).
            expect(exitStateIds(sc)).toEqual([second.id]);
            expect(registered.filter((id) => id === first.id)).toHaveLength(0);
            expect(registered.filter((id) => id === second.id)).toHaveLength(1);
        },
    );
});
