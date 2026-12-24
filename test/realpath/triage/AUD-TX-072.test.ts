// test/realpath/triage/AUD-TX-072.test.ts
// Phase 27 re-review (operator ruling D-58, card OD-93): AUD-TX-072. The rule for a broadcast that may have landed takes
// errors for a refusal after which the node may hold the transaction, so the wallet lock is released, and passthrough
// withdraws a takeover's hash: a raw socket error (ECONNRESET, which ethers' geturl passes on unchanged), any failure of
// the eth_blockNumber read broadcastTransaction makes beside the send, a batch answer without the send's entry, and a node
// answer that says nothing about the transaction ("internal error", a limit, a timeout, a differently worded "already
// known").
//
// The fix of 1a3158f2 was undone by the operator's ruling D-62 (2026-12-20): Phase 29 fixes it, before any live start.
// Today the rule is broadcastMayHaveLanded in src/submission/mev/passthrough.steps.ts (TIMEOUT, NETWORK_ERROR,
// SERVER_ERROR and the text "already known"; every other error is a refusal), and the public fallback sells take every
// broadcast error for a refusal (AUD-TX-070). The cases that show the bug are knownBug proofs of today's behavior (D-43
// convention); a fix turns them red.
//
// The shape cases give each answer to the first eth_sendRawTransaction of a Base buy through the bot's passthrough strategy
// (fixtures/AUD-TX-072-sends.ts passthroughBuy, inside the real wallet lock), through ethers' own transport and error code,
// and read whether the buy threw it as a refusal or went on to settle it with the lock held. The last ones are whole ops
// with a second op of the wallet queued behind them.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything (fixtures/AUD-TX-072-sends.ts).

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { answerSends, blocksUntil, broadcastAndSettle, passthroughBuy, type SendFate } from './fixtures/AUD-TX-072-sends.ts';
import { must } from '../../helpers/must.ts';

const nodeError = (message: string, code = -32000): SendFate => ({ error: { code, message } });
const baseWorld = async (): Promise<Scenario<'v2'>> => await createScenario({ chain: 'base', dexType: 'v2' });

/** The first send of a passthrough buy gets `fate`: 'thrown' if the buy threw it as a refusal, 'settled' if it went on to settle it. */
async function firstSendSeenAs(fate: SendFate): Promise<'thrown' | 'settled'> {
    const sc = await baseWorld();
    answerSends(sc, (_raw, i) => (i === 0 ? fate : 'pass'));
    const fromLog = recordedLogs().length;
    const run = await passthroughBuy(sc);
    await stepUntilTrue(() => run.done() || opLogged('passthrough.send.unconfirmed', fromLog), { what: 'the buy deciding its send', maxSteps: 20_000 });
    if (!run.done()) return 'settled';
    expect(run.value()).toBeInstanceOf(Error);
    return 'thrown';
}

describe('AUD-TX-072: an error after which the node may hold the transaction is taken for a refusal', () => {
    const refusals: Array<{ name: string; fate: SendFate }> = [
        { name: 'insufficient funds', fate: nodeError('insufficient funds for gas * price + value') },
        { name: 'nonce too low', fate: nodeError('nonce too low: next nonce 5, tx nonce 4') },
        { name: 'replacement underpriced', fate: nodeError('replacement transaction underpriced') },
        { name: 'underpriced', fate: nodeError('transaction underpriced: tip needed 1, tip permitted 0') },
        { name: 'intrinsic gas', fate: nodeError('intrinsic gas too low: gas 1, minimum needed 21000') },
        { name: 'unknown type', fate: nodeError('unknown transaction type') },
        { name: 'rejected by the node (-32003)', fate: nodeError('max fee per gas less than block base fee', -32003) },
        { name: 'legacy transaction not replay protected', fate: nodeError('only replay-protected (EIP-155) transactions allowed over RPC') },
        { name: 'method not served', fate: nodeError('the method eth_sendRawTransaction does not exist/is not available', -32601) },
    ];
    it.for(refusals)('refused, thrown: $name', { timeout: 60_000 }, async ({ fate }) => {
        expect(await firstSendSeenAs(fate)).toBe('thrown');
    });

    const settledToday: Array<{ name: string; fate: SendFate }> = [
        { name: 'already known', fate: nodeError('already known') },
        { name: 'a 502', fate: { taken: true, lost: '502' } },
    ];
    it.for(settledToday)('may have landed, settled with the lock held: $name', { timeout: 60_000 }, async ({ fate }) => {
        expect(await firstSendSeenAs(fate)).toBe('settled');
    });

    const thrownToday: Array<{ name: string; fate: SendFate }> = [
        { name: 'AlreadyKnown', fate: nodeError('AlreadyKnown', -32010) },
        { name: 'already imported', fate: nodeError('Transaction with the same hash was already imported.', -32010) },
        { name: 'internal error by code', fate: nodeError('something went wrong', -32603) },
        { name: 'internal error by text', fate: nodeError('Internal error') },
        { name: 'deadline exceeded', fate: nodeError('context deadline exceeded') },
        { name: 'upstream timeout', fate: nodeError('upstream request timeout') },
        { name: 'request limit', fate: nodeError('daily request count exceeded', -32005) },
        { name: 'socket reset after the node took it', fate: { taken: true, lost: 'reset' } },
        { name: 'socket reset before', fate: { taken: false, lost: 'reset' } },
        { name: 'the send missing from the batch answer', fate: { taken: true, lost: 'missing' } },
        { name: 'a 200 that is not JSON', fate: { taken: true, lost: 'not-json' } },
    ];
    it.for(thrownToday)('may have landed, thrown as a refusal: $name', { timeout: 60_000 }, async ({ fate }, ctx) => {
        const seen = await firstSendSeenAs(fate);
        knownBug(ctx, 'AUD-TX-072', {
            claim: 'unproven-failure-thrown-as-refusal',
            correct: { thrownAsRefusal: false },
            observed: { thrownAsRefusal: true },
            actual: { thrownAsRefusal: seen === 'thrown' },
            expectedPlain: 'An answer that does not prove the node refused the transaction is settled with the wallet lock held, since it may have landed',
            actualPlain: "broadcastMayHaveLanded lists only TIMEOUT, NETWORK_ERROR, SERVER_ERROR and 'already known': the buy throws this answer as a refusal",
        });
    });

    it('Base buy: the socket is reset after the node took it; the lock is released while the buy can still land', { timeout: 120_000 }, async (ctx) => {
        const sc = await baseWorld();
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: true, lost: 'reset' } : 'pass'));
        const run = await passthroughBuy(sc);
        await stepUntilTrue(() => sends.length > 0, { what: 'the buy reaching the node', maxSteps: 20_000 });
        const probe = await probeWalletLock(sc);
        await stepFor(10_000, 50);
        const { hash } = must(sends[0], 'the first send');
        const nonce = sc.node.minedCount(sc.wallet.address);
        expect(sc.node.statusOf(hash)).toBe('accepted');
        knownBug(ctx, 'AUD-TX-072', {
            claim: 'socket-reset-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, buyThrew: false },
            observed: { lockReleasedWhileNonceOpen: true, buyThrew: true },
            actual: { lockReleasedWhileNonceOpen: probe.started() && probe.minedAtStart() === nonce, buyThrew: run.value() instanceof Error },
            expectedPlain: 'A buy whose broadcast lost its answer after the node took it is settled with the wallet lock held until it mined',
            actualPlain: 'The raw socket error is taken for a refusal: the buy throws and the next op of the wallet gets the lock while the buy is in the pool',
        });
    });

    it(
        'Base buy: the block number read beside an accepted send fails; the lock is released while the buy can still land',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await baseWorld();
            const sends = answerSends(sc, () => 'pass');
            const blockRead = sc.node.failNext('eth_blockNumber', { error: { code: -32000, message: 'header not found' }, after: () => sends.length > 0 });
            const run = await passthroughBuy(sc);
            await stepUntilTrue(() => sends.length > 0, { what: 'the buy reaching the node', maxSteps: 20_000 });
            const probe = await probeWalletLock(sc);
            await stepFor(10_000, 50);
            const { hash } = must(sends[0], 'the first send');
            const nonce = sc.node.minedCount(sc.wallet.address);
            expect({ fired: blockRead.fired, status: sc.node.statusOf(hash) }).toEqual({ fired: 1, status: 'accepted' });
            knownBug(ctx, 'AUD-TX-072', {
                claim: 'block-number-failure-releases-lock',
                correct: { lockReleasedWhileNonceOpen: false, buyThrew: false },
                observed: { lockReleasedWhileNonceOpen: true, buyThrew: true },
                actual: { lockReleasedWhileNonceOpen: probe.started() && probe.minedAtStart() === nonce, buyThrew: run.value() instanceof Error },
                expectedPlain: 'A failed eth_blockNumber read beside the send says nothing about the send: the buy is settled with the wallet lock held',
                actualPlain:
                    "The read's error hides the send's answer and is taken for a refusal: the buy throws and the next op gets the lock while the buy is in the pool",
            });
        },
    );

    it(
        'V2 fallback sell: the socket is reset after the node took it; the lock is released while the sell can still land',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0' } });
            const { tradeId } = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: true, lost: 'reset' } : 'pass'));
            let value: unknown;
            const sellDone = sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'AUD-TX-072')
                .then((v) => (value = v));
            await stepUntilTrue(() => sends.length > 0, { what: 'the sell reaching the node', maxSteps: 20_000 });
            await stepFor(100, 50);
            const probe = await probeWalletLock(sc);
            await stepFor(20_000, 50);
            const nonce = sc.node.minedCount(sc.wallet.address);
            expect(sc.node.statusOf(must(sends[0], 'sends[0]').hash)).toBe('accepted');
            knownBug(ctx, 'AUD-TX-072', {
                claim: 'fallback-sell-socket-reset-releases-lock',
                correct: { lockReleasedWhileNonceOpen: false, sellSucceeded: true },
                observed: { lockReleasedWhileNonceOpen: true, sellSucceeded: false },
                actual: { lockReleasedWhileNonceOpen: probe.started() && probe.minedAtStart() === nonce, sellSucceeded: value === true },
                expectedPlain:
                    'A fallback sell whose broadcast lost its answer after the node took it is settled with the wallet lock held, and the exit ends sold',
                actualPlain:
                    'Every broadcast error of the fallback sell is a refusal: the exit fails and the next op of the wallet gets the lock while the sell is in the pool',
            });
            await stepUntil(sellDone, { maxSteps: 1_000 });
        },
    );

    it('a clear refusal is thrown, nothing is sent again and the next op gets the lock at once', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const sends = answerSends(sc, () => nodeError('insufficient funds for gas * price + value'));
        const run = await broadcastAndSettle(sc, { maxFee: 30n, tip: 2n });
        const probe = await probeWalletLock(sc);
        await blocksUntil(sc, () => run.done() && probe.started(), 2_000);
        expect(String(run.value())).toContain('insufficient funds');
        expect(probe.started()).toBe(true);
        await stepFor(10_000, 50);
        expect(sends).toHaveLength(1);
    });
});
