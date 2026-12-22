// test/realpath/triage/AUD-TX-071.test.ts
// Phase 27 (operator ruling D-56, card OD-91): AUD-TX-071, the gap AUD-TX-070 left open. An approval sent through
// ethers' token.approve(...) is signed and broadcast in one call, so when that broadcast gets no answer its error leaves
// the locked body before the settle, and the wallet lock is released while the approval may still land (D-04).
//
// The five sends: the reset to 0 and the approval of approveFallbackV2 (src/exit/publicFallbackV2.steps.ts) and of
// approveFallbackV3 (src/exit/publicFallbackV3.steps.ts), and the public approval of approvePrivatelyLocked
// (src/submission/privateApproval.ts), which runs only on a chain whose strategy is passthrough: Base here, on the
// harness. The bot's boot refuses those chains, and no chain it accepts reaches that send.
//
// The fix of cd3a2ceb was undone by the operator's ruling D-62 (2026-12-20): Phase 29 fixes it, before any live start.
// So the timeout cases are knownBug proofs of today's behavior again (D-43 convention); a fix turns them red.
//
// Each case runs the bot's own exit (executeFullSell, no private attempt budget) or approvePrivately, with a second op of
// the wallet queued on the same lock (probeWalletLock):
//   - broadcast times out: the approval's eth_sendRawTransaction is parked at the node past RPC_TIMEOUT_MS (15 s), then
//     accepted, and mined 20 s later. Correct: the lock is kept until then and the op goes on to its end. Today: the op
//     fails at the timeout and the next op gets the lock while the approval's nonce is open.
//   - refused: the node answers with a refusal. Correct, and so today: the op fails and the next op gets the lock.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own answers.

import { describe, expect, it } from 'vitest';
import { Interface, MaxUint256, getAddress } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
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

/** The wallet's public transactions from submission `from` on, and the amounts of those that are approvals of the token. */
function walletPublic(sc: Scenario, from: number): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w);
}
function approvalAmounts(sc: Scenario, from: number): bigint[] {
    return walletPublic(sc, from)
        .filter((s) => s.tx.to && getAddress(s.tx.to) === getAddress(sc.token) && s.tx.data.startsWith(APPROVE))
        .map((s) => ERC20.decodeFunctionData('approve', s.tx.data)[1] as bigint);
}

interface World {
    sc: Scenario;
    from: number;
    fromLog: number;
    bought: bigint;
    start: () => Op;
}

/**
 * A real ETH position whose exit goes straight to the public fallback. The token's allowance is in place for the exit's
 * own approval step, then `atFallback(bought)` once the fallback starts, moved by every approval the wallet mines.
 */
async function fallbackWorld(dexType: 'v2' | 'v3', atFallback: (bought: bigint) => bigint): Promise<World> {
    const sc = await createScenario({ chain: 'eth', dexType, overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0' } });
    const { tradeId, bought } = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const from = sc.node.submitted.length;
    const fromLog = recordedLogs().length;
    sc.node.setRead(sc.token, 'allowance(address,address)', () => {
        if (!opLogged('exit.fallback.public.submit', fromLog)) return encodeResult(['uint256'], [MaxUint256]);
        const mined = walletPublic(sc, from).filter((s) => s.status === 'mined' && s.tx.data.startsWith(APPROVE));
        const last = mined.at(-1);
        return encodeResult(['uint256'], [last ? (ERC20.decodeFunctionData('approve', last.tx.data)[1] as bigint) : atFallback(bought)]);
    });
    const start = (): Op =>
        background(sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'AUD-TX-071'));
    return { sc, from, fromLog, bought, start };
}

/** A direct approval that does not estimate over the short allowance, so the fallback resets to 0 first. */
function needsReset(w: World): void {
    w.sc.node.failNext('eth_estimateGas', { to: w.sc.token, after: () => opLogged('exit.fallback.public.submit', w.fromLog) });
}

/** approvePrivately on Base (the passthrough strategy): the approval is a public send settled there. */
async function baseWorld(): Promise<World> {
    const sc = await createScenario({ chain: 'base', dexType: 'v2' });
    const { approvePrivately } = await import('../../../src/submission/privateApproval.ts');
    const bought = 1_000_000n;
    const spender = sc.dex.routerAddress;
    const start = (): Op => background(approvePrivately(sc.ctx, sc.token, spender, bought, 'sell', { currentAllowance: 0n, caller: 'AUD-TX-071' }));
    return { sc, from: sc.node.submitted.length, fromLog: recordedLogs().length, bought, start };
}

/**
 * Park the op's first broadcast past the RPC timeout, accept it, mine it 20 s later, then mine what follows. Returns whether
 * the second op of the wallet got the lock while that approval could still land.
 */
async function timedOutThenMined(w: World): Promise<{ op: Op; sent: Submitted; lockReleasedWhileNonceOpen: boolean }> {
    const { sc, from } = w;
    const send = sc.node.hold('eth_sendRawTransaction');
    const op = w.start();
    await stepUntilTrue(() => send.parkedNow === 1, { what: 'the approval broadcast reaching the node', maxSteps: 20_000 });
    const probe = await probeWalletLock(sc);
    await stepFor(PAST_RPC_TIMEOUT_MS, 50);
    send.release();
    await stepUntilTrue(() => walletPublic(sc, from).length >= 1, { what: 'the node accepting the approval', maxSteps: 2_000 });
    const sent = must(walletPublic(sc, from)[0], 'sent');
    await stepFor(20_000, 50);
    const lockReleasedWhileNonceOpen = probe.started() && probe.minedAtStart() === sent.tx.nonce;
    sc.node.mine({ include: [sent.hash] });
    const end = Date.now() + 120_000;
    let next = Date.now() + 12_000;
    while (!(op.done() && probe.started()) && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() < next) continue;
        sc.node.mine({
            include: walletPublic(sc, from)
                .filter((s) => s.status === 'accepted')
                .map((s) => s.hash),
        });
        next = Date.now() + 12_000;
    }
    expect(op.done()).toBe(true);
    return { op, sent, lockReleasedWhileNonceOpen };
}

describe('AUD-TX-071: an approval whose broadcast got no answer settles with the wallet lock held (OD-91)', () => {
    it.for(['v2', 'v3'] as const)('%s fallback approval: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (dexType, ctx) => {
        const w = await fallbackWorld(dexType, () => 0n);
        const { op, lockReleasedWhileNonceOpen } = await timedOutThenMined(w);
        expect(approvalAmounts(w.sc, w.from)[0]).toBe(w.bought);
        knownBug(ctx, 'AUD-TX-071', {
            claim: 'fallback-approval-timeout-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, sellSucceeded: true },
            observed: { lockReleasedWhileNonceOpen: true, sellSucceeded: false },
            actual: { lockReleasedWhileNonceOpen, sellSucceeded: op.value() === true },
            expectedPlain:
                'A fallback approval whose broadcast timed out may have been accepted, so it is settled with the wallet lock held, and the exit goes on to its sell',
            actualPlain:
                "token.approve's timeout leaves the locked body before the settle: the exit fails and the next op of the wallet gets the lock while the approval can still land",
        });
    });

    it.for(['v2', 'v3'] as const)('%s fallback reset to 0: the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (dexType, ctx) => {
        const w = await fallbackWorld(dexType, (bought) => bought / 3n);
        needsReset(w);
        const { op, lockReleasedWhileNonceOpen } = await timedOutThenMined(w);
        expect(approvalAmounts(w.sc, w.from)[0]).toBe(0n);
        knownBug(ctx, 'AUD-TX-071', {
            claim: 'fallback-reset-timeout-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, sellSucceeded: true },
            observed: { lockReleasedWhileNonceOpen: true, sellSucceeded: false },
            actual: { lockReleasedWhileNonceOpen, sellSucceeded: op.value() === true },
            expectedPlain:
                'A reset of the allowance to 0 whose broadcast timed out may have been accepted, so it is settled with the wallet lock held, and the exit goes on to its approval and sell',
            actualPlain:
                "token.approve's timeout leaves the locked body before the settle: the exit fails and the next op of the wallet gets the lock while the reset can still land",
        });
    });

    it('public approval of approvePrivately (Base): the broadcast times out, then is accepted and mined', { timeout: 120_000 }, async (ctx) => {
        const w = await baseWorld();
        const { op, sent, lockReleasedWhileNonceOpen } = await timedOutThenMined(w);
        expect(approvalAmounts(w.sc, w.from)[0]).toBe(w.bought);
        const v = op.value() as { kind?: unknown; hash?: unknown } | null;
        knownBug(ctx, 'AUD-TX-071', {
            claim: 'public-approval-timeout-releases-lock',
            correct: { lockReleasedWhileNonceOpen: false, approvedUnderItsHash: true },
            observed: { lockReleasedWhileNonceOpen: true, approvedUnderItsHash: false },
            actual: { lockReleasedWhileNonceOpen, approvedUnderItsHash: v?.kind === 'approved' && v.hash === sent.hash },
            expectedPlain:
                'A public approval whose broadcast timed out may have been accepted, so it is settled with the wallet lock held, and approvePrivately returns it approved when it mines',
            actualPlain:
                "erc20.approve's timeout leaves the locked body before the settle: approvePrivately fails and the next op of the wallet gets the lock while the approval can still land",
        });
    });

    const refusedCases: Array<[string, () => Promise<World>]> = [
        ['v2 fallback approval', () => fallbackWorld('v2', () => 0n)],
        ['v3 fallback approval', () => fallbackWorld('v3', () => 0n)],
        ['public approval of approvePrivately (Base)', baseWorld],
    ];
    it.each(refusedCases)('%s: the node refuses it; the op fails and the lock is free', { timeout: 120_000 }, async (_name, make) => {
        const w = await make();
        w.sc.node.failNext('eth_sendRawTransaction', { error: REFUSED });
        const op = w.start();
        await stepUntilTrue(op.done, { what: 'the refused op ending', maxSteps: 1_000 });
        if (op.value() instanceof Error) expect(String(op.value())).toContain('insufficient funds');
        else expect(op.value()).toBe(false);
        expect(walletPublic(w.sc, w.from)).toEqual([]);
        const probe = await probeWalletLock(w.sc);
        await stepUntilTrue(() => probe.started(), { what: 'the next op getting the lock', maxSteps: 100 });
    });
});
