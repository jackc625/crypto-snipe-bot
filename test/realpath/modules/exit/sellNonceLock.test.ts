// test/realpath/modules/exit/sellNonceLock.test.ts
// Phase 28 plan 28-16 (TEST-06, D-07, D-08; the sell half of AUD-TESTU-004): the private sell submit
// (src/exit/sellTx.ts submitPrivateSell, called by executeFullSell's private step) runs inside the wallet's real
// withNonceLock (src/infra/concurrency/nonceAuthority.ts; v6.17 INT-NONCE-SELL). Rewritten from
// test/unit/exitEngine/sellNonceLock.test.ts, which faked the database, the tx manager (the private sell itself),
// the receipt decoder and the anti-rug registry.
//
// The lock is the graph's own instance (fixtures/AUD-TX-002-lock.ts graphWithNonceLock), held from outside by a
// test op whose body awaits a promise the test controls. The old "exposes submitPrivateSell" case is merged into
// the "returns the result" case below, which calls it (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { createScenario, stepFor, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

/** A real ETH V2 snipe, bought and armed, its sell side installed; its exit poll stopped so only the test sells. */
async function armed(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** Track `p` so a driven chain can wait for it to settle and read its value. */
function track<T>(p: Promise<T>): { done: () => boolean; value: () => T | 'threw' | undefined } {
    let settled = false;
    let value: T | 'threw' | undefined;
    p.then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
            value = 'threw';
        },
    );
    return { done: () => settled, value: () => value };
}

/** The wallet's transactions the node received at or after `from` (any route). */
function walletSubmitted(sc: Scenario, from: number): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet).length;
}

describe('the private sell submit waits on the real wallet lock (INT-NONCE-SELL)', () => {
    it('a held position sells nothing while another op holds the wallet lock, then signs one sell after the release', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const withNonceLock = await graphWithNonceLock();
        const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const holder = track(withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' }));
        const fromSubmit = sc.node.submitted.length;

        const sell = track(
            sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'trailing-stop', { kind: 'trade', tradeId: pos.tradeId }, 'test reason'),
        );
        // 30 s of fake time with the lock held: the exit reads and quotes, but nothing of the wallet is signed or sent.
        await stepFor(30_000, 100);
        expect(sell.done()).toBe(false);
        expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBe('test.holder');
        expect(walletSubmitted(sc, fromSubmit)).toBe(0);

        release();
        await driveChain(sc, { mode: 'land', until: () => sell.done() && holder.done(), what: 'the held exit ending after the release' });

        expect(holder.value()).toBeUndefined();
        expect(sell.value()).toBe(true);
        // One sell signed after the release, and it is the one the node mined.
        const sells = sellsSince(sc, fromSubmit);
        expect(sells).toHaveLength(1);
        expect(sells.map((s) => [s.route, s.status])).toEqual([['bundle', 'mined']]);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('submitPrivateSell returns the landed result of the sell it submitted', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const { submitPrivateSell, buildV2SellTx } = sc.graph.exitEngine;
        const fromSubmit = sc.node.submitted.length;
        const builder = buildV2SellTx(sc.dex, sc.token, sc.weth, sc.wallet.address, pos.bought, 300_000n, () => 0n);
        const res = track(submitPrivateSell(sc.ctx, builder, 1));
        await driveChain(sc, { mode: 'land', until: res.done, what: 'the private sell submit ending' });

        const sells = sellsSince(sc, fromSubmit);
        expect(sells.map((s) => [s.route, s.status])).toEqual([['bundle', 'mined']]);
        const mined = must(sells[0], 'the mined private sell');
        expect(res.value()).toMatchObject({ landed: true, txHash: mined.hash });
    });
});
