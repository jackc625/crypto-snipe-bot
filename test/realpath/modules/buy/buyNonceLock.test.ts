// test/realpath/modules/buy/buyNonceLock.test.ts
// Phase 28 plan 28-18 (TEST-06, D-07, D-08; the buy half of AUD-TESTU-004): the snipe's buy submit
// (src/execution/submitBuy.ts submitBuyTx, called by the V2 pair handler) runs inside the wallet's real
// withNonceLock (src/infra/concurrency/nonceAuthority.ts; D-NONCE-AUTHORITY-ALL, WR-01). Rewritten from
// test/unit/bot/buyNonceLock.test.ts, which faked the tx manager (the buy submit itself) and cast a hand-built
// context to the submit's parameter type.
//
// The lock is the graph's own instance (fixtures/AUD-TX-002-lock.ts graphWithNonceLock), held from outside by a
// test op whose body awaits a promise the test controls. The old "exposes submitBuyTx" and "returns the real hash"
// cases are merged into the case below: the recorded buy row carries the hash submitBuyTx returned, and it is the
// hash of the one buy the wallet signed (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { id } from 'ethers';
import type { Submitted } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { listen, msgLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock, settleAntiRugArming } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { recordedLogs } from '../../harness/capture.ts';

const SWAP_SELECTOR = id('swapExactETHForTokens(uint256,address[],address,uint256)').slice(0, 10);

/** The scenario wallet's V2 buys of any token the node received at or after `from`. */
function walletBuys(sc: Scenario<'v2'>, from: number): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    const router = sc.dex.routerAddress.toLowerCase();
    return sc.node.submitted
        .slice(from)
        .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && (s.tx.to ?? '').toLowerCase() === router && s.tx.data.startsWith(SWAP_SELECTOR));
}

function buyRows(sc: Scenario): Array<{ tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT tx_hash, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        tx_hash: string;
        status: string;
    }>;
}

function intentRows(sc: Scenario): Array<{ state: string; nonce: number | null }> {
    return sc.graph.db.prepare('SELECT state, nonce FROM buy_intents WHERE token = ?').all(sc.token.toLowerCase()) as Array<{
        state: string;
        nonce: number | null;
    }>;
}

describe('the snipe buy submit waits on the real wallet lock (D-NONCE-AUTHORITY-ALL, WR-01)', () => {
    it(
        'a snipe signs and records nothing while another op holds the wallet lock, then signs one buy after the release and records the hash it signed',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            await listen(sc);
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            let holderDone = false;
            void withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' }).then(() => (holderDone = true));
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;

            await sc.fireNewPair();
            await stepUntilTrue(() => msgLogged('All safety checks passed, buying', fromLog), {
                what: 'the snipe passing its safety checks',
                maxSteps: 20_000,
            });
            // 30 s of fake time with the lock held: the snipe is past its checks, waiting on the lock; no intent row
            // (written inside the lock), nothing signed or sent.
            await stepFor(30_000, 100);
            expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBe('test.holder');
            expect(walletBuys(sc, fromSubmit)).toEqual([]);
            expect(intentRows(sc)).toEqual([]);
            expect(buyRows(sc)).toEqual([]);

            release();
            await driveChain(sc, { mode: 'land', until: () => holderDone && buyRows(sc).length === 1, what: 'the snipe landing after the release' });

            const buys = walletBuys(sc, fromSubmit);
            expect(buys.map((b) => [b.route, sc.node.statusOf(b.hash)])).toEqual([['bundle', 'mined']]);
            const [buy] = buys;
            expect(buyRows(sc)).toEqual([{ tx_hash: buy?.hash, status: 'pending' }]);
            expect(intentRows(sc)).toEqual([{ state: 'landed', nonce: buy?.tx.nonce }]);
            await settleAntiRugArming(sc, 1);
        },
    );
});
