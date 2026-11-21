// test/realpath/triage/AUD-TX-039.test.ts
// Phase 24 plan 24-26 Task 3 (AUD-TX-039, 24-REVIEW.md WR-24; D-04): the wallet lock is released while
// the last transaction of a send can still land at its nonce, so the wallet's next op signs on that same
// nonce. D-04: the op keeps the lock until the nonce is confirmed used or replaced.
//
// Two claims, each in its own test (one claim per it), both on the buy leg through the real strategy
// dispatch (src/utils/txManager.ts sendTxWithRetry, the call src/bot.ts submitBuyTx makes, with a
// write-ahead hook) under the graph's real withNonceLock, a second op of the wallet queued on the same
// lock behind it (probeWalletLock, which signs and sends nothing and records the wallet's mined count
// when it starts):
//   - passthrough-timeout-releases-lock-unsettled (Base, src/utils/mevStrategies/passthrough.ts): the
//     buy's broadcast (eth_sendRawTransaction) is parked at the node past RPC_TIMEOUT_MS (15 s), so the
//     provider gives up with a TIMEOUT; the node then accepts it (the call is released). It is kept out of
//     blocks for 20 s of fake time, then mined. Correct: the send settles the signed transaction (its hash
//     and nonce are known) and keeps the lock until it mined: the probe starts only after that, and the
//     send returns the mined hash.
//   - bloxroute-final-attempt-releases-lock-unsettled (BSC, src/utils/mevStrategies/bloxroute.ts with the
//     shared helper src/utils/mevStrategies/reconciliation.ts): every relayed attempt is accepted and none
//     is mined. Correct: after the last attempt the lock is kept until its nonce is decided, so the probe
//     never starts while that nonce is still open (watched for a bounded 6 minutes of fake time).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { Contract, ethers } from 'ethers';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock';
import { ROUTER_ABI } from '../../../src/utils/abis';

/** The snipe's V2 buy transaction builder for this scenario (60 s deadline). */
function buyBuilder(sc: Scenario<'v2'>): () => Promise<ethers.TransactionRequest> {
    const router = new Contract(sc.dex.routerAddress, ROUTER_ABI, sc.ctx.wallet);
    const amountIn = ethers.parseEther(sc.ctx.chain.snipeAmount);
    const deadline = Math.floor(Date.now() / 1000) + 60;
    return () =>
        sc.ctx.wallet.populateTransaction({
            to: sc.dex.routerAddress,
            data: router.interface.encodeFunctionData('swapExactETHForTokens', [0n, [sc.ctx.chain.wethAddress, sc.token], sc.ctx.wallet.address, deadline]),
            value: amountIn,
        });
}

/** The buy leg's strategy dispatch under the graph's own wallet nonce lock, with a write-ahead hook. */
async function lockedBuySend(sc: Scenario<'v2'>): Promise<{ done(): boolean; value(): unknown; signed: string[] }> {
    const { withNonceLock } = await import('../../../src/utils/nonceAuthority');
    const { sendTxWithRetry } = await import('../../../src/utils/txManager');
    const signed: string[] = [];
    let done = false;
    let value: unknown;
    withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => sendTxWithRetry(buyBuilder(sc), sc.ctx, undefined, undefined, undefined, undefined, { leg: 'buy', onSigned: (a) => signed.push(a.hash) }), { op: 'buy.snipe' }).then(
        (v) => {
            done = true;
            value = v;
        },
        (e) => {
            done = true;
            value = e;
        },
    );
    return { done: () => done, value: () => value, signed };
}

describe('AUD-TX-039: the lock is released while the last transaction can still land at its nonce', () => {
    it('passthrough-timeout-releases-lock-unsettled: a Base buy whose broadcast times out (then accepted) keeps the lock until it mined', { timeout: 120_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'base', dexType: 'v2' })) as Scenario<'v2'>;
        const { node } = sc;
        const send = node.hold('eth_sendRawTransaction');
        const buy = await lockedBuySend(sc);
        await stepUntilTrue(() => send.parkedNow === 1, { what: 'the buy broadcast reaching the node', maxSteps: 20_000 });
        const probe = await probeWalletLock(sc);
        // Past RPC_TIMEOUT_MS (15 s): the provider gives up; then the node accepts the parked broadcast.
        await stepFor(16_000, 50);
        send.release();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the node accepting the buy', maxSteps: 2_000 });
        const sent = node.submitted[0];
        await stepFor(20_000, 50);
        const probeBeforeMined = probe.started();
        const minedAtProbe = probe.minedAtStart();
        node.mine({ include: [sent.hash] });
        const end = Date.now() + 60_000;
        while (!(buy.done() && probe.started()) && Date.now() < end) {
            await stepFor(250, 50);
            if (!buy.done()) node.mine({ include: [] });
        }
        const v = buy.value();

        knownBug(ctx, 'AUD-TX-039', {
            claim: 'passthrough-timeout-releases-lock-unsettled',
            correct: { probeStartedWhileNonceOpen: false, sendReturnedMinedHash: true },
            observed: { probeStartedWhileNonceOpen: true, sendReturnedMinedHash: false },
            actual: {
                probeStartedWhileNonceOpen: probeBeforeMined && minedAtProbe === sent.tx.nonce,
                sendReturnedMinedHash: v === sent.hash,
            },
            expectedPlain: 'The timed-out broadcast is settled from its signed hash with the lock held: the next op of the wallet starts only after the buy mined, and the send returns the mined hash.',
            actualPlain: 'The TIMEOUT propagates before the settle: the lock is released while the accepted buy is still pending at its nonce, so the next op of the wallet starts on that nonce.',
        });
    });

    it('bloxroute-final-attempt-releases-lock-unsettled: a BSC buy whose relayed attempts are accepted and never mined keeps the lock after its last attempt while the nonce is open', { timeout: 300_000 }, async (ctx) => {
        const sc = (await createScenario({ chain: 'bsc', dexType: 'v2' })) as Scenario<'v2'>;
        const { node } = sc;
        const buy = await lockedBuySend(sc);
        await stepUntilTrue(() => node.submitted.length > 0, { what: 'the relay accepting the first attempt', maxSteps: 20_000 });
        const nonce = node.submitted[0].tx.nonce;
        const probe = await probeWalletLock(sc);
        const end = Date.now() + 6 * 60_000;
        let next = Date.now() + 3_000;
        while (!probe.started() && Date.now() < end) {
            await stepFor(250, 50);
            if (Date.now() >= next) {
                node.mine({ include: [] });
                next = Date.now() + 3_000;
            }
        }
        const relayed = node.submitted.filter((s) => s.route === 'bloxroute' && s.tx.nonce === nonce);

        knownBug(ctx, 'AUD-TX-039', {
            claim: 'bloxroute-final-attempt-releases-lock-unsettled',
            correct: { relayedAtNonce: true, probeStartedWhileNonceOpen: false },
            observed: { relayedAtNonce: true, probeStartedWhileNonceOpen: true },
            actual: {
                relayedAtNonce: relayed.length > 0 && relayed.every((s) => node.statusOf(s.hash) !== 'mined'),
                probeStartedWhileNonceOpen: probe.started() && probe.minedAtStart() === nonce,
            },
            expectedPlain: 'After the last relayed attempt the lock is kept until its nonce is decided (mined, replaced or used), so no other op of the wallet signs on that nonce.',
            actualPlain: 'After the last relayed attempt the helper throws and the lock is released while the relayed transactions can still land at the nonce: the next op of the wallet starts on it.',
        });
    });
});
