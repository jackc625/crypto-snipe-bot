// test/realpath/triage/AUD-TX-073.test.ts
// Phase 27 re-review (operator ruling D-58, card OD-93): AUD-TX-073. A public send whose broadcast got no answer and never
// reached a node was never sent again. The settle only signed replacements at least 12.5% higher, so when none fitted under
// the ceiling the transaction was in no mempool, nothing was sent, and the wallet lock was held until a restart.
//
// Correct: the settle sends the same signed bytes again at each check while the nonce is pending, until they mine or a
// replacement takes their place; never once the nonce was lent or while a takeover is about to happen; and a send a node
// answered is never sent again. The stuck alert says so instead of "recovers by itself".
//
// The sends go through broadcastSigned and settleUnderLock inside the graph's real wallet lock
// (fixtures/AUD-TX-072-sends.ts), the first case through the bot's own V2 fallback sell. The answers are lost at the
// transport; ethers' own code makes the errors. Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow } from './fixtures/AUD-EXIT-002-position.ts';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { alertsMatching, answerSends, blocksUntil, broadcastAndSettle, GWEI, ops, queueWaiter, type SendFate } from './fixtures/AUD-TX-072-sends.ts';

const NEVER_ARRIVED: SendFate = { taken: false, lost: '502' };
const REFUSED: SendFate = { error: { code: -32000, message: 'insufficient funds for gas * price + value' } };
const world = (): Promise<Scenario> => createScenario({ chain: 'eth', dexType: 'v2' });

async function graphModules(): Promise<{
    settle: typeof import('../../../src/submission/txSettle.ts');
    rec: typeof import('../../../src/submission/mev/reconciliation.ts');
}> {
    return { settle: await import('../../../src/submission/txSettle.ts'), rec: await import('../../../src/submission/mev/reconciliation.ts') };
}

describe('AUD-TX-073: a send whose broadcast got no answer is sent again until it lands or is replaced (OD-93)', () => {
    it(
        'V2 fallback sell at a 50 gwei base fee: a 502 that never reached the node, no bump fits; a re-send lands it and frees the lock',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0' } });
            const { tradeId } = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            sc.node.mine({ include: [], baseFeePerGas: 50n * GWEI });
            // The gateway answers 502 until the wallet is marked stuck: past the wait bound, with no valid replacement.
            const sends = answerSends(sc, () => (ops('tx.stuck.ceiling').length === 0 ? NEVER_ARRIVED : 'pass'));
            let value: unknown;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'AUD-TX-073')
                .then((v) => (value = v));
            await stepUntilTrue(() => sends.length > 0, { what: 'the sell broadcast', maxSteps: 20_000 });
            const { hash } = sends[0];
            const probe = await probeWalletLock(sc);
            await blocksUntil(sc, () => sc.node.statusOf(hash) === 'accepted', 100_000, 50n);
            expect(sc.node.statusOf(hash)).toBe('accepted');
            expect(probe.started()).toBe(false);
            // The same bytes every time, and one alert that does not promise a recovery by itself.
            expect(new Set(sends.map((s) => s.hash))).toEqual(new Set([hash]));
            const stuck = alertsMatching(/WALLET STUCK/);
            expect(stuck).toHaveLength(1);
            expect(stuck[0]).toContain('re-sends the same signed transaction');
            expect(stuck[0]).not.toContain('recovers by itself');
            sc.node.mine({ include: [hash], baseFeePerGas: 50n * GWEI });
            await stepUntilTrue(() => value !== undefined && probe.started(), { what: 'the exit ending', maxSteps: 20_000 });
            expect(value).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it('a reset socket, the node never got it: sent again at the next check, its hash recorded once', { timeout: 60_000 }, async () => {
        const sc = await world();
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: false, lost: 'reset' } : 'pass'));
        const signed: string[] = [];
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n }, { onSigned: (h) => signed.push(h) });
        await blocksUntil(sc, () => sc.node.statusOf(run.hash) === 'accepted', 10_000);
        await blocksUntil(sc, () => sends.length >= 4, 20_000);
        expect(new Set(sends.map((s) => s.raw))).toEqual(new Set([run.raw]));
        sc.node.mine({ include: [run.hash] });
        await blocksUntil(sc, run.done, 10_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.hash, replaced: false });
        expect(signed).toEqual([]);
        // "already known" is a success. One line per change of answer: the first re-send meets ethers' kept block read failure.
        expect(ops('tx.resend').map((o) => o.answer)).toEqual(['unanswered', 'known']);
        expect(ops('tx.settle.settled').map((o) => o.signed)).toEqual([[{ hash: run.hash }]]);
    });

    it('the block number read beside an accepted send fails: held, sent again (already known), settled under its hash', { timeout: 60_000 }, async () => {
        const sc = await world();
        await stepFor(300, 50);
        sc.node.failNext('eth_blockNumber', { error: { code: -32000, message: 'header not found' } });
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        await blocksUntil(sc, run.done, 10_000);
        expect({ ended: run.done(), status: sc.node.statusOf(run.hash) }).toEqual({ ended: false, status: 'accepted' });
        expect(ops('tx.resend').map((o) => o.answer)).toEqual(['unanswered', 'known']);
        sc.node.mine({ include: [run.hash] });
        await blocksUntil(sc, run.done, 10_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.hash });
    });

    it('a send the node answered is never sent again', { timeout: 60_000 }, async () => {
        const sc = await world();
        const sends = answerSends(sc, () => 'pass');
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        await blocksUntil(sc, run.done, 50_000);
        expect(sends).toHaveLength(1);
        expect(ops('tx.resend')).toEqual([]);
    });

    it('a refused re-send keeps the lock: the first send may be live on another node', { timeout: 60_000 }, async () => {
        const sc = await world();
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: true, lost: 'reset' } : REFUSED));
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        const probe = await probeWalletLock(sc);
        await blocksUntil(sc, run.done, 20_000);
        expect(sends.length).toBeGreaterThan(2);
        expect({ ended: run.done(), probeStarted: probe.started() }).toEqual({ ended: false, probeStarted: false });
        sc.node.mine({ include: [run.hash] });
        await blocksUntil(sc, () => run.done() && probe.started(), 10_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.hash });
    });

    it('a private takeover: nothing of ours is sent again once the nonce was lent', { timeout: 60_000 }, async () => {
        const sc = await world();
        const { settle, rec } = await graphModules();
        const sends = answerSends(sc, () => NEVER_ARRIVED);
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        await blocksUntil(sc, () => sends.length >= 2, 10_000);
        let takerHash = '';
        let sentAtLend = -1;
        const taker = await queueWaiter(sc, 'antirug.sell', async () => {
            sentAtLend = sends.length;
            const t = settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)!;
            const r = rec.replacementBid(t.payload.previousBid, t.payload.previousBid, t.payload.ceilings, t.payload.feeMarket, { takeover: true });
            if (r.kind !== 'bid') throw new Error('no valid takeover bid');
            const raw = await sc.ctx.wallet.signTransaction({
                chainId: sc.ctx.chain.chainId,
                nonce: t.grant.nonce,
                to: labelAddress('aud-tx-073.antirug'),
                gasLimit: 60_000n,
                ...r.bid,
            });
            takerHash = Transaction.from(raw).hash!;
            // Private: recorded with the lender, sent to a relay, in no public pool, and it can land for a few blocks.
            t.payload.recordSigned(takerHash, t.grant.nonce, { lastTargetBlock: sc.node.head + 3 });
            return 'signed';
        });
        await blocksUntil(sc, taker.done, 10_000);
        expect(taker.value()).toBe('signed');
        // Through its target blocks and past them, up to the wait bound.
        await blocksUntil(sc, run.done, 40_000);
        expect(run.done()).toBe(false);
        expect(sends.length).toBe(sentAtLend);
    });

    it('an anti-rug op that queues while a re-send hangs gets the nonce at once', { timeout: 60_000 }, async () => {
        const sc = await world();
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: false, lost: 'reset' } : 'pass'));
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        const hung = sc.node.hold('eth_sendRawTransaction');
        await stepUntilTrue(() => hung.parkedNow === 1, { what: 'the re-send hanging at the node', maxSteps: 2_000 });
        const taker = await queueWaiter(sc, 'antirug.sell');
        await stepFor(2_000, 50);
        expect({ started: taker.started(), sends: sends.length, ended: run.done() }).toEqual({ started: true, sends: 2, ended: false });
        hung.release();
    });

    it(
        'an anti-rug op waits and cannot sign yet (base fee above its ceiling): nothing is sent again, and it takes the nonce when the fee falls',
        { timeout: 60_000 },
        async () => {
            const sc = await world();
            const sends = answerSends(sc, () => NEVER_ARRIVED);
            await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
            await blocksUntil(sc, () => sends.length >= 2, 10_000);
            sc.node.mine({ include: [], baseFeePerGas: 1_000n * GWEI });
            const taker = await queueWaiter(sc, 'antirug.sell');
            const before = sends.length;
            await blocksUntil(sc, () => false, 20_000, 1_000n);
            expect({ started: taker.started(), resent: sends.length - before }).toEqual({ started: false, resent: 0 });
            sc.node.mine({ include: [], baseFeePerGas: 20n * GWEI });
            await blocksUntil(sc, taker.done, 10_000, 20n);
            expect(taker.value()).toBe('ran');
            expect(sends.length).toBe(before);
        },
    );

    it("a replacement whose own broadcast got no answer: the replacement's bytes are sent again, not the first ones", { timeout: 120_000 }, async () => {
        const sc = await world();
        // 80 gwei: one 12.5% bump fits under ETH_MAX_GAS_PRICE_GWEI (100), a second one does not.
        const sends = answerSends(sc, (_raw, i) => (i === 1 ? NEVER_ARRIVED : 'pass'));
        const signed: string[] = [];
        const run = await broadcastAndSettle(sc, { maxFee: 80n, tip: 2n }, { onSigned: (h) => signed.push(h) });
        await blocksUntil(sc, () => sends.length >= 3, 90_000);
        expect(signed).toHaveLength(1);
        expect(sends.slice(0, 3).map((s) => s.hash)).toEqual([run.hash, signed[0], signed[0]]);
        const failed = alertsMatching(/TX REPLACEMENT NOT BROADCAST/);
        expect(failed).toHaveLength(1);
        expect(failed[0]).toContain('re-sends the same signed transaction');
        sc.node.mine({ include: [signed[0]] });
        await blocksUntil(sc, run.done, 10_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: signed[0], replaced: true });
        expect(signed).toHaveLength(1);
    });

    it('a replacement the node refused replaced nothing: the first bytes are still sent again and land', { timeout: 120_000 }, async () => {
        const sc = await world();
        const first = { hash: '' };
        const sends = answerSends(sc, (raw) => {
            if (Transaction.from(raw).hash !== first.hash && first.hash !== '') return REFUSED;
            return ops('tx.replace.broadcast-failed').length === 0 ? NEVER_ARRIVED : 'pass';
        });
        const run = await broadcastAndSettle(sc, { maxFee: 80n, tip: 2n });
        first.hash = run.hash;
        await blocksUntil(sc, () => sc.node.statusOf(run.hash) === 'accepted', 90_000);
        expect(new Set(sends.map((s) => s.hash)).size).toBe(2);
        expect(sc.node.statusOf(run.hash)).toBe('accepted');
        sc.node.mine({ include: [run.hash] });
        await blocksUntil(sc, run.done, 10_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.hash });
    });
});
