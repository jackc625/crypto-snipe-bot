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
// The fix of 909ebf2d was undone by the operator's ruling D-62 (2026-12-20): Phase 29 fixes it, before any live start.
// So the timeout cases are knownBug proofs of today's behavior again (D-43 convention); a fix turns them red.
//
// Each case runs the bot's own exit (executeFullSell, no private attempt budget) or deliberate buy on the real-path
// harness, with a second op of the wallet queued on the same lock (probeWalletLock, which signs nothing and records the
// wallet's mined count when it starts):
//   - broadcast times out: eth_sendRawTransaction is parked at the node past RPC_TIMEOUT_MS (15 s), then accepted, and
//     mined 20 s later. Correct: the lock is kept until then, and the sell or buy ends landed under its own hash. Today:
//     the op fails at the timeout and the next op gets the lock while the transaction can still land.
//   - refused: the node answers the broadcast with a refusal. Correct, and so today: the op fails at once, and the next
//     op gets the lock.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own answers.

import { describe, expect, it } from 'vitest';
import { MaxUint256, parseEther } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil, probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const PAST_RPC_TIMEOUT_MS = 16_000;
const REFUSED = { code: -32000, message: 'insufficient funds for gas * price + value' };

interface Op {
    done: () => boolean;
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
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' },
    });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    return { sc, buy: () => background(sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex)) };
}

function walletPublic(sc: Scenario, from: number): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w);
}

/**
 * The op's broadcast is parked past the RPC timeout, then accepted; 20 s later it is mined. Returns what the second op of
 * the wallet saw: whether it got the lock while that transaction could still land.
 */
async function timedOutThenMined(sc: Scenario, start: () => Op, miss: boolean): Promise<{ op: Op; sent: Submitted; lockReleasedWhileNonceOpen: boolean }> {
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
    await stepUntilTrue(() => walletPublic(sc, from).length >= 1, { what: 'the node accepting the transaction', maxSteps: 2_000 });
    const sent = must(walletPublic(sc, from)[0], 'sent');
    await stepFor(20_000, 50);
    const lockReleasedWhileNonceOpen = probe.started() && probe.minedAtStart() === sent.tx.nonce;
    node.mine({ include: [sent.hash] });
    const end = Date.now() + 60_000;
    while (!(op.done() && probe.started()) && Date.now() < end) await stepFor(250, 50);
    expect(op.done()).toBe(true);
    return { op, sent, lockReleasedWhileNonceOpen };
}

describe('AUD-TX-070: a public send whose broadcast got no answer settles with the wallet lock held (OD-89)', () => {
    it.for(['v2', 'v3'] as const)('%s fallback sell: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (dexType, ctx) => {
        const { sc, sell } = await heldWorld(dexType);
        const { op, lockReleasedWhileNonceOpen } = await timedOutThenMined(sc, sell, false);
        knownBug(ctx, 'AUD-TX-070', {
            claim: 'fallback-sell-timeout-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, sellSucceeded: true },
            observed: { lockReleasedWhileNonceOpen: true, sellSucceeded: false },
            actual: { lockReleasedWhileNonceOpen, sellSucceeded: op.value() === true },
            expectedPlain:
                'A fallback sell whose broadcast timed out may have been accepted, so it is settled with the wallet lock held, and the exit ends sold when it mines',
            actualPlain:
                "The broadcast's timeout leaves the locked body before the settle: the exit fails and the next op of the wallet gets the lock while the sell can still land",
        });
    });

    it('deliberate public buy: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (ctx) => {
        const { sc, buy } = await deliberateWorld();
        const { op, sent, lockReleasedWhileNonceOpen } = await timedOutThenMined(sc, buy, true);
        knownBug(ctx, 'AUD-TX-070', {
            claim: 'deliberate-public-buy-timeout-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, buyReturnedItsHash: true },
            observed: { lockReleasedWhileNonceOpen: true, buyReturnedItsHash: false },
            actual: { lockReleasedWhileNonceOpen, buyReturnedItsHash: op.value() === sent.hash },
            expectedPlain:
                'A deliberate public buy whose broadcast timed out may have been accepted, so it is settled with the wallet lock held, and the buy returns its hash when it mines',
            actualPlain:
                "The broadcast's timeout leaves the locked body before the settle: the buy throws and the next op of the wallet gets the lock while the buy can still land",
        });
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
        await stepUntilTrue(() => probe.started(), { what: 'the next op getting the lock', maxSteps: 100 });
    });

    it('deliberate public buy: the node refuses it; the buy throws the refusal and the lock is free', { timeout: 120_000 }, async () => {
        const { sc, buy } = await deliberateWorld();
        const fromLog = recordedLogs().length;
        const refusal = sc.node.failNext('eth_sendRawTransaction', { error: REFUSED });
        const op = buy();
        await missBundlesUntil(sc, { until: () => refusal.fired === 1, what: 'the refused public broadcast', maxVirtualMs: 300_000 });
        const probe = await probeWalletLock(sc);
        await stepUntilTrue(() => probe.started(), { what: 'the next op getting the lock', maxSteps: 100 });
        await missBundlesUntil(sc, { until: op.done, what: 'the deliberate buy ending', maxVirtualMs: 300_000 });
        expect(String(op.value())).toContain('insufficient funds');
        expect(opEntries('buy.fallback.public.unconfirmed', fromLog)).toEqual([]);
        expect(walletPublic(sc, 0)).toEqual([]);
        expect(buyRow(sc)).toBeUndefined();
    });
});
