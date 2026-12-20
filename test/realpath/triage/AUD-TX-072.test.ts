// test/realpath/triage/AUD-TX-072.test.ts
// Phase 27 re-review (operator ruling D-58, card OD-93): AUD-TX-072. The shared broadcast rule
// (src/submission/broadcastSigned.ts) took every error it did not list for a refusal, so the wallet lock was released, and
// passthrough withdrew a takeover's hash, after errors that leave the transaction possibly accepted: a raw socket error
// (ECONNRESET, which ethers' geturl passes on unchanged), any failure of the eth_blockNumber read broadcastTransaction makes
// beside the send, a batch answer without the send's entry, a 200 that is not JSON, and a node's "internal error".
//
// Correct: only a proven refusal of eth_sendRawTransaction is thrown. The first cases give broadcastSigned each shape through
// ethers' own transport and error code, on the scenario's own provider. The last ones are whole ops inside the real wallet
// lock, a second op queued behind them: the V2 fallback sell and a settle whose answer is lost although the node took the
// transaction keep the lock until it mined, and a refused send frees it at once.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything (fixtures/AUD-TX-072-sends.ts).

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow } from './fixtures/AUD-EXIT-002-position.ts';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { answerSends, blocksUntil, broadcastAndSettle, GWEI, type SendFate } from './fixtures/AUD-TX-072-sends.ts';

const nodeError = (message: string, code = -32000): SendFate => ({ error: { code, message } });

/** Sign a transfer and give it to broadcastSigned; what came back, or the error it threw. */
async function broadcastOnce(sc: Scenario): Promise<{ sentHash: string | null; signedHash: string; thrown: unknown }> {
    const { broadcastSigned } = await import('../../../src/submission/broadcastSigned.ts');
    const { keccak256 } = await import('ethers');
    const raw = await sc.ctx.wallet.signTransaction({
        type: 2,
        chainId: sc.ctx.chain.chainId,
        nonce: sc.node.minedCount(sc.wallet.address),
        to: labelAddress('aud-tx-072.once'),
        value: 1n,
        gasLimit: 21_000n,
        maxFeePerGas: 30n * GWEI,
        maxPriorityFeePerGas: 2n * GWEI,
    });
    const outcome = await stepUntil(
        broadcastSigned(sc.ctx.httpProvider, raw, () => undefined).then(
            (sent) => ({ sentHash: sent.hash, thrown: undefined as unknown }),
            (thrown: unknown) => ({ sentHash: null, thrown }),
        ),
    );
    return { ...outcome, signedHash: keccak256(raw) };
}

describe('AUD-TX-072: only a proven refusal of the send releases the wallet lock (OD-93)', () => {
    const refusals: Array<[string, SendFate]> = [
        ['insufficient funds', nodeError('insufficient funds for gas * price + value')],
        ['nonce too low', nodeError('nonce too low: next nonce 5, tx nonce 4')],
        ['replacement underpriced', nodeError('replacement transaction underpriced')],
        ['underpriced', nodeError('transaction underpriced: tip needed 1, tip permitted 0')],
        ['intrinsic gas', nodeError('intrinsic gas too low: gas 1, minimum needed 21000')],
        ['unknown type', nodeError('unknown transaction type')],
        ['rejected by the node (-32003)', nodeError('max fee per gas less than block base fee', -32003)],
        ['legacy transaction not replay protected', nodeError('only replay-protected (EIP-155) transactions allowed over RPC')],
        ['method not served', nodeError('the method eth_sendRawTransaction does not exist/is not available', -32601)],
    ];
    it.each(refusals)('refused, thrown: %s', { timeout: 60_000 }, async (_name, fate) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        answerSends(sc, () => fate);
        const r = await broadcastOnce(sc);
        expect(r.sentHash).toBeNull();
        expect(r.thrown).toBeInstanceOf(Error);
    });

    const unproven: Array<[string, SendFate]> = [
        ['already known', nodeError('already known')],
        ['AlreadyKnown', nodeError('AlreadyKnown', -32010)],
        ['already imported', nodeError('Transaction with the same hash was already imported.', -32010)],
        ['internal error by code', nodeError('something went wrong', -32603)],
        ['internal error by text', nodeError('Internal error')],
        ['deadline exceeded', nodeError('context deadline exceeded')],
        ['upstream timeout', nodeError('upstream request timeout')],
        ['request limit', nodeError('daily request count exceeded', -32005)],
        ['socket reset after the node took it', { taken: true, lost: 'reset' }],
        ['socket reset before', { taken: false, lost: 'reset' }],
        ['the send missing from the batch answer', { taken: true, lost: 'missing' }],
        ['a 200 that is not JSON', { taken: true, lost: 'not-json' }],
        ['a 502', { taken: true, lost: '502' }],
    ];
    it.each(unproven)('may have landed, returned as sent: %s', { timeout: 60_000 }, async (_name, fate) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        answerSends(sc, () => fate);
        const r = await broadcastOnce(sc);
        expect({ thrown: r.thrown, sentHash: r.sentHash }).toEqual({ thrown: undefined, sentHash: r.signedHash });
    });

    it('may have landed, returned as sent: the block number read beside an accepted send fails', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await stepFor(300, 50); // past ethers' 250 ms request cache, so broadcastTransaction's own read reaches the node
        sc.node.failNext('eth_blockNumber', { error: { code: -32000, message: 'header not found' } });
        const r = await broadcastOnce(sc);
        expect({ thrown: r.thrown, sentHash: r.sentHash }).toEqual({ thrown: undefined, sentHash: r.signedHash });
        expect(sc.node.statusOf(r.signedHash)).toBe('accepted');
    });

    it('V2 fallback sell: the socket is reset after the node took it; the lock is kept until it mined and the sell lands', { timeout: 120_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0' } });
        const { tradeId } = await heldPosition(sc);
        sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
        sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? { taken: true, lost: 'reset' } : 'pass'));
        let value: unknown;
        sc.graph.exitEngine
            .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'AUD-TX-072')
            .then((v) => (value = v));
        await stepUntilTrue(() => sends.length > 0, { what: 'the sell reaching the node', maxSteps: 20_000 });
        await stepFor(100, 50);
        const probe = await probeWalletLock(sc);
        await stepFor(20_000, 50);
        expect({ lockReleasedWhileNonceOpen: probe.started(), ended: value }).toEqual({ lockReleasedWhileNonceOpen: false, ended: undefined });
        sc.node.mine({ include: [sends[0].hash] });
        await stepUntilTrue(() => value !== undefined && probe.started(), { what: 'the exit ending', maxSteps: 20_000 });
        expect(value).toBe(true);
        expect(buyRow(sc)?.status).toBe('sold');
    });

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
