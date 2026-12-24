// test/realpath/triage/AUD-BUY-004.test.ts
// Fixed in plan 24-10 Task 6 (OD-28, D-13): each buy handler claims chain:token before its first
// await and re-checks the token inside the nonce lock (src/bot.ts claimBuy, refuseIfTokenHeld); the
// claim is converted below, and test/realpath/buyClaim.test.ts holds the AC-29 cases.
//
// Phase 23 plan 23-09 Task 3 (AUDIT-02, AC-12): AUD-BUY-004, the double-buy race. src/bot.ts
// handleNewPairForChain reads isTokenSniped (SELECT 1 FROM trades WHERE token AND chain) once, as
// its first statement, and the token's trades row is written only after submitBuyTx returned, many
// awaits later. submitBuyTx serializes the two submits through withNonceLock but nothing re-checks
// the token inside the lock, so a second handler for the same token that passed the check while
// the first was still buying waits for the lock and then buys again. Concurrency sources the
// finding traced: V2 and V3 events for one token, two V2 DEXes, the Telegram alpha route
// (src/alphaDrop.ts calls handleNewPairForChain directly), overlapping HTTP-poll cycles and
// duplicate listeners. This test uses the listener plus a direct handleNewPairForChain call, the
// alpha-drop shape.
//
// Proof on the real path, the order forced exactly (AC-12: a hold, mined blocks and steps of fake
// time, never a sleep). A real ETH V2 launch reaches the real listener; its handler passes the
// check and every gate and starts its buy inside the wallet lock, where its Flashbots simulation
// (eth_callBundle on the relay) is HELD. The hold is on the relay, not on a read: a held read of the
// bot's HTTP provider would stall every later call of that provider (AUD-TX-028), including the
// second handler's own gates, and decide this test by that finding. While the first buy is parked
// and its row is not yet written, the same PairCreated is handed to the real handleNewPairForChain
// directly. Once the second handler has passed the check ("New pair detected" logged twice), the
// simulation is released and the chain lands each bundle at a block it targets.
//
// What is measured: how many buys of the token landed. Correct: one (card BUY-03: claim the token
// synchronously before the first await and re-check inside the lock). Today: two. A fix-shaped
// src mutation (an in-process claim set checked and set before the first await) reads "looks
// fixed" (D-08), src restored byte for byte. The drive ends when the second handler has returned
// and at least one buy finished (review WR-12), not when every handler that logged "New pair
// detected" finished a buy: a fix that refuses the second handler after that log (a re-check of the
// token inside the wallet lock, a risk reservation at canSnipe, or a claim set placed after the
// log) logs neither a submitted bundle nor a fail-clean, and must read "looks fixed" rather than
// time out (in-memory mutant: a claim set after the log). After the marker: the two submitted transactions,
// decoded with real ethers (the same swapExactETHForTokens of the same token at consecutive
// nonces), and the token's two trades rows.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress } from 'ethers';
import type { Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { listen } from './fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

function msgCount(msg: string, token?: string): number {
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
    return recordedLogs().filter((l) => l.msg === msg && (token === undefined || String(l.obj?.token ?? '').toLowerCase() === token.toLowerCase())).length;
}

/** The wallet's buys of `token` through `router`, decoded with real ethers. */
function buysOf(sc: Scenario, router: string, token: string): Array<{ sub: Submitted; nonce: number; path: string[]; to: string; value: bigint }> {
    const out: Array<{ sub: Submitted; nonce: number; path: string[]; to: string; value: bigint }> = [];
    for (const s of sc.node.submitted) {
        const tx = Transaction.from(s.raw);
        if ((tx.from ?? '').toLowerCase() !== sc.wallet.address.toLowerCase() || !tx.to || getAddress(tx.to) !== getAddress(router)) continue;
        const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        if (!call || call.name !== 'swapExactETHForTokens') continue;
        const path = (call.args[1] as string[]).map((a) => getAddress(a));
        if (path[path.length - 1] !== getAddress(token)) continue;
        out.push({ sub: s, nonce: tx.nonce, path, to: getAddress(call.args[2] as string), value: tx.value });
    }
    return out;
}

function tokenRows(sc: Scenario, token: string): Array<{ status: string; tx_hash: string; action: string }> {
    return sc.graph.db.prepare("SELECT status, tx_hash, action FROM trades WHERE token = ? AND chain = 'eth' ORDER BY id").all(token.toLowerCase()) as never;
}

describe('AUD-BUY-004: the already-sniped check is read once, long before the row is written, so two handlers for one token both buy', () => {
    it('double-buy-same-token: a second handler for the same PairCreated passes the check while the first buy is inside the lock, and both buys land', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, token, dex } = sc;
        const sim = node.hold('eth_callBundle');
        await listen(sc);
        const launch = await sc.fireNewPair();

        // The first handler (the listener's) is parked inside the wallet lock at its simulation.
        await stepUntilTrue(() => sim.parkedNow === 1, { what: "the first buy's Flashbots simulation being held", maxSteps: 20_000 });
        expect(msgCount('New pair detected')).toBe(1);
        expect(tokenRows(sc, token)).toEqual([]);

        // The same PairCreated, handed to the real handler directly (the alpha-drop shape).
        const token0 = getAddress('0x' + must(launch.log.topics[1], 'the token0 topic').slice(26));
        const token1 = getAddress('0x' + must(launch.log.topics[2], 'the token1 topic').slice(26));
        const second = sc.graph.bot.handleNewPairForChain(sc.ctx, dex, token0, token1, sc.pair);
        let secondSettled = false;
        second.then(
            () => (secondSettled = true),
            () => (secondSettled = true),
        );
        await stepUntilTrue(() => msgCount('New pair detected') === 2 || secondSettled, {
            what: 'the second handler passing (or refusing at) the already-sniped check',
            maxSteps: 20_000,
        });
        const passedCheck = msgCount('New pair detected');
        const rowsWhenSecondChecked = tokenRows(sc, token).length;

        // Release the simulation; each bundle lands at a block it targets.
        sim.release();
        // Finished: the second handler returned (it bought, failed clean, or was refused) and at least
        // one buy finished. A handler still buying keeps the second one waiting on the wallet lock, so
        // secondSettled also covers the first handler's buy when both buy.
        const finishedBuys = (): number => msgCount('MEV bundle submitted') + recordedLogs().filter((l) => l.obj?.op === 'buy.snipe.fail-clean').length;
        const done = (): boolean => secondSettled && finishedBuys() >= 1;
        await driveChain(sc, { mode: 'land', until: done, what: 'the second handler returning and a buy finishing' });
        await settleAntiRugArming(sc, msgCount('MEV bundle submitted'));
        const landed = buysOf(sc, dex.routerAddress, token).filter((b) => node.statusOf(b.sub.hash) === 'mined');

        // closes-finding: AUD-BUY-004
        fixedBug(ctx, 'AUD-BUY-004', {
            claim: 'double-buy-same-token',
            correct: { buysLanded: 1 },
            actual: { buysLanded: landed.length },
        });

        // Counterparts (old -> new): the second handler passed the check (passedCheck 2) -> it was
        // refused at its entry by the first one's claim (one "New pair detected", one buy.skip.claimed),
        // still while the first had written no row and its simulation was held once; two swaps at
        // consecutive nonces -> one swap of the token; two pending trades rows -> one, with its hash.
        expect(passedCheck).toBe(1);
        expect(recordedLogs().filter((l) => l.obj?.op === 'buy.skip.claimed')).toHaveLength(1);
        expect(rowsWhenSecondChecked).toBe(0);
        expect(sim.heldCount).toBe(1);
        const buys = buysOf(sc, dex.routerAddress, token);
        expect(buys).toHaveLength(1);
        expect(buys.map((b) => b.sub.route)).toEqual(['bundle']);
        expect(must(buys[0], 'buys[0]').path).toEqual([getAddress(sc.weth), getAddress(token)]);
        expect(must(buys[0], 'buys[0]').to).toBe(getAddress(sc.wallet.address));
        const rows = tokenRows(sc, token);
        expect(rows.map((r) => [r.action, r.status])).toEqual([['buy', 'pending']]);
        expect(rows.map((r) => r.tx_hash)).toEqual(buys.map((b) => b.sub.hash));
        // Plan 24-25 (AUD-BUY-056, c4f427fe): a handler refused by another detection's held claim
        // reports 'skipped-transient' (was: returned nothing).
        await expect(second).resolves.toBe('skipped-transient');
    });
});
