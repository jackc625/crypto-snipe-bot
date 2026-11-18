// test/realpath/triage/AUD-BUY-020.test.ts
// Phase 24 plan 24-10 Task 5 (OD-27, D-12): AUD-BUY-020 (fixed in 24-10 Task 5: every link uses the
// id its own trades insert returned). Before the fix the buy bookkeeping found its trade id by
// "the latest pending row of this token" (src/utils/db.ts getTradeIdForPendingToken: ORDER BY the
// whole-second timestamp DESC LIMIT 1) instead of the id its own insert returned, so with two
// pending rows of one token on one chain the later buy can seed its exit_state and register its
// anti-rug position under the OTHER row.
//
// How two pending rows of one token arise (as AUD-EXIT-018's file records): a deliberate buy
// (src/bot.ts executeDeliberateBuy) of a token already held runs no sniped check. The lookup then
// returns the wrong row whenever the other row's timestamp is not older than the new one: two buys
// in the same second, or the wall clock stepping back between them (an NTP correction). The test
// steps the fake wall clock back 60 s between the two buys (vi.setSystemTime), a real-world clock
// correction, so the snipe's row reads as the latest.
//
// Proof on the real path, claim link-by-latest-pending-row: a real ETH V2 snipe is bought and armed
// (trade 1); the clock steps back; a real deliberate buy of the same token lands and is recorded
// (trade 2). Correct: trade 2's exit_state row and anti-rug registration reference trade 2.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { parseEther } from 'ethers';
import { encodeResult } from '../harness/chain';
import { fixedBug } from '../harness/fixedBug';
import { createScenario, stepUntil, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock';
import { buyAndMine, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

function buyRows(sc: Scenario): Array<{ id: number; tx_hash: string; timestamp: number }> {
    return sc.graph.db.prepare("SELECT id, tx_hash, timestamp FROM trades WHERE token = ? AND chain = ? AND action = 'buy' AND status = 'pending' ORDER BY id").all(sc.token.toLowerCase(), sc.chain) as Array<{
        id: number;
        tx_hash: string;
        timestamp: number;
    }>;
}

function exitStateIds(sc: Scenario): number[] {
    return (sc.graph.db.prepare('SELECT trade_id FROM exit_state ORDER BY trade_id').all() as Array<{ trade_id: number }>).map((r) => r.trade_id);
}

describe('AUD-BUY-020: the buy bookkeeping links by the latest pending row, not its own inserted id', () => {
    it('link-by-latest-pending-row: a second buy of a held token (the clock stepped back between them) seeds its exit_state and registers its anti-rug position under the first trade', { timeout: 60_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const [first] = buyRows(sc);
        expect(first).toBeDefined();
        expect(exitStateIds(sc)).toEqual([first.id]);

        // The wall clock steps back 60 s (an NTP correction), then a deliberate buy of the same token
        // on the live pair (the factory answers getPair for it) lands in its target block.
        vi.setSystemTime(Date.now() - 60_000);
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        let settled = false;
        // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy runs the bot's buy guards. With the wall
        // clock stepped back behind the snipe, the snipe cooldown refuses it; the operator's per-buy override
        // of that one guard (what typing OVERRIDE cooldown produces) is passed as its authorization.
        const authorization = { chain: 'eth', token: sc.token, amountWei: parseEther('0.01'), overriddenGuards: ['cooldown'], confirmedAt: Date.now() };
        const deliberate = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex, authorization);
        deliberate.then(
            () => (settled = true),
            () => (settled = true),
        );
        await driveChain(sc, { mode: 'land', until: () => settled, what: 'the deliberate buy landing', maxVirtualMs: 300_000 });
        const hash = await stepUntil(deliberate);
        await settleAntiRugArming(sc, 2);

        // Setup facts: two pending buy rows of the token, the second the deliberate buy's, with the
        // older timestamp (the clock stepped back).
        const rows = buyRows(sc);
        expect(rows).toHaveLength(2);
        const second = rows[1];
        expect(second.tx_hash).toBe(hash);
        expect(second.timestamp).toBeLessThan(first.timestamp);

        const registered = sc.graph.detector.getRegisteredPositions('eth').map((p) => p.tradeId);
        // closes-finding: AUD-BUY-020
        fixedBug(ctx, 'AUD-BUY-020', {
            claim: 'link-by-latest-pending-row',
            correct: { secondExitStateFor: second.id, secondRegisteredFor: second.id },
            actual: { secondExitStateFor: exitStateIds(sc).includes(second.id) ? second.id : null, secondRegisteredFor: registered.includes(second.id) ? second.id : null },
        });
        // Counterparts (old: both links went to the first trade, exit_state [first], two registrations
        // of the first trade): each trade has its own exit_state row and exactly one registration.
        expect(exitStateIds(sc)).toEqual([first.id, second.id]);
        expect(registered.filter((id) => id === first.id)).toHaveLength(1);
        expect(registered.filter((id) => id === second.id)).toHaveLength(1);
    });
});
