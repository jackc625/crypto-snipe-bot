// test/realpath/triage/AUD-TX-070.test.ts
// Phase 27 code review WR-03 (operator ruling D-53, card OD-89): AUD-TX-070. The V2 and V3 public fallback sells and the
// deliberate public buy release the wallet lock when their broadcast gets no answer, although the node may have accepted
// the transaction. D-04: the op keeps the lock until the nonce is confirmed used or replaced. AUD-TX-039 fixed the same
// fault in the passthrough and bloXroute strategies only.
//
// The sites: the broadcastTransaction call of swapFallbackV2 (src/exit/publicFallbackV2.steps.ts), swapFallbackV3
// (src/exit/publicFallbackV3.steps.ts) and signPublicLeg (src/execution/deliberateBuy.steps.publicleg.ts): its error
// leaves the locked body before the settle runs.
//
// Each case runs the bot's own exit (executeFullSell, no private attempt budget) or deliberate buy on the real-path
// harness, with a second op of the wallet queued on the same lock (probeWalletLock, which signs nothing and records the
// wallet's mined count when it starts):
//   - broadcast times out: eth_sendRawTransaction is parked at the node past RPC_TIMEOUT_MS (15 s), then accepted, and
//     mined 20 s later. Correct: the lock is kept until then, and the sell or buy ends landed under its own hash.
//   - gateway error (V2 sell): the broadcast is answered with a 502 and never reaches the node. Correct: the lock is
//     kept, the settle sends the same signed sell again at its next check (AUD-TX-073), and it lands.
//   - refused: the node answers the broadcast with a refusal. Correct, and so today: the op fails at once, and the next
//     op gets the lock.
// The first two kinds fail before the behavior(27-findings) fix (the probe starts while the nonce is open).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own answers.

import { describe, expect, it } from 'vitest';
import { MaxUint256, parseEther } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { exitStatusOf, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil, probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';

const PAST_RPC_TIMEOUT_MS = 16_000;
const REFUSED = { code: -32000, message: 'insufficient funds for gas * price + value' };

interface Op {
    done(): boolean;
    value(): unknown;
}

function background(p: Promise<unknown>): Op {
    let done = false;
    let value: unknown;
    const settle = (v: unknown): void => {
        done = true;
        value = v;
    };
    p.then(settle, settle);
    return { done: () => done, value: () => value };
}

/** A real ETH position whose exit goes straight to the public fallback and needs no approval; its poll is stopped. */
async function heldWorld(dexType: 'v2' | 'v3'): Promise<{ sc: Scenario; tradeId: number; sell: () => Op }> {
    const sc = await createScenario({ chain: 'eth', dexType, overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0' } });
    const { tradeId } = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    const sell = (): Op =>
        background(sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'AUD-TX-070'));
    return { sc, tradeId, sell };
}

/** A deliberate buy whose one private attempt misses, so its public leg follows. */
async function deliberateWorld(): Promise<{ sc: Scenario<'v2'>; buy: () => Op }> {
    const sc = (await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' },
    })) as Scenario<'v2'>;
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return { sc, buy: () => background(sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex)) };
}

function walletPublic(sc: Scenario, from: number): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w);
}

/**
 * The op's broadcast is parked past the RPC timeout, then accepted; 20 s later it is mined. Asserts that the probe waited
 * for that, and returns the mined transaction.
 */
async function timedOutThenMined(sc: Scenario, start: () => Op, miss: boolean): Promise<{ op: Op; sent: Submitted }> {
    const { node } = sc;
    const from = node.submitted.length;
    const send = node.hold('eth_sendRawTransaction');
    const op = start();
    const parked = (): boolean => send.parkedNow === 1;
    if (miss) await missBundlesUntil(sc, { until: parked, what: 'the public broadcast reaching the node', maxVirtualMs: 300_000 });
    else await stepUntilTrue(parked, { what: 'the public broadcast reaching the node', maxSteps: 20_000 });
    const probe = await probeWalletLock(sc);
    await stepFor(PAST_RPC_TIMEOUT_MS, 50);
    send.release();
    await stepUntilTrue(() => walletPublic(sc, from).length === 1, { what: 'the node accepting the transaction', maxSteps: 2_000 });
    const sent = walletPublic(sc, from)[0];
    await stepFor(20_000, 50);
    const startedWhileOpen = probe.started();
    node.mine({ include: [sent.hash] });
    const end = Date.now() + 60_000;
    while (!(op.done() && probe.started()) && Date.now() < end) await stepFor(250, 50);

    expect({ lockReleasedWhileNonceOpen: startedWhileOpen, probeStartedAfterMined: (probe.minedAtStart() ?? -1) > sent.tx.nonce }).toEqual({
        lockReleasedWhileNonceOpen: false,
        probeStartedAfterMined: true,
    });
    expect(op.done()).toBe(true);
    expect(walletPublic(sc, from)).toHaveLength(1);
    return { op, sent };
}

describe('AUD-TX-070: a public send whose broadcast got no answer settles with the wallet lock held (OD-89)', () => {
    it.each(['v2', 'v3'] as const)('%s fallback sell: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (dexType) => {
        const { sc, tradeId, sell } = await heldWorld(dexType);
        const fromLog = recordedLogs().length;
        const { op, sent } = await timedOutThenMined(sc, sell, false);
        expect(op.value()).toBe(true);
        expect(opEntries('exit.fallback.public.unconfirmed', fromLog)).toEqual([expect.objectContaining({ signedTxHash: sent.hash, nonce: sent.tx.nonce })]);
        expect(opEntries('exit.fallback.public.mined', fromLog)).toEqual([expect.objectContaining({ txHash: sent.hash })]);
        expect(buyRow(sc)?.status).toBe('sold');
        expect(exitStatusOf(sc, tradeId)?.exit_failure_count ?? 0).toBe(0);
    });

    it('deliberate public buy: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async () => {
        const { sc, buy } = await deliberateWorld();
        const fromLog = recordedLogs().length;
        const { op, sent } = await timedOutThenMined(sc, buy, true);
        expect(op.value()).toBe(sent.hash);
        expect(opEntries('buy.fallback.public.unconfirmed', fromLog)).toEqual([expect.objectContaining({ signedTxHash: sent.hash, nonce: sent.tx.nonce })]);
        expect(sc.graph.db.prepare("SELECT tx_hash, status FROM trades WHERE action = 'buy'").all()).toEqual([{ tx_hash: sent.hash, status: 'pending' }]);
        await waitAntiRugArmed(sc);
    });

    it('v2 fallback sell: a 502 from the gateway, the node never got it; the settle resends it on its nonce', { timeout: 120_000 }, async () => {
        const { sc, sell } = await heldWorld('v2');
        const from = sc.node.submitted.length;
        const nonce = sc.node.minedCount(sc.wallet.address);
        sc.node.failNext('eth_sendRawTransaction', { http: { status: 502, body: '<html>502 Bad Gateway</html>' } });
        const op = sell();
        await stepFor(5_000, 50);
        const probe = await probeWalletLock(sc);
        await stepFor(10_000, 50);
        expect({ probeStarted: probe.started(), ended: op.done() }).toEqual({ probeStarted: false, ended: false });
        await stepUntilTrue(() => walletPublic(sc, from).length === 1, { what: 'the sell resent on its nonce', maxSteps: 20_000 });
        const resent = walletPublic(sc, from)[0];
        expect(resent.tx.nonce).toBe(nonce);
        sc.node.mine({ include: [resent.hash] });
        await stepUntilTrue(() => op.done() && probe.started(), { what: 'the exit ending', maxSteps: 20_000 });
        expect(op.value()).toBe(true);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it.each(['v2', 'v3'] as const)('%s fallback sell: the node refuses it; the exit fails and the lock is free', { timeout: 120_000 }, async (dexType) => {
        const { sc, sell } = await heldWorld(dexType);
        const from = sc.node.submitted.length;
        const fromLog = recordedLogs().length;
        sc.node.failNext('eth_sendRawTransaction', { error: REFUSED });
        const op = sell();
        await stepUntilTrue(op.done, { what: 'the refused exit ending', maxSteps: 1_000 });
        expect(op.value()).toBe(false);
        expect(opEntries('exit.fallback.public.unconfirmed', fromLog)).toEqual([]);
        expect(walletPublic(sc, from)).toEqual([]);
        expect(buyRow(sc)?.status).toBe('pending');
        const probe = await probeWalletLock(sc);
        await stepUntilTrue(probe.started, { what: 'the next op getting the lock', maxSteps: 100 });
    });

    it('deliberate public buy: the node refuses it; the buy throws the refusal and the lock is free', { timeout: 120_000 }, async () => {
        const { sc, buy } = await deliberateWorld();
        const fromLog = recordedLogs().length;
        const refusal = sc.node.failNext('eth_sendRawTransaction', { error: REFUSED });
        const op = buy();
        await missBundlesUntil(sc, { until: () => refusal.fired === 1, what: 'the refused public broadcast', maxVirtualMs: 300_000 });
        const probe = await probeWalletLock(sc);
        await stepUntilTrue(probe.started, { what: 'the next op getting the lock', maxSteps: 100 });
        await missBundlesUntil(sc, { until: op.done, what: 'the deliberate buy ending', maxVirtualMs: 300_000 });
        expect(String(op.value())).toContain('insufficient funds');
        expect(opEntries('buy.fallback.public.unconfirmed', fromLog)).toEqual([]);
        expect(walletPublic(sc, 0)).toEqual([]);
        expect(buyRow(sc)).toBeUndefined();
    });
});
