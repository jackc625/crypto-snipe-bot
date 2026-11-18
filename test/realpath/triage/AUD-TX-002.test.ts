// test/realpath/triage/AUD-TX-002.test.ts
// Phase 23 plan 23-09 Task 1 (AUDIT-02, AC-11, AC-12, SPEC nonce constraint): RC-10 (b), a wait()
// with no timeout runs inside the wallet's real withNonceLock, so a transaction that is never mined
// keeps the lock and every later buy and exit of that wallet waits behind it. One root cause, three
// sites, each its own test and its own knownBug (D-10, AC-11):
//   - AUD-TX-002: the Base/Arbitrum private-path strategy. src/utils/mevStrategies/passthrough.ts
//     sends the swap publicly and awaits tx.wait(3) with no timeout argument (its comment says the
//     wait "may TIME OUT"; with ethers 6.16.0 it cannot), inside submitWithReconciliation, inside
//     src/bot.ts submitBuyTx = withNonceLock(wallet, () => sendTxWithRetry(...)). A real base V3
//     snipe (route passthrough; base V2 snipes are skipped today by AUD-BUY-016).
//   - AUD-BUY-025: the deliberate buy's public leg. src/bot.ts executeDeliberateBuy, after its
//     private leg did not land and the no-double-buy guard cleared, runs
//     withNonceLock(wallet, async () => { stx = await router.swap...(); await stx.wait(); }).
//     A real ETH V2 deliberate buy whose two private attempts are not included.
//   - AUD-EXIT-009: an exit site. src/exitEngine.ts executeFullSell runs
//     withNonceLock(wallet, () => ensureApproval(...)), and ensureApproval awaits approveTx.wait()
//     with no timeout. A real ETH V2 position, bought and armed by the running bot, then the real
//     executeFullSell (reason stop-loss) on it.
//
// How "never mined" is made (review concern Codex 23-09 MEDIUM, both): the node accepts the bot's
// transaction into its public pool and FakeNode.neverMine keeps it out of every block, so the real
// eth_getTransactionReceipt answers a valid null and the wallet's `latest` nonce never moves, while
// the test mines a new block every 12 s of fake time, carrying the chain past any deadline a bounded
// wait could have had. Nothing is held: a held RPC call would prove a stalled transport instead
// (and on the bot's HTTP provider would stall every later call, AUD-TX-028).
//
// What is measured, per site, as a BOUNDED observation (review concern Codex 23-09 MEDIUM): one
// later operation for the same wallet is queued through the graph's own withNonceLock
// (fixtures/AUD-TX-002-lock.ts) right after the bot's transaction reached the node, and the test
// records whether that operation started within a stated window of 30 minutes of fake time (150
// blocks), and whether the stuck nonce was settled when it started (the wallet's mined count on the
// node, its `latest` nonce, was past the stuck transaction's nonce). Correct, as the finding's
// recommendation states it: the wait is bounded, the stuck nonce is settled (a same-nonce
// replacement or cancel is mined; pendingWindow mines every 12 s, so a replacement in the pool is
// included) and only then is the lock released, so the later operation starts inside the window
// on a settled nonce. Today: it does not start in the window. A fix that only bounds the wait and
// releases the lock with the stuck transaction still pending reads "the failure changed", not
// "looks fixed" (review CR-03): the next buy or sell would sign the same nonce. So does a lock
// released for an unrelated reason (an RPC error during the wait) with the nonce unsettled. The
// result is never stated as "forever".
//
// Controls (same file, one per site): the same path with the transaction mined and three
// confirmations mined (the transaction's block and two more) settles, frees the lock, and the
// later operation starts; the bot's own path then completes. At teardown the harness clears every
// fake timer and destroys the providers, so nothing left waiting keeps running.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction, parseEther } from 'ethers';
import { encodeResult, harnessState, type Submitted } from '../harness/chain';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { fixedBug } from '../harness/fixedBug';
import { knownBug } from '../harness/knownBug';
import { createScenario, expectStillPending, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { buyAndMine, buyRow, listen, opEntries, opLogged, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { approvalsSubmitted, installSellPath, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path';
import { secondV2Launch, type SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens';
import { exitFiredSince } from './fixtures/AUD-ANTIRUG-003-live';
import { missBundlesUntil, pendingWindow, probeWalletLock, type LockProbe } from './fixtures/AUD-TX-002-lock';

/** The stated window: 30 minutes of fake time, a block every 12 s (150 blocks). */
const WINDOW_MS = 30 * 60_000;
// Phase 24 plan 24-05 (AUD-TX-003 commit A, OD-17, D-06): a lock waiter is now dropped at its lane's
// bound (NONCE_LOCK_WAIT_MS, 450 s by default), so the probe, the later operation for the wallet,
// would stop waiting inside the 30-minute window. The three window tests set the routine bound to
// the spec's maximum (60 minutes), above the window, so the probe still waits the whole window and
// still shows whether the stuck wait keeps the wallet lock (each claim's meaning is unchanged).
const PROBE_BOUND = { NONCE_LOCK_WAIT_MS: '3600000' };

function msgLogged(msg: string, from = 0): boolean {
    return recordedLogs().slice(from).some((l) => l.msg === msg);
}

/** Every eth_getTransactionReceipt the bot sent for `hash` (each answered with a valid null while it is not mined). */
function receiptPolls(sc: Scenario, hash: string): number {
    return sc.node.callLog.filter((c) => c.method === 'eth_getTransactionReceipt' && Array.isArray(c.params) && String((c.params as unknown[])[0]).toLowerCase() === hash.toLowerCase()).length;
}

function walletPublicSends(sc: Scenario, fromSubmit = 0): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(fromSubmit).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w);
}

/** Launch the base V3 pool through the real listener and wait for the passthrough strategy to send the buy. */
async function baseSnipeSent(sc: Scenario<'v3'>): Promise<Submitted> {
    await listen(sc);
    await sc.fireNewPool();
    await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the bot sending its base V3 buy (passthrough)', maxSteps: 20_000 });
    const buy = sc.node.submitted[0];
    if (buy.route !== 'public') throw new Error(`baseSnipeSent: expected the passthrough buy on the public route, got ${buy.route}`);
    return buy;
}

/** A deliberate ETH V2 buy whose two private attempts are not included, run up to its public send. */
async function deliberatePublicSent(sc: Scenario<'v2'>): Promise<{ buy: Promise<string | null>; publicSend: Submitted; settled(): boolean }> {
    // The pair already exists (a deliberate buy is made on a live pair); the factory answers getPair
    // for it, as the real one does, for the record-and-arm step.
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const buy = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther(sc.ctx.chain.snipeAmount), sc.dex);
    let settled = false;
    buy.then(
        () => (settled = true),
        () => (settled = true),
    );
    await missBundlesUntil(sc, { until: () => walletPublicSends(sc).length > 0 || settled, what: 'the deliberate buy reaching its public send' });
    const sends = walletPublicSends(sc);
    if (sends.length !== 1) throw new Error(`deliberatePublicSent: expected one public send, got ${sends.length} (settled ${settled})`);
    return { buy, publicSend: sends[0], settled: () => settled };
}

/** The nonce of the transaction the node accepted as `hash` (throws if the node never saw it). */
function submittedNonce(sc: Scenario, hash: string): number {
    const s = sc.node.submitted.find((x) => x.hash === hash);
    if (!s) throw new Error(`submittedNonce: the node never accepted ${hash}`);
    return s.tx.nonce;
}

/**
 * True when the probe started with the stuck nonce settled: the wallet's mined count on the node
 * (its `latest` nonce) was past `stuckNonce` when the probe's body ran inside the lock.
 */
function stuckNonceSettled(probe: LockProbe, stuckNonce: number): boolean {
    const mined = probe.minedAtStart();
    return mined !== null && mined > stuckNonce;
}

/** Mine the transaction and two more blocks: three confirmations. */
function mineWithThreeConfirmations(sc: Scenario, hash: string): void {
    sc.node.mine({ include: [hash] });
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
}

describe('AUD-TX-002, AUD-BUY-025, AUD-EXIT-009: a wait() with no timeout inside the real withNonceLock (RC-10 never-settling wait)', () => {
    it('passthrough-wait-holds-wallet-lock: a base V3 snipe whose transaction is never mined keeps the wallet lock, and a later operation for the wallet does not start within a 30-minute fake-time window (150 blocks)', async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: PROBE_BOUND });
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        const buy = await baseSnipeSent(sc);
        sc.node.neverMine(buy.hash);
        const stuckNonce = submittedNonce(sc, buy.hash);
        // Setup fact, true under the bug and every fix: the stuck transaction holds the wallet's next nonce.
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        const probe = await probeWalletLock(sc);
        const result = await pendingWindow(sc, probe, { windowMs: WINDOW_MS, what: 'the later operation for the wallet (AUD-TX-002 site)' });

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'passthrough-wait-holds-wallet-lock',
            correct: { laterOperationStartedInWindow: true, stuckNonceSettledBeforeRelease: true },
            actual: { laterOperationStartedInWindow: result.settledAfterMs !== null, stuckNonceSettledBeforeRelease: stuckNonceSettled(probe, stuckNonce) },
        });

        // The window, and what the bot did in it (each line replaces a pin of the buggy shape): the
        // settle gave up waiting at PUBLIC_TX_WAIT_MS, resent the buy on the same nonce with both fee
        // fields at least 12.5% higher (one tx.replaced.stuck), and the replacement mined in the next
        // block; only then was the lock released. The replacement carries the same calldata, whose 60 s
        // swap deadline (src/bot.ts SNIPE_DEADLINE_SEC) has passed by the 60 s settle bound, so it
        // executes as a revert ("Transaction too old"): the nonce is settled like a cancel and the buy
        // never lands late (no trades row; the buy intent resolves reverted, 24-10's outcome rule).
        expect(result.settledAfterMs).not.toBeNull();
        expect(result.settledAfterMs!).toBeLessThanOrEqual(2 * 60_000);
        const [, replacement] = sc.node.submitted;
        expect(sc.node.submitted).toHaveLength(2);
        expect(replacement.tx.nonce).toBe(stuckNonce);
        expect(replacement.tx.data).toBe(buy.tx.data);
        expect(replacement.tx.maxFeePerGas! * 8n).toBeGreaterThanOrEqual(buy.tx.maxFeePerGas! * 9n);
        expect(replacement.tx.maxPriorityFeePerGas! * 8n).toBeGreaterThanOrEqual(buy.tx.maxPriorityFeePerGas! * 9n);
        expect(opEntries('tx.replaced.stuck').map((o) => o.hash)).toEqual([replacement.hash]);
        expect(sc.node.statusOf(buy.hash)).toBe('replaced');
        expect(sc.node.statusOf(replacement.hash)).toBe('mined');
        expect(sc.node.succeeded(replacement.hash)).toBe(false);
        expect(sc.node.minedCount(sc.wallet.address)).toBe(Transaction.from(buy.raw).nonce + 1);
        expect(msgLogged('TX sent (passthrough)')).toBe(true);
        expect(opEntries('passthrough.wait.reverted').map((o) => o.minedTxHash)).toEqual([replacement.hash]);
        expect(msgLogged('TX confirmed')).toBe(false);
        expect(opLogged('passthrough.wait.timeout')).toBe(false);
        expect(await probe.promise).toBe('probe-ran');
        await stepUntilTrue(() => opLogged('buy.intent.reverted'), { what: 'the buy intent resolving reverted', maxSteps: 20_000 });
        expect(opLogged('mev.reconcile.mined-but-reverted')).toBe(true);
        expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades').get()).toEqual({ n: 0 });
    });

    it('control (AUD-TX-002 site): the same base V3 snipe, mined with three confirmations, frees the wallet lock and the later operation starts', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3' });
        const buy = await baseSnipeSent(sc);
        const probe = await probeWalletLock(sc);
        await expectStillPending(probe.promise, 12_000, { what: 'the later operation while the buy is unmined' });
        mineWithThreeConfirmations(sc, buy.hash);
        const thirdBlockAt = Date.now();
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        expect(probe.startedAt()!).toBeGreaterThanOrEqual(thirdBlockAt);
        expect(msgLogged('TX confirmed')).toBe(true);
        // The handler goes on to record and arm the position.
        await stepUntilTrue(() => opLogged('exit.monitor.started') && subscribedTo(sc, sc.pair), { what: 'the base V3 position being armed', maxSteps: 20_000 });
        expect(buyRow(sc)?.status).toBe('pending');
    });

    it('deliberate-public-wait-holds-wallet-lock: a deliberate buy whose public transaction is never mined keeps the wallet lock, and a later operation for the wallet does not start within a 30-minute fake-time window (150 blocks)', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: PROBE_BOUND });
        const { buy, publicSend, settled } = await deliberatePublicSent(sc);
        sc.node.neverMine(publicSend.hash);
        const stuckNonce = submittedNonce(sc, publicSend.hash);
        // Setup fact, true under the bug and every fix: the stuck transaction holds the wallet's next nonce.
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        const probe = await probeWalletLock(sc);
        const result = await pendingWindow(sc, probe, { windowMs: WINDOW_MS, what: 'the later operation for the wallet (AUD-BUY-025 site)' });

        // closes-finding: AUD-BUY-025
        fixedBug(ctx, 'AUD-BUY-025', {
            claim: 'deliberate-public-wait-holds-wallet-lock',
            correct: { laterOperationStartedInWindow: true, stuckNonceSettledBeforeRelease: true },
            actual: { laterOperationStartedInWindow: result.settledAfterMs !== null, stuckNonceSettledBeforeRelease: stuckNonceSettled(probe, stuckNonce) },
        });

        // The window, and what the bot did in it (each line replaces a pin of the buggy shape): the
        // settle gave up waiting at PUBLIC_TX_WAIT_MS, resent the public buy on the same nonce with both
        // fee fields at least 12.5% higher (one tx.replaced.stuck), and the replacement mined in the next
        // block; only then was the lock released. The public leg's swap deadline is 600 s, so the
        // replacement executes: the deliberate buy lands under the replacement hash, and its trades row
        // records that hash.
        expect(result.settledAfterMs).not.toBeNull();
        expect(result.settledAfterMs!).toBeLessThanOrEqual(2 * 60_000);
        expect(opLogged('buy.private.not-landed')).toBe(true);
        expect(opLogged('buy.fallback.public.submit')).toBe(true);
        const replacements = walletPublicSends(sc).filter((s) => s.hash !== publicSend.hash);
        expect(replacements).toHaveLength(1);
        const [replacement] = replacements;
        expect(replacement.tx.nonce).toBe(stuckNonce);
        expect(replacement.tx.data).toBe(publicSend.tx.data);
        expect(replacement.tx.maxFeePerGas! * 8n).toBeGreaterThanOrEqual(publicSend.tx.maxFeePerGas! * 9n);
        expect(replacement.tx.maxPriorityFeePerGas! * 8n).toBeGreaterThanOrEqual(publicSend.tx.maxPriorityFeePerGas! * 9n);
        expect(opEntries('tx.replaced.stuck').map((o) => o.hash)).toEqual([replacement.hash]);
        expect(sc.node.statusOf(publicSend.hash)).toBe('replaced');
        expect(sc.node.statusOf(replacement.hash)).toBe('mined');
        expect(await probe.promise).toBe('probe-ran');
        expect(await stepUntil(buy, { maxSteps: 30_000 })).toBe(replacement.hash);
        expect(settled()).toBe(true);
        expect(opEntries('buy.fallback.public.mined').map((o) => o.txHash)).toEqual([replacement.hash]);
        expect(sc.graph.db.prepare('SELECT tx_hash AS h FROM trades').all()).toEqual([{ h: replacement.hash }]);
    });

    it('control (AUD-BUY-025 site): the same deliberate public buy, mined with three confirmations, frees the wallet lock and the later operation starts', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { buy, publicSend } = await deliberatePublicSent(sc);
        const probe = await probeWalletLock(sc);
        await expectStillPending(probe.promise, 12_000, { what: 'the later operation while the public buy is unmined' });
        mineWithThreeConfirmations(sc, publicSend.hash);
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        expect(await stepUntil(buy, { maxSteps: 30_000 })).toBe(publicSend.hash);
        expect(opLogged('buy.fallback.public.mined')).toBe(true);
        await stepUntilTrue(() => opLogged('exit.monitor.started') && subscribedTo(sc, sc.pair), { what: 'the deliberate position being armed' });
    });

    it('approval-wait-holds-wallet-lock: an exit whose approval is never mined keeps the wallet lock, and a later operation for the wallet does not start within a 30-minute fake-time window (150 blocks)', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: PROBE_BOUND });
        const pos = await heldPosition(sc);
        const fromSubmit = sc.node.submitted.length;
        const exit = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-009');
        let exitSettled = false;
        exit.then(
            () => (exitSettled = true),
            () => (exitSettled = true),
        );
        await stepUntilTrue(() => walletPublicSends(sc, fromSubmit).length > 0 || exitSettled, { what: 'the exit sending its approval', maxSteps: 20_000 });
        const [approve] = approvalsSubmitted(sc).filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit);
        sc.node.neverMine(approve.hash);
        const stuckNonce = submittedNonce(sc, approve.hash);
        // Setup fact, true under the bug and every fix: the stuck transaction holds the wallet's next nonce.
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        const probe = await probeWalletLock(sc);
        const result = await pendingWindow(sc, probe, { windowMs: WINDOW_MS, what: 'the later operation for the wallet (AUD-EXIT-009 site)' });

        knownBug(ctx, 'AUD-EXIT-009', {
            claim: 'approval-wait-holds-wallet-lock',
            correct: { laterOperationStartedInWindow: true, stuckNonceSettledBeforeRelease: true },
            observed: { laterOperationStartedInWindow: false, stuckNonceSettledBeforeRelease: false },
            actual: { laterOperationStartedInWindow: result.settledAfterMs !== null, stuckNonceSettledBeforeRelease: stuckNonceSettled(probe, stuckNonce) },
            expectedPlain: 'An exit whose approval transaction is never mined gives up waiting after a bounded time, settles the stuck nonce (a same-nonce replacement or cancel is mined) and only then releases the wallet lock and the token\'s sell lock.',
            actualPlain: 'The exit waited for its approval receipt with no time limit while holding the wallet lock; the approval was never mined and, over 30 minutes of fake time (150 new blocks), a later operation for the same wallet never started.',
        });

        expect(result).toEqual({ settledAfterMs: null, blocksMined: 150, windowMs: WINDOW_MS });
        expect(sc.node.statusOf(approve.hash)).toBe('accepted');
        expect(approve.spender).toBe(sc.dex.routerAddress);
        expect(receiptPolls(sc, approve.hash)).toBeGreaterThan(100);
        expect(exitSettled).toBe(false);
        expect(sellsSubmitted(sc)).toEqual([]);
        expect(opLogged('exit.full.submitted')).toBe(false);
        // The never-settling wait also pins the token's sell lock: another exit of the token is refused.
        const lockFree = sc.graph.exitManager.tryAcquireSellLock('eth', sc.token);
        if (lockFree) sc.graph.exitManager.releaseSellLock('eth', sc.token);
        expect(lockFree).toBe(false);
        expect(buyRow(sc)?.status).toBe('pending');
        await expectStillPending(exit, 12_000, { what: 'the exit, one more block' });
    });

    it('control (AUD-EXIT-009 site): the same exit, its approval mined with three confirmations, frees the wallet lock, the later operation starts and the exit sells', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const pos = await heldPosition(sc);
        const fromSubmit = sc.node.submitted.length;
        const exit = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-009 control');
        let exitResult: boolean | undefined;
        exit.then((v) => (exitResult = v));
        await stepUntilTrue(() => walletPublicSends(sc, fromSubmit).length > 0, { what: 'the exit sending its approval', maxSteps: 20_000 });
        const approve = walletPublicSends(sc, fromSubmit)[0];
        const probe = await probeWalletLock(sc);
        await expectStillPending(probe.promise, 12_000, { what: 'the later operation while the approval is unmined' });
        mineWithThreeConfirmations(sc, approve.hash);
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        // The exit then takes the lock again for its private sell, which lands.
        await driveChain(sc, { mode: 'land', until: () => exitResult !== undefined, what: 'the exit completing' });
        expect(exitResult).toBe(true);
        expect(buyRow(sc)?.status).toBe('sold');
        expect(opEntries('exit.full.submitted').map((o) => o.reason)).toEqual(['stop-loss']);
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 24 plan 24-12 Task 10 (AUD-TX-002; operator rulings D-57 and D-58, OD-17, OD-54): an
// anti-rug sell queued behind a public transaction that is still settling takes its nonce over.
// Each claim runs on a public-route (passthrough) chain with TWO tokens on one wallet
// (fixtures/AUD-TX-002-two-tokens.ts): a held, armed position of the scenario's V3 token T, and a
// snipe buy of a second token U (the chain's V2 DEX) held unmined. The anti-rug exit of T is
// dispatched through the real src/anti-rug/exitTrigger.ts triggerAntiRugExit (live execution on),
// and every outcome is read within a bounded fake-time window from the node's accepted
// transactions, the intent row, canSnipe and the recorded alerts (never an unbounded await).
//   - EIP-1559 claims run on base (passthrough by its template).
//   - Legacy claims run on a BSC scenario (gas.type 'legacy', zero base fee blocks, the BSC_ fee
//     keys) whose loaded chain config names the passthrough strategy instead of bloXroute (24-12
//     decision under D-68 item 4: no chain template routes a legacy-fee chain through passthrough,
//     and changing a template only for a test would be a bot-code change for tests; the config
//     object is the one the bot's handlers read, so every fee, settle and takeover line that runs is
//     the bot's own legacy path).
// A transaction is held unmined by mining every block with an explicit include list that leaves
// it out (driveBlocks), so the node answers its receipt with a valid null, its nonce stays
// unconsumed, and a later block can still include it.
// ---------------------------------------------------------------------------------------------

type TakeoverChain = 'base' | 'bsc';
const FEE_PREFIX: Record<TakeoverChain, string> = { base: 'BASE', bsc: 'BSC' };
const BLOCK_MS: Record<TakeoverChain, number> = { base: 2_000, bsc: 3_000 };
/** PUBLIC_TX_WAIT_MS in test/.env.test. */
const SETTLE_WAIT_MS = 60_000;
/** The bounded observation window after the anti-rug dispatch: five minutes of fake time. */
const TAKEOVER_WINDOW_MS = 5 * 60_000;
const GWEI = 1_000_000_000n;
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: { lpRemovedPct: 80, destination: '0x000000000000000000000000000000000000dead', allowlistHit: 'unsafe' as const, sellSimSlippagePct: 90, v2ReservePctBelow: null },
};

/** Decimal gwei text to wei (at most 9 decimals). */
function gweiWei(text: string): bigint {
    const [i, f = ''] = text.split('.');
    return BigInt(i) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

/** The wallet's public transactions the node holds as accepted, but those in `held`. */
function walletAccepted(sc: Scenario, held: ReadonlySet<string>): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'public' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === w && !held.has(s.hash)).map((s) => s.hash);
}

/** Fake time at which the test first saw each accepted transaction (to the block time). */
const seenAt = new Map<string, number>();

/**
 * Drive the chain one block per block time for `forMs` of fake time (or until `until` holds): each
 * block includes every accepted public transaction of the wallet except the `held` ones, as the
 * network would. Returns whether `until` held.
 */
async function driveBlocks(sc: Scenario, opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean }): Promise<boolean> {
    const blockMs = BLOCK_MS[sc.chain as TakeoverChain];
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(blockMs, 50);
        for (const s of sc.node.submitted) {
            if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
        }
        sc.node.mine({ include: walletAccepted(sc, opts.held) });
    }
    return opts.until?.() ?? false;
}

interface TwoTokenWorld {
    sc: Scenario<'v3'>;
    u: SecondV2Launch;
    tradeId: number;
    /** U's snipe buy, held unmined. */
    buy: Submitted;
    stuckNonce: number;
    /** Fake time at which the node accepted U's buy. */
    sentAt: number;
    held: Set<string>;
}

/** The wallet's transactions accepted since `from` that call U's router (U's buy and any same-calldata replacement). */
function uBuySends(sc: Scenario, u: SecondV2Launch, from = 0): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === w && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
}

/**
 * T bought, mined (three confirmations: today's passthrough waits for them) and armed, its sell side
 * installed; then U launched and its snipe buy accepted by the node and held unmined.
 */
async function heldTAndSettlingU(chain: TakeoverChain, overrides: Record<string, string> = {}): Promise<TwoTokenWorld> {
    seenAt.clear();
    const sc = await createScenario({ chain, dexType: 'v3', overrides: { [`${FEE_PREFIX[chain]}_ANTIRUG_LIVE_EXECUTE`]: 'true', ...overrides } });
    if (chain === 'bsc') (sc.ctx.chain as { mevStrategy: string }).mevStrategy = 'passthrough';
    expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
    expect(sc.ctx.chain.gas.type).toBe(chain === 'bsc' ? 'legacy' : 'eip1559');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    await listen(sc);
    const { buy: tBuy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldTAndSettlingU: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
    // T's approve(spender, amount) answers true to an eth_call, as a real ERC-20 does (a takeover
    // approval is simulated through the chain strategy before it is signed).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await driveBlocks(sc, { forMs: 31_000, held: new Set() });
    const from = sc.node.submitted.length;
    await u.fire();
    await stepUntilTrue(() => uBuySends(sc, u, from).length === 1, { what: 'the bot sending its snipe buy of U (passthrough)', maxSteps: 20_000 });
    const buy = uBuySends(sc, u, from)[0];
    expect(buy.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held buy holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(buy.tx.nonce);
    seenAt.set(buy.hash, Date.now());
    return { sc, u, tradeId: row.id, buy, stuckNonce: buy.tx.nonce, sentAt: Date.now(), held: new Set([buy.hash]) };
}

interface Dispatch {
    from: number;
    at: number;
    alertFrom: number;
    settled(): boolean;
    result(): boolean | 'threw' | undefined;
}

/** T's anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
async function dispatchAntiRug(w: TwoTokenWorld): Promise<Dispatch> {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
    const from = w.sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, w.sc.feeTier, { kind: 'trade', tradeId: w.tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, settled: () => result !== undefined, result: () => result };
}

/** The wallet's transactions for T (its approval or its sell) the node accepted since the dispatch. */
function tSends(w: TwoTokenWorld, d: Dispatch): Submitted[] {
    const wa = w.sc.wallet.address.toLowerCase();
    const targets = new Set([w.sc.token.toLowerCase(), w.sc.dex.swapRouterAddress.toLowerCase()]);
    return w.sc.node.submitted.slice(d.from).filter((s) => (s.tx.from ?? '').toLowerCase() === wa && targets.has((s.tx.to ?? '').toLowerCase()));
}

interface TakeoverReadout {
    taker: Submitted | undefined;
    takerSeenAt: number | null;
    buyOutcome: string;
    intentState: string | null;
    intentReason: string | null;
    claimReleased: boolean;
    reservationCounted: boolean;
    alertsNamingBoth: number;
}

/** What the bot did about U's buy and T's exit, read after the window. */
async function takeoverReadout(w: TwoTokenWorld, d: Dispatch): Promise<TakeoverReadout> {
    const { sc, u } = w;
    const taker = tSends(w, d).find((s) => s.tx.nonce === w.stuckNonce);
    const preempted = opEntries('buy.preempted-by-antirug').find((e) => String(e.token).toLowerCase() === u.token.toLowerCase());
    const tradeU = sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades WHERE token = ?').get(u.token) as { n: number };
    const buyOutcome = preempted ? `NONCE_LOCK_PREEMPTED:${String(preempted.via ?? 'other')}` : tradeU.n > 0 ? 'landed' : 'unsettled';
    const intent = sc.graph.db.prepare('SELECT state, resolution_reason AS reason FROM buy_intents WHERE token = ? ORDER BY id DESC LIMIT 1').get(u.token) as { state: string; reason: string | null } | undefined;
    const { canSnipe } = await import('../../../src/riskManager');
    const risk = canSnipe(sc.ctx.chain.name, sc.ctx.chain.snipeAmount, sc.ctx.chain.maxCapital);
    const alertsNamingBoth = taker ? recordedAlerts().slice(d.alertFrom).filter((a) => a.message.includes(w.buy.hash) && a.message.includes(taker.hash)).length : 0;
    // The chain:token claim: a second detection of U is refused synchronously while a handler still
    // holds the claim (claimBuy runs before the handler's first await). Read last: a handler that
    // gets the claim goes on to buy U again, and the chain is driven until it returns.
    const logFrom = recordedLogs().length;
    const again = sc.graph.bot.handleNewPairForChain(sc.ctx, u.dex, u.token0, u.token1, u.pair);
    let againDone = false;
    again.then(
        () => (againDone = true),
        () => (againDone = true),
    );
    const claimHeld = opEntries('buy.skip.claimed', logFrom).some((e) => String(e.token).toLowerCase() === u.token.toLowerCase());
    if (!claimHeld) await driveBlocks(sc, { forMs: 2 * SETTLE_WAIT_MS, held: new Set(), until: () => againDone });
    await stepUntil(again, { maxSteps: 20_000 });
    return {
        taker,
        takerSeenAt: taker ? (seenAt.get(taker.hash) ?? null) : null,
        buyOutcome,
        intentState: intent?.state ?? null,
        intentReason: intent?.reason ?? null,
        claimReleased: !claimHeld,
        reservationCounted: risk.reason === 'cooldown' && /still in flight/.test(risk.details ?? ''),
        alertsNamingBoth,
    };
}

/** next is at least 12.5% above prev (both present). */
function bumped(prev: bigint | null | undefined, next: bigint | null | undefined): boolean {
    return prev !== null && prev !== undefined && next !== null && next !== undefined && next * 8n >= prev * 9n;
}

function atMost(v: bigint | null | undefined, cap: bigint): boolean {
    return v !== null && v !== undefined && v <= cap;
}

describe('AUD-TX-002 (D-57, D-58): an anti-rug sell takes over the nonce of a public transaction that is still settling', () => {
    it('antirug-takes-settling-buy-below-ceiling: an anti-rug exit of T queued behind a passthrough snipe buy of U still settling well under its routine ceiling takes the buy nonce within one wake (EIP-1559)', async (ctx) => {
        const w = await heldTAndSettlingU('base');
        const antiRugCeiling = gweiWei(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        // Setup fact: the buy is priced far under the routine ceiling, so the D-05 ladder could replace it many times.
        expect(w.buy.tx.maxFeePerGas! * 4n).toBeLessThan(gweiWei(process.env.BASE_MAX_GAS_PRICE_GWEI!));
        await driveBlocks(w.sc, { forMs: 5_000, held: w.held });
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        // Reachability (true under the bug and every fix): the anti-rug exit of T was dispatched live.
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-takes-settling-buy-below-ceiling',
            correct: { antiRugSignedOnBuyNonce: true, signedWithinOneWake: true, buyReplacementsSignedAfterQueue: 0, maxFeeAtLeast1125: true, tipAtLeast1125: true, maxFeeWithinAntirugCeiling: true, buyOutcome: 'NONCE_LOCK_PREEMPTED:nonce-takeover', intentState: 'not-landed', claimReleased: true, alertsNamingBoth: 1 },
            actual: {
                antiRugSignedOnBuyNonce: r.taker !== undefined,
                signedWithinOneWake: r.takerSeenAt !== null && r.takerSeenAt <= w.sentAt + SETTLE_WAIT_MS,
                buyReplacementsSignedAfterQueue: uBuySends(w.sc, w.u, d.from).filter((s) => s.tx.nonce === w.stuckNonce).length,
                maxFeeAtLeast1125: bumped(w.buy.tx.maxFeePerGas, r.taker?.tx.maxFeePerGas),
                tipAtLeast1125: bumped(w.buy.tx.maxPriorityFeePerGas, r.taker?.tx.maxPriorityFeePerGas),
                maxFeeWithinAntirugCeiling: atMost(r.taker?.tx.maxFeePerGas, antiRugCeiling),
                buyOutcome: r.buyOutcome,
                intentState: r.intentState,
                claimReleased: r.claimReleased,
                alertsNamingBoth: r.alertsNamingBoth,
            },
        });
    });
    it('antirug-takes-settling-buy-below-ceiling-legacy: the same on a legacy-fee chain (BSC config, passthrough): the anti-rug exit takes the settling buy nonce within one wake with a gas price at least 12.5% higher', async (ctx) => {
        const w = await heldTAndSettlingU('bsc');
        const antiRugCeiling = gweiWei(process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        // Setup facts: a legacy transaction, priced far under the routine ceiling.
        expect(w.buy.tx.type).toBe(0);
        expect(w.buy.tx.gasPrice! * 4n).toBeLessThan(gweiWei(process.env.BSC_MAX_GAS_PRICE_GWEI!));
        await driveBlocks(w.sc, { forMs: 6_000, held: w.held });
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-takes-settling-buy-below-ceiling-legacy',
            correct: { antiRugSignedOnBuyNonce: true, signedWithinOneWake: true, buyReplacementsSignedAfterQueue: 0, gasPriceAtLeast1125: true, gasPriceWithinAntirugCeiling: true, intentState: 'not-landed', claimReleased: true },
            actual: {
                antiRugSignedOnBuyNonce: r.taker !== undefined,
                signedWithinOneWake: r.takerSeenAt !== null && r.takerSeenAt <= w.sentAt + SETTLE_WAIT_MS,
                buyReplacementsSignedAfterQueue: uBuySends(w.sc, w.u, d.from).filter((s) => s.tx.nonce === w.stuckNonce).length,
                gasPriceAtLeast1125: bumped(w.buy.tx.gasPrice, r.taker?.tx.gasPrice),
                gasPriceWithinAntirugCeiling: atMost(r.taker?.tx.gasPrice, antiRugCeiling),
                intentState: r.intentState,
                claimReleased: r.claimReleased,
            },
        });
    });

    it('antirug-waits-behind-ceiling-stuck-buy: an anti-rug exit of T queued behind a passthrough snipe buy of U stuck at its routine ceiling (past its wait bound) takes the stuck nonce (EIP-1559)', async (ctx) => {
        // The routine ceiling sits under the buy's normal bid (2 x base fee + the 0.01 gwei tip floor),
        // so the buy is sent clamped at it and no 12.5% replacement fits under it.
        const w = await heldTAndSettlingU('base', { BASE_MAX_GAS_PRICE_GWEI: '0.015' });
        const routineCeiling = gweiWei('0.015');
        const antiRugCeiling = gweiWei(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        // Setup facts: the buy bids exactly the routine ceiling, and its wait bound elapses unmined.
        expect(w.buy.tx.maxFeePerGas).toBe(routineCeiling);
        await driveBlocks(w.sc, { forMs: SETTLE_WAIT_MS + 6_000, held: w.held });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-waits-behind-ceiling-stuck-buy',
            correct: { antiRugSignedOnStuckNonce: true, maxFeeAtLeast1125: true, tipAtLeast1125: true, maxFeeWithinAntirugCeiling: true, buyOutcome: 'NONCE_LOCK_PREEMPTED:nonce-takeover', intentState: 'not-landed', intentReasonIsTakeover: true, claimReleased: true, reservationCounted: false, alertsNamingBoth: 1 },
            actual: {
                antiRugSignedOnStuckNonce: r.taker !== undefined,
                maxFeeAtLeast1125: bumped(w.buy.tx.maxFeePerGas, r.taker?.tx.maxFeePerGas),
                tipAtLeast1125: bumped(w.buy.tx.maxPriorityFeePerGas, r.taker?.tx.maxPriorityFeePerGas),
                maxFeeWithinAntirugCeiling: atMost(r.taker?.tx.maxFeePerGas, antiRugCeiling),
                buyOutcome: r.buyOutcome,
                intentState: r.intentState,
                intentReasonIsTakeover: r.taker !== undefined && r.intentReason === `preempted-by-antirug: ${r.taker.hash}`,
                claimReleased: r.claimReleased,
                reservationCounted: r.reservationCounted,
                alertsNamingBoth: r.alertsNamingBoth,
            },
        });
    });

    it('antirug-waits-behind-ceiling-stuck-buy-legacy: the same on a legacy-fee chain (BSC config, passthrough): the stuck nonce is taken over with a gas price at least 12.5% higher, within the anti-rug ceiling', async (ctx) => {
        const w = await heldTAndSettlingU('bsc', { BSC_MAX_GAS_PRICE_GWEI: '1.05' });
        const routineCeiling = gweiWei('1.05');
        const antiRugCeiling = gweiWei(process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        expect(w.buy.tx.type).toBe(0);
        expect(w.buy.tx.gasPrice).toBe(routineCeiling);
        await driveBlocks(w.sc, { forMs: SETTLE_WAIT_MS + 6_000, held: w.held });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-waits-behind-ceiling-stuck-buy-legacy',
            correct: { antiRugSignedOnStuckNonce: true, gasPriceAtLeast1125: true, gasPriceWithinAntirugCeiling: true, intentState: 'not-landed', claimReleased: true },
            actual: {
                antiRugSignedOnStuckNonce: r.taker !== undefined,
                gasPriceAtLeast1125: bumped(w.buy.tx.gasPrice, r.taker?.tx.gasPrice),
                gasPriceWithinAntirugCeiling: atMost(r.taker?.tx.gasPrice, antiRugCeiling),
                intentState: r.intentState,
                claimReleased: r.claimReleased,
            },
        });
    });

    it('antirug-behind-unreplaceable-stuck-nonce-silent: an anti-rug exit queued behind another position\'s anti-rug sell stuck at the anti-rug ceiling (past its wait bound) takes nothing over, is told why (one blocked alert naming the nonce), fails at its watchdog, and signs on the next nonce once the stuck sell mines', async (ctx) => {
        // Roles: U is the scenario's V3 token (its sell side fully answered), whose anti-rug sell gets
        // stuck; T is the second token (a mined V2 snipe), whose anti-rug exit queues behind it. The
        // anti-rug ceiling sits under U's sell normal bid, so the sell is sent clamped at it and no
        // replacement fits; the routine ceiling is under it by more than 1.125x (the boot rule).
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true', BASE_MAX_GAS_PRICE_GWEI: '0.013', BASE_ANTIRUG_MAX_GAS_PRICE_GWEI: '0.015' } });
        seenAt.clear();
        const antiRugCeiling = gweiWei('0.015');
        await listen(sc);
        const { buy: uBuy } = await buyAndMine(sc);
        sc.node.mine({ include: [] });
        sc.node.mine({ include: [] });
        await waitAntiRugArmed(sc);
        const uRow = buyRow(sc);
        if (!uRow || uRow.status !== 'pending') throw new Error(`no pending buy row for U (${JSON.stringify(uRow)})`);
        installSellPath(sc, { bought: v3AmountOut(uBuy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
        const t = secondV2Launch(sc);
        await t.listen();
        await driveBlocks(sc, { forMs: 31_000, held: new Set() });
        const fromT = sc.node.submitted.length;
        await t.fire();
        await stepUntilTrue(() => uBuySends(sc, t, fromT).length === 1, { what: 'the bot sending its snipe buy of T', maxSteps: 20_000 });
        const tRowOf = (): { id: number; status: string } | undefined => sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(t.token) as { id: number; status: string } | undefined;
        await driveBlocks(sc, { forMs: 60_000, held: new Set(), until: () => tRowOf() !== undefined && opEntries('exit.monitor.started').length >= 2 });
        const tRow = tRowOf();
        if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        const held = new Set<string>();
        const wallet = sc.wallet.address.toLowerCase();
        const fromU = sc.node.submitted.length;
        const uSellOf = (): Submitted | undefined => sc.node.submitted.slice(fromU).find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
        let uDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: uRow.id }, RUG).then((v) => (uDone = v), () => (uDone = 'threw'));
        // U's approval is mined; U's sell is held unmined from its first block on.
        await driveBlocks(sc, { forMs: 60_000, held, until: () => uSellOf() !== undefined, holdIf: (s) => s === uSellOf() });
        const uSell = uSellOf();
        if (!uSell) throw new Error('U\'s anti-rug sell was not sent');
        const stuckNonce = uSell.tx.nonce;
        // Setup facts: U's sell bids exactly the anti-rug ceiling, and its wait bound elapses unmined.
        expect(uSell.tx.maxFeePerGas).toBe(antiRugCeiling);
        await driveBlocks(sc, { forMs: SETTLE_WAIT_MS + 6_000, held });
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        // A later routine operation for the wallet, queued through the real withNonceLock: it starts
        // only once the stuck sell's body releases the wallet lock.
        const probe = await probeWalletLock(sc);
        // First dispatch of T's anti-rug exit, behind the stuck sell.
        const alertFrom = recordedAlerts().length;
        const fromT1 = sc.node.submitted.length;
        let first: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, t.dex, t.token, null, { kind: 'trade', tradeId: tRow.id }, RUG).then((v) => (first = v), () => (first = 'threw'));
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => first !== undefined });
        const tFirst = sc.node.submitted.slice(fromT1).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() !== sc.dex.swapRouterAddress.toLowerCase());
        const blocked = recordedAlerts().slice(alertFrom).filter((a) => /ANTI-RUG BLOCKED BY STUCK NONCE/.test(a.message));
        const watchdogAborted = first === false && opLogged('antirug.exit.bounded-abort');
        const stuckOpHeldLock = sc.node.minedCount(sc.wallet.address) === stuckNonce && !probe.started();
        // U's stuck sell mines by itself (the next block includes it, standing in for the base fee
        // falling under its bid), the wallet lock is free again (the probe ran), then T is dispatched again (standing in for 24-19's
        // D-40 per-block retry).
        held.delete(uSell.hash);
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => probe.started() && uDone !== undefined });
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        const fromT2 = sc.node.submitted.length;
        let second: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, t.dex, t.token, null, { kind: 'trade', tradeId: tRow.id }, RUG).then((v) => (second = v), () => (second = 'threw'));
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => second !== undefined });
        const tSecond = sc.node.submitted.slice(fromT2).find((s) => (s.tx.from ?? '').toLowerCase() === wallet);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-behind-unreplaceable-stuck-nonce-silent',
            correct: { takeover: false, stuckOpHeldLock: true, blockedAlerts: 1, blockedAlertNamesNonce: true, firstDispatch: 'watchdog-aborted', secondDispatchSignedOnNonce: stuckNonce + 1 },
            actual: {
                takeover: tFirst.some((s) => s.tx.nonce === stuckNonce),
                stuckOpHeldLock,
                blockedAlerts: blocked.length,
                blockedAlertNamesNonce: blocked.length > 0 && blocked.every((a) => a.message.includes(`nonce ${stuckNonce}`) && a.message.includes(uSell.hash)),
                firstDispatch: watchdogAborted ? 'watchdog-aborted' : String(first),
                secondDispatchSignedOnNonce: tSecond?.tx.nonce ?? null,
            },
        });
    });
    // Plain cases (24-FIX-PROTOCOL.md section 3 step 4: they guard mechanisms the takeover commit
    // creates; each one's RED under its named mutation is recorded in the 24-12 SUMMARY).

    it('lost race through the real exit path: the settling buy of U mines before the lent nonce is signed; the buy lands with its trades row, T\'s anti-rug exit signs on the next nonce and succeeds, and no preemption or landed-not-ours alert is sent', async () => {
        const w = await heldTAndSettlingU('base');
        const { sc } = w;
        await driveBlocks(sc, { forMs: 5_000, held: w.held });
        // The taker's first chain read after the lend (its uncached `latest` nonce) is parked; while it
        // is parked the buy's own transaction is mined, then the read is answered.
        const hold = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: () => opLogged('tx.takeover.lend') });
        const fromBroadcast = harnessState().broadcasts.length;
        const d = await dispatchAntiRug(w);
        await stepUntilTrue(() => hold.parkedNow > 0, { what: 'the lent taker reading the wallet nonce', maxSteps: 20_000 });
        sc.node.mine({ include: [w.buy.hash] });
        hold.release();
        w.held.clear();
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(sc, w.held).length === 0 && exitFiredSince(fromBroadcast, w.tradeId).length > 0 });

        expect(opEntries('tx.takeover.lend').length).toBe(1);
        expect(opEntries('tx.takeover.lost-race').length).toBe(1);
        expect(sc.node.statusOf(w.buy.hash)).toBe('mined');
        const uTrade = sc.graph.db.prepare("SELECT status FROM trades WHERE token = ? AND action = 'buy'").get(w.u.token) as { status: string } | undefined;
        expect(uTrade?.status).toBe('pending');
        await stepUntilTrue(() => subscribedTo(sc, w.u.pair), { what: 'U\'s position being armed', maxSteps: 20_000 });
        const sends = tSends(w, d);
        expect(sends.length).toBeGreaterThan(0);
        expect(sends.every((s) => s.tx.nonce > w.stuckNonce)).toBe(true);
        expect(sends.every((s) => sc.node.statusOf(s.hash) === 'mined')).toBe(true);
        expect(d.result()).toBe(true);
        expect(exitFiredSince(fromBroadcast, w.tradeId).map((e) => e.success)).toEqual([true]);
        expect(recordedAlerts().slice(d.alertFrom).filter((a) => /TAKEN OVER BY ANTI-RUG|BUY PREEMPTED|landed-not-ours|LANDED NOT OURS/i.test(a.message))).toEqual([]);
        expect(opLogged('buy.preempted-by-antirug')).toBe(false);
    });

    it('healthy-antirug-settle-not-blocked: an anti-rug sell of U still settling under the anti-rug ceiling, with an anti-rug exit of T queued behind it, sets no stuck mark and sends no blocked alert; T signs on the next nonce once U\'s sell mines', async () => {
        // Roles: U is the second token (a mined V2 snipe) whose anti-rug sell settles; T is the
        // scenario's V3 token (its sell side fully answered) whose anti-rug exit queues behind it.
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true' } });
        seenAt.clear();
        await listen(sc);
        const { buy: tBuy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const tRow = buyRow(sc);
        if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
        installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
        const u = secondV2Launch(sc);
        await u.listen();
        await driveBlocks(sc, { forMs: 31_000, held: new Set() });
        const fromU = sc.node.submitted.length;
        await u.fire();
        await stepUntilTrue(() => uBuySends(sc, u, fromU).length === 1, { what: 'the bot sending its snipe buy of U', maxSteps: 20_000 });
        const uRowOf = (): { id: number; status: string } | undefined => sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { id: number; status: string } | undefined;
        await driveBlocks(sc, { forMs: 60_000, held: new Set(), until: () => uRowOf() !== undefined });
        const uRow = uRowOf();
        if (!uRow || uRow.status !== 'pending') throw new Error(`no pending buy row for U (${JSON.stringify(uRow)})`);
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
        const { getStuckWallets } = await import('../../../src/utils/nonceAuthority');
        const wallet = sc.wallet.address.toLowerCase();
        const held = new Set<string>();
        const fromSell = sc.node.submitted.length;
        const uSellOf = (): Submitted | undefined => sc.node.submitted.slice(fromSell).find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
        let uDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, u.dex, u.token, null, { kind: 'trade', tradeId: uRow.id }, RUG).then((v) => (uDone = v), () => (uDone = 'threw'));
        await driveBlocks(sc, { forMs: 60_000, held, until: () => uSellOf() !== undefined, holdIf: (s) => s === uSellOf() });
        const uSell = uSellOf();
        if (!uSell) throw new Error('U\'s anti-rug sell was not sent');
        const uNonce = uSell.tx.nonce;
        // Setup fact: U's sell bids under the anti-rug ceiling (a valid self-replacement would fit).
        expect(uSell.tx.maxFeePerGas! * 2n).toBeLessThan(gweiWei(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI!));
        const fromBroadcast = harnessState().broadcasts.length;
        const alertFrom = recordedAlerts().length;
        const fromT = sc.node.submitted.length;
        let tDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: tRow.id }, RUG).then((v) => (tDone = v), () => (tDone = 'threw'));
        // U's sell settles for 30 s (inside its 60 s wait bound) with T's exit queued behind it.
        let stuckSeen = 0;
        await driveBlocks(sc, { forMs: 30_000, held, until: () => {
            stuckSeen += getStuckWallets().length;
            return false;
        } });
        const tOnUNonce = sc.node.submitted.slice(fromT).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.nonce === uNonce && s.hash !== uSell.hash);
        // Then the node mines U's sell, before its wait bound.
        held.delete(uSell.hash);
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => uDone !== undefined && tDone !== undefined && walletAccepted(sc, held).length === 0 });

        expect(stuckSeen).toBe(0);
        expect(getStuckWallets()).toEqual([]);
        expect(opLogged('tx.stuck.antirug-blocked')).toBe(false);
        expect(opLogged('tx.stuck.ceiling')).toBe(false);
        expect(recordedAlerts().slice(alertFrom).filter((a) => /ANTI-RUG BLOCKED BY STUCK NONCE|STUCK/i.test(a.message))).toEqual([]);
        expect(opLogged('tx.takeover.lend')).toBe(false);
        expect(tOnUNonce).toEqual([]);
        expect(sc.node.statusOf(uSell.hash)).toBe('mined');
        const tFirst = sc.node.submitted.slice(fromT).filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.hash !== uSell.hash).sort((a, b) => a.tx.nonce - b.tx.nonce)[0];
        expect(tFirst?.tx.nonce).toBe(uNonce + 1);
        expect(tDone).toBe(true);
        expect(exitFiredSince(fromBroadcast, tRow.id).map((e) => e.success)).toEqual([true]);
    });

    it('promoted-routine-exit-takes-settling-buy: a routine exit of T queued behind a settling snipe buy of U, promoted when anti-rug fires on T, is lent the nonce and signs T\'s first transaction on it at the takeover bid', async () => {
        const w = await heldTAndSettlingU('base');
        const { sc } = w;
        const antiRugCeiling = gweiWei(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        await driveBlocks(sc, { forMs: 3_000, held: w.held });
        // A routine full exit of T (stop-loss) queues for the wallet lock behind the settling buy.
        const fromBroadcast = harnessState().broadcasts.length;
        let routine: boolean | 'threw' | undefined;
        sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId: w.tradeId }, 'triage AUD-TX-002 promoted routine exit').then((v) => (routine = v), () => (routine = 'threw'));
        await driveBlocks(sc, { forMs: 4_000, held: w.held });
        expect(tSends(w, { from: 0, at: 0, alertFrom: 0, settled: () => false, result: () => undefined }).filter((s) => s.tx.nonce >= w.stuckNonce)).toEqual([]);
        const d = await dispatchAntiRug(w);
        await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && routine !== undefined && walletAccepted(sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        const tAll = tSends(w, { from: 0, at: 0, alertFrom: 0, settled: () => false, result: () => undefined }).filter((s) => s.tx.nonce >= w.stuckNonce).sort((a, b) => a.tx.nonce - b.tx.nonce);

        expect(opEntries('tx.takeover.lend').map((e) => e.takenBy)).toEqual(['antirug.approve']);
        expect(r.taker).toBeDefined();
        expect(tAll[0]?.hash).toBe(r.taker!.hash);
        expect(bumped(w.buy.tx.maxFeePerGas, r.taker!.tx.maxFeePerGas)).toBe(true);
        expect(bumped(w.buy.tx.maxPriorityFeePerGas, r.taker!.tx.maxPriorityFeePerGas)).toBe(true);
        expect(atMost(r.taker!.tx.maxFeePerGas, antiRugCeiling)).toBe(true);
        expect(r.buyOutcome).toBe('NONCE_LOCK_PREEMPTED:nonce-takeover');
        expect(r.intentState).toBe('not-landed');
        expect(routine).toBe(true);
        expect(exitFiredSince(fromBroadcast, w.tradeId).map((e) => e.success)).toEqual([true]);
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 24 plan 24-12 Task 11 (AUD-BUY-025; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): the
// deliberate public buy settles through the one settle helper (bounded wait, same-nonce replacement
// capped by the buy leg's ceilings, the lock kept until the nonce settles), and on the ETH chain,
// whose anti-rug sells go through the Flashbots strategy, a queued anti-rug exit takes its settling
// nonce over with a bundle transaction signed on it (plan check round 2: every other D-57/D-58 claim
// runs on a passthrough chain). One ETH V2 token T on one wallet: a held, armed position of T, and a
// deliberate buy of more T (an operator adding to a position) whose two private attempts miss and
// whose public leg is held unmined. T's router allowance is already in place (as after an earlier
// approval, or 24-16's approve-at-buy), so the anti-rug exit's first transaction is its sell bundle
// (its approval acquisition signs nothing and leaves the grant unsettled for the sell acquisition).
// Every outcome is read within a bounded fake-time window.
// ---------------------------------------------------------------------------------------------

const ETH_BLOCK_MS = 12_000;

// A Transaction recovers its sender from the signature on every read of `from` (slow over a long
// drive): each submission's sender is read once.
const SENDER_OF = new WeakMap<Submitted, string>();
function senderOf(s: Submitted): string {
    let from = SENDER_OF.get(s);
    if (from === undefined) {
        from = (s.tx.from ?? '').toLowerCase();
        SENDER_OF.set(s, from);
    }
    return from;
}

/**
 * Drive an ETH scenario one 50 ms fake step at a time for `forMs` (or until `until`): the wallet's
 * accepted public transactions but the `held` ones are mined in the next block, as the network
 * would; each bundle transaction gets one slot (12 s) from when it was first seen, then a block is
 * mined that holds the newest bundle transaction per nonce targeting it ('land') or none ('miss');
 * with nothing pending, an empty block every 12 s keeps the chain moving.
 */
async function driveEth(sc: Scenario, opts: { forMs: number; held: ReadonlySet<string>; mode: 'land' | 'miss'; until?: () => boolean }): Promise<boolean> {
    const { node } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const slotStart = new Map<string, number>();
    const end = Date.now() + opts.forMs;
    let lastBlockAt = Date.now();
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(50, 50);
        const waiting = node.submitted.filter((s) => s.status === 'accepted' && senderOf(s) === wallet);
        for (const s of waiting) if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
        const publicTxs = waiting.filter((s) => s.route === 'public' && !opts.held.has(s.hash)).map((s) => s.hash);
        const bundled = waiting.filter((s) => s.route === 'bundle');
        for (const s of bundled) if (!slotStart.has(s.hash)) slotStart.set(s.hash, Date.now());
        const due = bundled.filter((s) => Date.now() - slotStart.get(s.hash)! >= ETH_BLOCK_MS);
        if (publicTxs.length > 0) {
            node.mine({ include: publicTxs });
            lastBlockAt = Date.now();
        } else if (due.length > 0) {
            const next = node.head + 1;
            const byNonce = new Map<number, Submitted>();
            if (opts.mode === 'land') for (const s of bundled) if (s.targetBlocks.includes(next)) byNonce.set(s.tx.nonce, s);
            node.mine({ include: [...byNonce.values()].sort((a, b) => a.tx.nonce - b.tx.nonce).map((s) => s.hash) });
            for (const s of due) slotStart.set(s.hash, Date.now());
            lastBlockAt = Date.now();
        } else if (bundled.length === 0 && Date.now() - lastBlockAt >= ETH_BLOCK_MS) {
            node.mine({ include: [] });
            lastBlockAt = Date.now();
        }
    }
    return opts.until?.() ?? false;
}

interface DeliberateWorld {
    sc: Scenario<'v2'>;
    tradeId: number;
    heldBuyHash: string;
    buy: Promise<string | null>;
    buyResult(): string | null | 'threw' | undefined;
    publicSend: Submitted;
    stuckNonce: number;
    held: Set<string>;
}

/** A held, armed ETH V2 position of T (allowance in place), then a deliberate buy of T up to its public send, held unmined. */
async function heldTAndDeliberatePublic(overrides: Record<string, string> = {}): Promise<DeliberateWorld> {
    seenAt.clear();
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', ...overrides } });
    expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    const pos = await heldPosition(sc);
    const heldBuyHash = (sc.graph.db.prepare("SELECT tx_hash AS h FROM trades WHERE id = ?").get(pos.tradeId) as { h: string }).h;
    // T's router allowance is in place (see the block header).
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    const { buy, publicSend } = await deliberatePublicSent(sc);
    let buyResult: string | null | 'threw' | undefined;
    buy.then(
        (v) => (buyResult = v),
        () => (buyResult = 'threw'),
    );
    expect(publicSend.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held public buy holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(publicSend.tx.nonce);
    seenAt.set(publicSend.hash, Date.now());
    return { sc, tradeId: pos.tradeId, heldBuyHash, buy, buyResult: () => buyResult, publicSend, stuckNonce: publicSend.tx.nonce, held: new Set([publicSend.hash]) };
}

/** T's anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
async function dispatchEthAntiRug(w: DeliberateWorld): Promise<Dispatch> {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
    const from = w.sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, null, { kind: 'trade', tradeId: w.tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, settled: () => result !== undefined, result: () => result };
}

/** The deliberate buy's outcome, from its log line (a preemption) or its result. */
function deliberateOutcome(w: DeliberateWorld): string {
    const preempted = opEntries('buy.preempted-by-antirug').find((e) => e.kind === 'deliberate');
    if (preempted) return `NONCE_LOCK_PREEMPTED:${String(preempted.via ?? 'other')}`;
    const r = w.buyResult();
    return r === undefined ? 'unsettled' : r === null ? 'null' : r === 'threw' ? 'threw' : 'landed';
}

describe('AUD-BUY-025 (D-04, D-05, D-57, D-58): the deliberate public buy settles through the helper; on the Flashbots-strategy ETH chain an anti-rug bundle takes its settling nonce over', () => {
    it('stuck-then-replaced deliberate public buy: unmined at PUBLIC_TX_WAIT_MS, it is resent on the same nonce at least 12.5% higher on both fee fields, capped by the buy leg ceiling, and the wallet lock is held until that nonce settles', async () => {
        // The buy ceiling sits above the 12.5% bump of the first bid (21 gwei: 2 x the 10 gwei base fee
        // + the 1 gwei tip), and the market at the bound is above the ceiling, so the replacement is capped at it.
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_MAX_GAS_PRICE_GWEI: '24' } });
        const ceiling = gweiWei('24');
        seenAt.clear();
        const { buy, publicSend } = await deliberatePublicSent(sc);
        let result: string | null | 'threw' | undefined;
        buy.then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        const stuckNonce = publicSend.tx.nonce;
        expect(publicSend.tx.maxFeePerGas).toBe(gweiWei('21'));
        const held = new Set([publicSend.hash]);
        const probe = await probeWalletLock(sc);
        await driveEth(sc, { forMs: 40_000, held, mode: 'miss' });
        // The base fee rises to 12.5 gwei: the market bid (2 x base + tip, 26 gwei) is above the ceiling.
        sc.node.mine({ include: [], baseFeePerGas: gweiWei('12.5') });
        expect(probe.started()).toBe(false);
        await driveEth(sc, { forMs: 3 * 60_000, held, mode: 'miss', until: () => result !== undefined && probe.started() });

        const replacements = walletPublicSends(sc).filter((s) => s.tx.nonce === stuckNonce && s.hash !== publicSend.hash);
        expect(replacements).toHaveLength(1);
        const [replacement] = replacements;
        expect(replacement.tx.data).toBe(publicSend.tx.data);
        expect(replacement.tx.value).toBe(publicSend.tx.value);
        expect(bumped(publicSend.tx.maxFeePerGas, replacement.tx.maxFeePerGas)).toBe(true);
        expect(bumped(publicSend.tx.maxPriorityFeePerGas, replacement.tx.maxPriorityFeePerGas)).toBe(true);
        expect(replacement.tx.maxFeePerGas).toBe(ceiling);
        expect(seenAt.get(replacement.hash)! - seenAt.get(publicSend.hash)!).toBeGreaterThanOrEqual(SETTLE_WAIT_MS);
        expect(opEntries('tx.replaced.stuck').map((o) => o.hash)).toEqual([replacement.hash]);
        expect(sc.node.statusOf(publicSend.hash)).toBe('replaced');
        expect(sc.node.statusOf(replacement.hash)).toBe('mined');
        expect(sc.node.succeeded(replacement.hash)).toBe(true);
        // The lock was held until the nonce settled: the later operation started with the nonce mined.
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        expect(stuckNonceSettled(probe, stuckNonce)).toBe(true);
        expect(result).toBe(replacement.hash);
        expect(sc.graph.db.prepare("SELECT tx_hash AS h FROM trades WHERE action = 'buy'").all()).toEqual([{ h: replacement.hash }]);
    });

    it('antirug-waits-behind-ceiling-stuck-deliberate-buy: an anti-rug exit of a held position queued behind a deliberate public buy stuck at ETH_MAX_GAS_PRICE_GWEI takes the stuck nonce with a Flashbots bundle transaction signed on it', async (ctx) => {
        // The routine ceiling sits under the public leg's normal bid (21 gwei), so it is sent clamped at
        // 15 gwei and no 12.5% replacement fits under it.
        const w = await heldTAndDeliberatePublic({ ETH_MAX_GAS_PRICE_GWEI: '15' });
        const antiRugCeiling = gweiWei(process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        // Setup facts: the public leg bids exactly the routine ceiling, and its wait bound elapses unmined.
        expect(w.publicSend.tx.maxFeePerGas).toBe(gweiWei('15'));
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const d = await dispatchEthAntiRug(w);
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        // Reachability (true under the bug and every fix): the anti-rug exit of T was dispatched live.
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const taker = sellsSince(w.sc, d.from).find((s) => s.tx.nonce === w.stuckNonce);
        const alertsNamingBoth = taker ? recordedAlerts().slice(d.alertFrom).filter((a) => a.message.includes(w.publicSend.hash) && a.message.includes(taker.hash)).length : 0;
        const tradesRows = (w.sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy' AND tx_hash != ?").get(w.heldBuyHash) as { n: number }).n;

        // closes-finding: AUD-BUY-025
        fixedBug(ctx, 'AUD-BUY-025', {
            claim: 'antirug-waits-behind-ceiling-stuck-deliberate-buy',
            correct: { takerRoute: 'flashbots', bundleTxNonce: w.stuckNonce, antiRugSignedOnStuckNonce: true, maxFeeAtLeast1125: true, tipAtLeast1125: true, maxFeeWithinAntirugCeiling: true, deliberateOutcome: 'NONCE_LOCK_PREEMPTED:nonce-takeover', tradesRows: 0, alertsNamingBoth: 1 },
            actual: {
                takerRoute: taker === undefined ? null : taker.route === 'bundle' ? 'flashbots' : taker.route,
                bundleTxNonce: taker?.route === 'bundle' ? taker.tx.nonce : null,
                antiRugSignedOnStuckNonce: taker !== undefined,
                maxFeeAtLeast1125: bumped(w.publicSend.tx.maxFeePerGas, taker?.tx.maxFeePerGas),
                tipAtLeast1125: bumped(w.publicSend.tx.maxPriorityFeePerGas, taker?.tx.maxPriorityFeePerGas),
                maxFeeWithinAntirugCeiling: atMost(taker?.tx.maxFeePerGas, antiRugCeiling),
                deliberateOutcome: deliberateOutcome(w),
                tradesRows,
                alertsNamingBoth,
            },
        });
    });

    it('missed takeover bundle: the anti-rug bundle on the settling deliberate nonce misses its target blocks; the grant stays unsettled (back to the settle, the lock kept), and the next anti-rug attempt keeps the pinned nonce and the bid floor', async () => {
        const w = await heldTAndDeliberatePublic({ ETH_MAX_GAS_PRICE_GWEI: '15' });
        const antiRugCeiling = gweiWei(process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI!);
        const { getStuckWallets } = await import('../../../src/utils/nonceAuthority');
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        const d1 = await dispatchEthAntiRug(w);
        // Every bundle misses while the first dispatch runs: its watchdog ends the dispatch at
        // WATCHDOG_BUDGET_MS, and the exit body it started runs on to its end (the private attempt is
        // decided, then its aborted public fallback leaves the position held: exit.failed.held).
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'miss', until: () => d1.settled() && opLogged('exit.failed.held') });
        expect(d1.result()).toBe(false);
        expect(opLogged('antirug.exit.bounded-abort')).toBe(true);
        const first = sellsSince(w.sc, d1.from);
        expect(first.length).toBeGreaterThan(0);
        expect(first.every((s) => s.route === 'bundle' && s.tx.nonce === w.stuckNonce && w.sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(opLogged('tx.takeover.not-landed')).toBe(true);
        // The grant came back to the settling deliberate buy unsettled; nothing settled it taken.
        const returned = opEntries('tx.takeover.returned').map((e) => e.status);
        expect(returned.length).toBeGreaterThan(0);
        expect(returned.every((s) => s === 'unused')).toBe(true);
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        expect(w.sc.node.statusOf(w.publicSend.hash)).toBe('accepted');
        expect(w.buyResult()).toBeUndefined();
        expect(getStuckWallets().map((s) => s.nonce)).toEqual([w.stuckNonce]);
        // The next anti-rug attempt (a second dispatch, standing in for 24-19's D-40 per-block retry).
        const d2 = await dispatchEthAntiRug(w);
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d2.settled() && w.buyResult() !== undefined });
        const second = sellsSince(w.sc, d2.from);
        expect(second.length).toBeGreaterThan(0);
        const [next] = second;
        expect(next.route).toBe('bundle');
        expect(next.tx.nonce).toBe(w.stuckNonce);
        expect(bumped(w.publicSend.tx.maxFeePerGas, next.tx.maxFeePerGas)).toBe(true);
        expect(bumped(w.publicSend.tx.maxPriorityFeePerGas, next.tx.maxPriorityFeePerGas)).toBe(true);
        expect(atMost(next.tx.maxFeePerGas, antiRugCeiling)).toBe(true);
        expect(w.sc.node.statusOf(next.hash)).toBe('mined');
        expect(d2.result()).toBe(true);
        expect(deliberateOutcome(w)).toBe('NONCE_LOCK_PREEMPTED:nonce-takeover');
        expect(getStuckWallets()).toEqual([]);
    });
});
