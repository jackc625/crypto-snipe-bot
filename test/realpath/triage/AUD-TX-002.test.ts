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
import { MaxUint256, Transaction, id, parseEther } from 'ethers';
import { encodeResult, harnessState, revertReason, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, expectStillPending, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, refuseApproveAtBuy, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { approvalsSubmitted, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { secondV2Launch, type SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import { secondLaunch, type SecondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { exitFiredSince } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { missBundlesUntil, pendingWindow, probeWalletLock, settleAntiRugArming, type LockProbe } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

/** The stated window: 30 minutes of fake time, a block every 12 s (150 blocks). */
const WINDOW_MS = 30 * 60_000;
// Phase 24 plan 24-05 (AUD-TX-003 commit A, OD-17, D-06): a lock waiter is now dropped at its lane's
// bound (NONCE_LOCK_WAIT_MS, 450 s by default), so the probe, the later operation for the wallet,
// would stop waiting inside the 30-minute window. The three window tests set the routine bound to
// the spec's maximum (60 minutes), above the window, so the probe still waits the whole window and
// still shows whether the stuck wait keeps the wallet lock (each claim's meaning is unchanged).
const PROBE_BOUND = { NONCE_LOCK_WAIT_MS: '3600000' };

function msgLogged(msg: string, from = 0): boolean {
    return recordedLogs()
        .slice(from)
        .some((l) => l.msg === msg);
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
    const buy = must(sc.node.submitted[0], 'buy');
    if (buy.route !== 'public') throw new Error(`baseSnipeSent: expected the passthrough buy on the public route, got ${buy.route}`);
    return buy;
}

/** A deliberate ETH V2 buy whose two private attempts are not included, run up to its public send. */
/**
 * Plan 24-13 continuation (operator ruling D-70): a deliberate buy of a token the chain still holds is
 * refused, so a case that holds T and makes a deliberate buy buys a second token B (secondLaunch: B on the
 * other ETH V2 DEX than the scenario's), whose factory answers getPair for its pair and whose router
 * answers the public leg's fee-on-transfer swap (constant product, as the fixture's swapExactETHForTokens).
 */
function deliberateTokenB(sc: Scenario<'v2'>): SecondLaunch {
    const b = secondLaunch(sc);
    sc.node.setRead(b.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [b.pair]));
    sc.node.setRead(b.dex.routerAddress, 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)', ({ args, value }) => {
        const p = args[1] as string[];
        if (p.length !== 2 || must(p[0], 'p[0]').toLowerCase() !== sc.weth.toLowerCase() || must(p[1], 'p[1]').toLowerCase() !== b.token.toLowerCase())
            return revertReason('UniswapV2Router: INVALID_PATH');
        if ((args[3] as bigint) < BigInt(Math.floor(Date.now() / 1000))) return revertReason('UniswapV2Router: EXPIRED');
        const out = (value * 997n * b.reserves.token) / (b.reserves.weth * 1000n + value * 997n);
        if (out < (args[0] as bigint)) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
        return '0x';
    });
    return b;
}

async function deliberatePublicSent(
    sc: Scenario<'v2'>,
    target?: SecondLaunch,
): Promise<{ buy: Promise<string | null>; publicSend: Submitted; settled: () => boolean }> {
    // The pair already exists (a deliberate buy is made on a live pair); the factory answers getPair
    // for it, as the real one does, for the record-and-arm step (deliberateTokenB sets B's).
    if (!target) sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const buy = target
        ? sc.graph.bot.executeDeliberateBuy(sc.ctx, target.token, parseEther(sc.ctx.chain.snipeAmount), target.dex)
        : sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther(sc.ctx.chain.snipeAmount), sc.dex);
    let settled = false;
    buy.then(
        () => (settled = true),
        () => (settled = true),
    );
    await missBundlesUntil(sc, { until: () => walletPublicSends(sc).length > 0 || settled, what: 'the deliberate buy reaching its public send' });
    const sends = walletPublicSends(sc);
    if (sends.length !== 1) throw new Error(`deliberatePublicSent: expected one public send, got ${sends.length} (settled ${String(settled)})`);
    return { buy, publicSend: must(sends[0], 'the public send'), settled: () => settled };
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
        expect(must(result.settledAfterMs, 'result.settledAfterMs')).toBeLessThanOrEqual(2 * 60_000);
        const replacement = must(sc.node.submitted[1], 'replacement');
        expect(sc.node.submitted).toHaveLength(2);
        expect(replacement.tx.nonce).toBe(stuckNonce);
        expect(replacement.tx.data).toBe(buy.tx.data);
        expect(must(replacement.tx.maxFeePerGas, 'replacement.tx.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(buy.tx.maxFeePerGas, 'buy.tx.maxFeePerGas') * 9n,
        );
        expect(must(replacement.tx.maxPriorityFeePerGas, 'replacement.tx.maxPriorityFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(buy.tx.maxPriorityFeePerGas, 'buy.tx.maxPriorityFeePerGas') * 9n,
        );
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
        expect(must(probe.startedAt(), 'probe.startedAt()')).toBeGreaterThanOrEqual(thirdBlockAt);
        expect(msgLogged('TX confirmed')).toBe(true);
        // The handler goes on to record and arm the position.
        await stepUntilTrue(() => opLogged('exit.monitor.started') && subscribedTo(sc, sc.pair), {
            what: 'the base V3 position being armed',
            maxSteps: 20_000,
        });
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
        expect(must(result.settledAfterMs, 'result.settledAfterMs')).toBeLessThanOrEqual(2 * 60_000);
        expect(opLogged('buy.private.not-landed')).toBe(true);
        expect(opLogged('buy.fallback.public.submit')).toBe(true);
        const replacements = walletPublicSends(sc).filter((s) => s.hash !== publicSend.hash);
        expect(replacements).toHaveLength(1);
        const replacement = must(replacements[0], 'replacement');
        expect(replacement.tx.nonce).toBe(stuckNonce);
        expect(replacement.tx.data).toBe(publicSend.tx.data);
        expect(must(replacement.tx.maxFeePerGas, 'replacement.tx.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(publicSend.tx.maxFeePerGas, 'publicSend.tx.maxFeePerGas') * 9n,
        );
        expect(must(replacement.tx.maxPriorityFeePerGas, 'replacement.tx.maxPriorityFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(publicSend.tx.maxPriorityFeePerGas, 'publicSend.tx.maxPriorityFeePerGas') * 9n,
        );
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

    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31; AUD-EXIT-009 fixed by 24-12, D-04, D-05): an exit's
    // approval is private on a chain with a private route since D-31, so this case and its control run
    // on base, a public-only (passthrough) chain, where the exit-time approval is still the public send
    // settled inside the exit's approval wrap (AUD-EXIT-009's site); the buy's own approval is refused
    // once (refuseApproveAtBuy) so the exit must approve, as before approve-at-buy. Was: an ETH V2
    // position, whose exit approval was public before D-31. Claim, correct and actual are unchanged.
    it('approval-wait-holds-wallet-lock: an exit whose approval is never mined keeps the wallet lock, and a later operation for the wallet does not start within a 30-minute fake-time window (150 blocks)', async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: PROBE_BOUND });
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        // The token's approve answers true to an eth_call or estimate, as a real ERC-20 does.
        sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
        refuseApproveAtBuy(sc);
        const pos = await heldPosition(sc);
        const fromSubmit = sc.node.submitted.length;
        const exit = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            sc.feeTier,
            'stop-loss',
            { kind: 'trade', tradeId: pos.tradeId },
            'triage AUD-EXIT-009',
        );
        let exitSettled = false;
        exit.then(
            () => (exitSettled = true),
            () => (exitSettled = true),
        );
        await stepUntilTrue(() => walletPublicSends(sc, fromSubmit).length > 0 || exitSettled, { what: 'the exit sending its approval', maxSteps: 20_000 });
        const approve = must(approvalsSubmitted(sc).filter((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit)[0], 'approve');
        sc.node.neverMine(approve.hash);
        const stuckNonce = submittedNonce(sc, approve.hash);
        // Setup fact, true under the bug and every fix: the stuck transaction holds the wallet's next nonce.
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        const probe = await probeWalletLock(sc);
        const result = await pendingWindow(sc, probe, { windowMs: WINDOW_MS, what: 'the later operation for the wallet (AUD-EXIT-009 site)' });

        // closes-finding: AUD-EXIT-009
        fixedBug(ctx, 'AUD-EXIT-009', {
            claim: 'approval-wait-holds-wallet-lock',
            correct: { laterOperationStartedInWindow: true, stuckNonceSettledBeforeRelease: true },
            actual: { laterOperationStartedInWindow: result.settledAfterMs !== null, stuckNonceSettledBeforeRelease: stuckNonceSettled(probe, stuckNonce) },
        });

        // The window, and what the bot did in it (each line replaces a pin of the buggy shape): the
        // approval's settle gave up waiting at PUBLIC_TX_WAIT_MS, resent it on the same nonce with both
        // fee fields at least 12.5% higher (one tx.replaced.stuck), the replacement mined in the next
        // block, and only then was the wallet lock released; the exit then went on to its sell.
        expect(result.settledAfterMs).not.toBeNull();
        expect(must(result.settledAfterMs, 'result.settledAfterMs')).toBeLessThanOrEqual(2 * 60_000);
        expect(approve.spender).toBe(sellRouterOf(sc));
        const replacements = walletPublicSends(sc, fromSubmit).filter((s) => s.tx.nonce === stuckNonce && s.hash !== approve.hash);
        expect(replacements).toHaveLength(1);
        const replacement = must(replacements[0], 'replacement');
        expect(replacement.tx.data).toBe(
            must(
                sc.node.submitted.find((s) => s.hash === approve.hash),
                'sc.node.submitted.find((s) => s.hash === approve.hash)',
            ).tx.data,
        );
        expect(must(replacement.tx.maxFeePerGas, 'replacement.tx.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(
                must(
                    sc.node.submitted.find((s) => s.hash === approve.hash),
                    'sc.node.submitted.find((s) => s.hash === approve.hash)',
                ).tx.maxFeePerGas,
                'sc.node.submitted.find((s) => s.hash === approve.hash).tx.maxFeePerGas',
            ) * 9n,
        );
        expect(must(replacement.tx.maxPriorityFeePerGas, 'replacement.tx.maxPriorityFeePerGas') * 8n).toBeGreaterThanOrEqual(
            must(
                must(
                    sc.node.submitted.find((s) => s.hash === approve.hash),
                    'sc.node.submitted.find((s) => s.hash === approve.hash)',
                ).tx.maxPriorityFeePerGas,
                'sc.node.submitted.find((s) => s.hash === approve.hash).tx.maxPriorityFeePerGas',
            ) * 9n,
        );
        expect(opEntries('tx.replaced.stuck').map((o) => o.hash)).toEqual([replacement.hash]);
        expect(sc.node.statusOf(approve.hash)).toBe('replaced');
        expect(sc.node.statusOf(replacement.hash)).toBe('mined');
        expect(await probe.promise).toBe('probe-ran');
        await stepUntilTrue(() => opLogged('exit.full.submitted') || exitSettled, { what: 'the exit going on to its sell', maxSteps: 20_000 });
        expect(opEntries('exit.full.submitted').map((o) => o.reason)).toEqual(['stop-loss']);
        expect(buyRow(sc)?.status).toBe('pending');
        // The exit's private sell lands and the exit ends; the token's sell lock is released with it (was:
        // the never-settling wait pinned the sell lock, so another exit of the token was refused).
        await driveChain(sc, { mode: 'land', until: () => exitSettled, what: 'the exit completing' });
        const lockFree = sc.graph.exitManager.tryAcquireSellLock(sc.chain, sc.token) !== null;
        if (lockFree) sc.graph.exitManager.releaseSellLock(sc.chain, sc.token);
        expect(lockFree).toBe(true);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('control (AUD-EXIT-009 site): the same exit, its approval mined with three confirmations, frees the wallet lock, the later operation starts and the exit sells', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3' });
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        // The token's approve answers true to an eth_call or estimate, as a real ERC-20 does.
        sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
        refuseApproveAtBuy(sc);
        const pos = await heldPosition(sc);
        const fromSubmit = sc.node.submitted.length;
        const exit = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            sc.feeTier,
            'stop-loss',
            { kind: 'trade', tradeId: pos.tradeId },
            'triage AUD-EXIT-009 control',
        );
        let exitResult: boolean | undefined;
        const exitDone = exit.then((v) => (exitResult = v));
        await stepUntilTrue(() => walletPublicSends(sc, fromSubmit).length > 0, { what: 'the exit sending its approval', maxSteps: 20_000 });
        const approve = must(walletPublicSends(sc, fromSubmit)[0], 'approve');
        const probe = await probeWalletLock(sc);
        await expectStillPending(probe.promise, 12_000, { what: 'the later operation while the approval is unmined' });
        mineWithThreeConfirmations(sc, approve.hash);
        expect(await stepUntil(probe.promise, { maxSteps: 20_000 })).toBe('probe-ran');
        // The exit then takes the lock again for its private sell, which lands.
        await driveChain(sc, { mode: 'land', until: () => exitResult !== undefined, what: 'the exit completing' });
        await exitDone;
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
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};

/** Decimal gwei text to wei (at most 9 decimals). */
function gweiWei(text: string): bigint {
    const [i, f = ''] = text.split('.');
    return BigInt(must(i, 'the integer part')) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

/** The wallet's public transactions the node holds as accepted, but those in `held`. */
function walletAccepted(sc: Scenario, held: ReadonlySet<string>): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => s.route === 'public' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === w && !held.has(s.hash))
        .map((s) => s.hash);
}

/** Fake time at which the test first saw each accepted transaction (to the block time). */
const seenAt = new Map<string, number>();

/**
 * Drive the chain one block per block time for `forMs` of fake time (or until `until` holds): each
 * block includes every accepted public transaction of the wallet except the `held` ones, as the
 * network would. Returns whether `until` held.
 */
async function driveBlocks(
    sc: Scenario,
    opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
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
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): T's exit approves first in these cases (the
    // takeover of the settling nonce by T's approval wrap), so T's own approve-at-buy is refused once.
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy: tBuy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldTAndSettlingU: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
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
    const buy = must(uBuySends(sc, u, from)[0], 'buy');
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
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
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
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
    const buyOutcome = preempted ? `NONCE_LOCK_PREEMPTED:${String(preempted.via ?? 'other')}` : tradeU.n > 0 ? 'landed' : 'unsettled';
    const intent = sc.graph.db.prepare('SELECT state, resolution_reason AS reason FROM buy_intents WHERE token = ? ORDER BY id DESC LIMIT 1').get(u.token) as
        { state: string; reason: string | null } | undefined;
    const { canSnipe } = await import('../../../src/risk/riskManager.ts');
    const risk = canSnipe(sc.ctx.chain.name, sc.ctx.chain.snipeAmount, sc.ctx.chain.maxCapital);
    const alertsNamingBoth = taker
        ? recordedAlerts()
              .slice(d.alertFrom)
              .filter((a) => a.message.includes(w.buy.hash) && a.message.includes(taker.hash)).length
        : 0;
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
        const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        // Setup fact: the buy is priced far under the routine ceiling, so the D-05 ladder could replace it many times.
        expect(must(w.buy.tx.maxFeePerGas, 'w.buy.tx.maxFeePerGas') * 4n).toBeLessThan(
            gweiWei(must(process.env.BASE_MAX_GAS_PRICE_GWEI, 'process.env.BASE_MAX_GAS_PRICE_GWEI')),
        );
        await driveBlocks(w.sc, { forMs: 5_000, held: w.held });
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        // Reachability (true under the bug and every fix): the anti-rug exit of T was dispatched live.
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-takes-settling-buy-below-ceiling',
            // prettier-ignore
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
        const antiRugCeiling = gweiWei(must(process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        // Setup facts: a legacy transaction, priced far under the routine ceiling.
        expect(w.buy.tx.type).toBe(0);
        expect(must(w.buy.tx.gasPrice, 'w.buy.tx.gasPrice') * 4n).toBeLessThan(
            gweiWei(must(process.env.BSC_MAX_GAS_PRICE_GWEI, 'process.env.BSC_MAX_GAS_PRICE_GWEI')),
        );
        await driveBlocks(w.sc, { forMs: 6_000, held: w.held });
        const d = await dispatchAntiRug(w);
        await driveBlocks(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, until: () => d.settled() && walletAccepted(w.sc, w.held).length === 0 });
        const r = await takeoverReadout(w, d);
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);

        // closes-finding: AUD-TX-002
        fixedBug(ctx, 'AUD-TX-002', {
            claim: 'antirug-takes-settling-buy-below-ceiling-legacy',
            // prettier-ignore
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
        const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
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
            // prettier-ignore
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
        const antiRugCeiling = gweiWei(must(process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI'));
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
            // prettier-ignore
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

    it(
        "antirug-behind-unreplaceable-stuck-nonce-silent: an anti-rug exit queued behind another position's anti-rug sell stuck at the anti-rug ceiling (past its wait bound) takes nothing over, is told why (one blocked alert naming the nonce), fails at its watchdog, and signs on the next nonce once the stuck sell mines",
        { timeout: 60_000 },
        async (ctx) => {
            // Roles: U is the scenario's V3 token (its sell side fully answered), whose anti-rug sell gets
            // stuck; T is the second token (a mined V2 snipe), whose anti-rug exit queues behind it. The
            // anti-rug ceiling sits under U's sell normal bid, so the sell is sent clamped at it and no
            // replacement fits; the routine ceiling is under it by more than 1.125x (the boot rule).
            // Plan 24-27 (AUD-EXIT-032): T's first dispatch gives up at the anti-rug exit's own ladder bound
            // (exitGiveUpMs, 597 s on Base at test/.env.test), no longer at the 60 s floor. Both lock wait bounds
            // are raised past it for this case, so the watchdog, not the lock's wait bound, ends T's first wait,
            // and the routine probe is still queued when the stuck sell mines.
            const sc = await createScenario({
                chain: 'base',
                dexType: 'v3',
                overrides: {
                    BASE_ANTIRUG_LIVE_EXECUTE: 'true',
                    BASE_MAX_GAS_PRICE_GWEI: '0.013',
                    BASE_ANTIRUG_MAX_GAS_PRICE_GWEI: '0.015',
                    NONCE_LOCK_PRIORITY_WAIT_MS: '3600000',
                    NONCE_LOCK_WAIT_MS: '3600000',
                },
            });
            seenAt.clear();
            const giveUpMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug');
            const antiRugCeiling = gweiWei('0.015');
            await listen(sc);
            const { buy: uBuy } = await buyAndMine(sc);
            sc.node.mine({ include: [] });
            sc.node.mine({ include: [] });
            await waitAntiRugArmed(sc);
            const uRow = buyRow(sc);
            if (!uRow || uRow.status !== 'pending') throw new Error(`no pending buy row for U (${JSON.stringify(uRow)})`);
            installSellPath(sc, { bought: v3AmountOut(uBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            const t = secondV2Launch(sc);
            await t.listen();
            await driveBlocks(sc, { forMs: 31_000, held: new Set() });
            const fromT = sc.node.submitted.length;
            await t.fire();
            await stepUntilTrue(() => uBuySends(sc, t, fromT).length === 1, { what: 'the bot sending its snipe buy of T', maxSteps: 20_000 });
            const tRowOf = (): { id: number; status: string } | undefined =>
                sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(t.token) as
                    { id: number; status: string } | undefined;
            await driveBlocks(sc, { forMs: 60_000, held: new Set(), until: () => tRowOf() !== undefined && opEntries('exit.monitor.started').length >= 2 });
            const tRow = tRowOf();
            if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            const held = new Set<string>();
            const wallet = sc.wallet.address.toLowerCase();
            const fromU = sc.node.submitted.length;
            const uSellOf = (): Submitted | undefined =>
                sc.node.submitted
                    .slice(fromU)
                    .find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
            let uDone: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: uRow.id }, RUG).then(
                (v) => (uDone = v),
                () => (uDone = 'threw'),
            );
            // U's approval is mined; U's sell is held unmined from its first block on.
            await driveBlocks(sc, { forMs: 60_000, held, until: () => uSellOf() !== undefined, holdIf: (s) => s === uSellOf() });
            const uSell = uSellOf();
            if (!uSell) throw new Error("U's anti-rug sell was not sent");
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
            triggerAntiRugExit(sc.ctx, t.dex, t.token, null, { kind: 'trade', tradeId: tRow.id }, RUG).then(
                (v) => (first = v),
                () => (first = 'threw'),
            );
            await driveBlocks(sc, { forMs: giveUpMs + 60_000, held, until: () => first !== undefined });
            const tFirst = sc.node.submitted
                .slice(fromT1)
                .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() !== sc.dex.swapRouterAddress.toLowerCase());
            const blocked = recordedAlerts()
                .slice(alertFrom)
                .filter((a) => /ANTI-RUG BLOCKED BY STUCK NONCE/.test(a.message));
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
            triggerAntiRugExit(sc.ctx, t.dex, t.token, null, { kind: 'trade', tradeId: tRow.id }, RUG).then(
                (v) => (second = v),
                () => (second = 'threw'),
            );
            await driveBlocks(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => second !== undefined });
            const tSecond = sc.node.submitted.slice(fromT2).find((s) => (s.tx.from ?? '').toLowerCase() === wallet);

            // closes-finding: AUD-TX-002
            fixedBug(ctx, 'AUD-TX-002', {
                claim: 'antirug-behind-unreplaceable-stuck-nonce-silent',
                // prettier-ignore
                correct: { takeover: false, stuckOpHeldLock: true, blockedAlerts: 1, blockedAlertNamesNonce: true, firstDispatch: 'watchdog-aborted', secondDispatchSignedOnNonce: stuckNonce + 1 },
                actual: {
                    takeover: tFirst.some((s) => s.tx.nonce === stuckNonce),
                    stuckOpHeldLock,
                    blockedAlerts: blocked.length,
                    blockedAlertNamesNonce:
                        blocked.length > 0 && blocked.every((a) => a.message.includes(`nonce ${stuckNonce}`) && a.message.includes(uSell.hash)),
                    firstDispatch: watchdogAborted ? 'watchdog-aborted' : String(first),
                    secondDispatchSignedOnNonce: tSecond?.tx.nonce ?? null,
                },
            });
        },
    );
    // Plain cases (24-FIX-PROTOCOL.md section 3 step 4: they guard mechanisms the takeover commit
    // creates; each one's RED under its named mutation is recorded in the 24-12 SUMMARY).

    it("lost race through the real exit path: the settling buy of U mines before the lent nonce is signed; the buy lands with its trades row, T's anti-rug exit signs on the next nonce and succeeds, and no preemption or landed-not-ours alert is sent", async () => {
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
        await driveBlocks(sc, {
            forMs: TAKEOVER_WINDOW_MS,
            held: w.held,
            until: () => d.settled() && walletAccepted(sc, w.held).length === 0 && exitFiredSince(fromBroadcast, w.tradeId).length > 0,
        });

        expect(opEntries('tx.takeover.lend').length).toBe(1);
        expect(opEntries('tx.takeover.lost-race').length).toBe(1);
        expect(sc.node.statusOf(w.buy.hash)).toBe('mined');
        const uTrade = sc.graph.db.prepare("SELECT status FROM trades WHERE token = ? AND action = 'buy'").get(w.u.token) as { status: string } | undefined;
        expect(uTrade?.status).toBe('pending');
        await stepUntilTrue(() => subscribedTo(sc, w.u.pair), { what: "U's position being armed", maxSteps: 20_000 });
        const sends = tSends(w, d);
        expect(sends.length).toBeGreaterThan(0);
        expect(sends.every((s) => s.tx.nonce > w.stuckNonce)).toBe(true);
        expect(sends.every((s) => sc.node.statusOf(s.hash) === 'mined')).toBe(true);
        expect(d.result()).toBe(true);
        expect(exitFiredSince(fromBroadcast, w.tradeId).map((e) => e.success)).toEqual([true]);
        expect(
            recordedAlerts()
                .slice(d.alertFrom)
                .filter((a) => /TAKEN OVER BY ANTI-RUG|BUY PREEMPTED|landed-not-ours|LANDED NOT OURS/i.test(a.message)),
        ).toEqual([]);
        expect(opLogged('buy.preempted-by-antirug')).toBe(false);
    });

    it("healthy-antirug-settle-not-blocked: an anti-rug sell of U still settling under the anti-rug ceiling, with an anti-rug exit of T queued behind it, sets no stuck mark and sends no blocked alert; T signs on the next nonce once U's sell mines", async () => {
        // Roles: U is the second token (a mined V2 snipe) whose anti-rug sell settles; T is the
        // scenario's V3 token (its sell side fully answered) whose anti-rug exit queues behind it.
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { BASE_ANTIRUG_LIVE_EXECUTE: 'true' } });
        seenAt.clear();
        await listen(sc);
        const { buy: tBuy } = await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const tRow = buyRow(sc);
        if (!tRow || tRow.status !== 'pending') throw new Error(`no pending buy row for T (${JSON.stringify(tRow)})`);
        installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
        const u = secondV2Launch(sc);
        await u.listen();
        await driveBlocks(sc, { forMs: 31_000, held: new Set() });
        const fromU = sc.node.submitted.length;
        await u.fire();
        await stepUntilTrue(() => uBuySends(sc, u, fromU).length === 1, { what: 'the bot sending its snipe buy of U', maxSteps: 20_000 });
        const uRowOf = (): { id: number; status: string } | undefined =>
            sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { id: number; status: string } | undefined;
        await driveBlocks(sc, { forMs: 60_000, held: new Set(), until: () => uRowOf() !== undefined });
        const uRow = uRowOf();
        if (!uRow || uRow.status !== 'pending') throw new Error(`no pending buy row for U (${JSON.stringify(uRow)})`);
        const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
        const { getStuckWallets } = await import('../../../src/infra/concurrency/nonceAuthority.ts');
        const wallet = sc.wallet.address.toLowerCase();
        const held = new Set<string>();
        const fromSell = sc.node.submitted.length;
        const uSellOf = (): Submitted | undefined =>
            sc.node.submitted
                .slice(fromSell)
                .find((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
        let uDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, u.dex, u.token, null, { kind: 'trade', tradeId: uRow.id }, RUG).then(
            (v) => (uDone = v),
            () => (uDone = 'threw'),
        );
        await driveBlocks(sc, { forMs: 60_000, held, until: () => uSellOf() !== undefined, holdIf: (s) => s === uSellOf() });
        const uSell = uSellOf();
        if (!uSell) throw new Error("U's anti-rug sell was not sent");
        const uNonce = uSell.tx.nonce;
        // Setup fact: U's sell bids under the anti-rug ceiling (a valid self-replacement would fit).
        expect(must(uSell.tx.maxFeePerGas, 'uSell.tx.maxFeePerGas') * 2n).toBeLessThan(
            gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI')),
        );
        const fromBroadcast = harnessState().broadcasts.length;
        const alertFrom = recordedAlerts().length;
        const fromT = sc.node.submitted.length;
        let tDone: boolean | 'threw' | undefined;
        triggerAntiRugExit(sc.ctx, sc.dex, sc.token, sc.feeTier, { kind: 'trade', tradeId: tRow.id }, RUG).then(
            (v) => (tDone = v),
            () => (tDone = 'threw'),
        );
        // U's sell settles for 30 s (inside its 60 s wait bound) with T's exit queued behind it.
        let stuckSeen = 0;
        await driveBlocks(sc, {
            forMs: 30_000,
            held,
            until: () => {
                stuckSeen += getStuckWallets().length;
                return false;
            },
        });
        const tOnUNonce = sc.node.submitted
            .slice(fromT)
            .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.tx.nonce === uNonce && s.hash !== uSell.hash);
        // Then the node mines U's sell, before its wait bound.
        held.delete(uSell.hash);
        await driveBlocks(sc, {
            forMs: TAKEOVER_WINDOW_MS,
            held,
            until: () => uDone !== undefined && tDone !== undefined && walletAccepted(sc, held).length === 0,
        });

        expect(stuckSeen).toBe(0);
        expect(getStuckWallets()).toEqual([]);
        expect(opLogged('tx.stuck.antirug-blocked')).toBe(false);
        expect(opLogged('tx.stuck.ceiling')).toBe(false);
        expect(
            recordedAlerts()
                .slice(alertFrom)
                .filter((a) => /ANTI-RUG BLOCKED BY STUCK NONCE|STUCK/i.test(a.message)),
        ).toEqual([]);
        expect(opLogged('tx.takeover.lend')).toBe(false);
        expect(tOnUNonce).toEqual([]);
        expect(sc.node.statusOf(uSell.hash)).toBe('mined');
        const tFirst = sc.node.submitted
            .slice(fromT)
            .filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && s.hash !== uSell.hash)
            .sort((a, b) => a.tx.nonce - b.tx.nonce)[0];
        expect(tFirst?.tx.nonce).toBe(uNonce + 1);
        expect(tDone).toBe(true);
        expect(exitFiredSince(fromBroadcast, tRow.id).map((e) => e.success)).toEqual([true]);
    });

    it("promoted-routine-exit-takes-settling-buy: a routine exit of T queued behind a settling snipe buy of U, promoted when anti-rug fires on T, is lent the nonce and signs T's first transaction on it at the takeover bid", async () => {
        const w = await heldTAndSettlingU('base');
        const { sc } = w;
        const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        await driveBlocks(sc, { forMs: 3_000, held: w.held });
        // A routine full exit of T (stop-loss) queues for the wallet lock behind the settling buy.
        const fromBroadcast = harnessState().broadcasts.length;
        let routine: boolean | 'threw' | undefined;
        sc.graph.exitEngine
            .executeFullSell(
                sc.ctx,
                sc.dex,
                sc.token,
                sc.feeTier,
                'stop-loss',
                { kind: 'trade', tradeId: w.tradeId },
                'triage AUD-TX-002 promoted routine exit',
            )
            .then(
                (v) => (routine = v),
                () => (routine = 'threw'),
            );
        await driveBlocks(sc, { forMs: 4_000, held: w.held });
        expect(tSends(w, { from: 0, at: 0, alertFrom: 0, settled: () => false, result: () => undefined }).filter((s) => s.tx.nonce >= w.stuckNonce)).toEqual(
            [],
        );
        const d = await dispatchAntiRug(w);
        await driveBlocks(sc, {
            forMs: TAKEOVER_WINDOW_MS,
            held: w.held,
            until: () => d.settled() && routine !== undefined && walletAccepted(sc, w.held).length === 0,
        });
        const r = await takeoverReadout(w, d);
        const tAll = tSends(w, { from: 0, at: 0, alertFrom: 0, settled: () => false, result: () => undefined })
            .filter((s) => s.tx.nonce >= w.stuckNonce)
            .sort((a, b) => a.tx.nonce - b.tx.nonce);

        expect(opEntries('tx.takeover.lend').map((e) => e.takenBy)).toEqual(['antirug.approve']);
        expect(r.taker).toBeDefined();
        expect(tAll[0]?.hash).toBe(must(r.taker, 'r.taker').hash);
        expect(bumped(w.buy.tx.maxFeePerGas, must(r.taker, 'r.taker').tx.maxFeePerGas)).toBe(true);
        expect(bumped(w.buy.tx.maxPriorityFeePerGas, must(r.taker, 'r.taker').tx.maxPriorityFeePerGas)).toBe(true);
        expect(atMost(must(r.taker, 'r.taker').tx.maxFeePerGas, antiRugCeiling)).toBe(true);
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
        // A transaction whose nonce is already used can never be included (a real node drops it).
        const used = node.minedCount(sc.wallet.address);
        const waiting = node.submitted.filter((s) => s.status === 'accepted' && senderOf(s) === wallet && s.tx.nonce >= used);
        for (const s of waiting) if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
        // Only the wallet's next nonce can be included (a transaction behind a held one stays pending, as
        // at a real node); of several at that nonce, the newest.
        const nextPublic = waiting.filter((s) => s.route === 'public' && !opts.held.has(s.hash) && s.tx.nonce === used);
        const publicTxs = nextPublic.length > 0 ? [must(nextPublic[nextPublic.length - 1], 'nextPublic[nextPublic.length - 1]').hash] : [];
        const bundled = waiting.filter((s) => s.route === 'bundle');
        for (const s of bundled) if (!slotStart.has(s.hash)) slotStart.set(s.hash, Date.now());
        const due = bundled.filter((s) => Date.now() - must(slotStart.get(s.hash), 'slotStart.get(s.hash)') >= ETH_BLOCK_MS);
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
    buyResult(): string | null | undefined;
    publicSend: Submitted;
    stuckNonce: number;
    held: Set<string>;
}

/**
 * A held, armed ETH V2 position of T (allowance in place), then a deliberate buy of a second token B up to
 * its public send, held unmined. Plan 24-13 continuation (operator ruling D-70): this deliberate buy was of
 * T itself; D-70 refuses a deliberate buy of a token the chain still holds, so it buys B (on sushiswap-v2,
 * deliberateTokenB). What every case here needs is unchanged: one wallet, so the deliberate public send
 * holds the wallet's next nonce and T's anti-rug exit queues behind it (the takeover is per wallet nonce,
 * never per token).
 */
async function heldTAndDeliberatePublic(overrides: Record<string, string> = {}, opts: { allowanceInPlace?: boolean } = {}): Promise<DeliberateWorld> {
    seenAt.clear();
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', ...overrides } });
    expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): a case that needs T's exit-time approval refuses T's
    // own approve-at-buy once, so the allowance stays short as before approve-at-buy.
    if (opts.allowanceInPlace === false) refuseApproveAtBuy(sc);
    const pos = await heldPosition(sc);
    const heldBuyHash = (sc.graph.db.prepare('SELECT tx_hash AS h FROM trades WHERE id = ?').get(pos.tradeId) as { h: string }).h;
    // T's router allowance is in place (see the block header), unless a case needs the approval.
    if (opts.allowanceInPlace !== false) sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy runs the bot's buy guards, the snipe
    // cooldown among them; past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since T's buy (setup only).
    await driveEth(sc, { forMs: 31_000, held: new Set(), mode: 'land' });
    const { buy, publicSend } = await deliberatePublicSent(sc, deliberateTokenB(sc));
    let buyResult: string | null | undefined;
    buy.then(
        (v) => (buyResult = v),
        () => (buyResult = 'threw'),
    );
    expect(publicSend.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held public buy holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(publicSend.tx.nonce);
    seenAt.set(publicSend.hash, Date.now());
    return {
        sc,
        tradeId: pos.tradeId,
        heldBuyHash,
        buy,
        buyResult: () => buyResult,
        publicSend,
        stuckNonce: publicSend.tx.nonce,
        held: new Set([publicSend.hash]),
    };
}

/** T's anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
async function dispatchEthAntiRug(w: DeliberateWorld): Promise<Dispatch> {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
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
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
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
        let result: string | null | undefined;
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
        const replacement = must(replacements[0], 'replacement');
        expect(replacement.tx.data).toBe(publicSend.tx.data);
        expect(replacement.tx.value).toBe(publicSend.tx.value);
        expect(bumped(publicSend.tx.maxFeePerGas, replacement.tx.maxFeePerGas)).toBe(true);
        expect(bumped(publicSend.tx.maxPriorityFeePerGas, replacement.tx.maxPriorityFeePerGas)).toBe(true);
        expect(replacement.tx.maxFeePerGas).toBe(ceiling);
        expect(
            must(seenAt.get(replacement.hash), 'seenAt.get(replacement.hash)') - must(seenAt.get(publicSend.hash), 'seenAt.get(publicSend.hash)'),
        ).toBeGreaterThanOrEqual(SETTLE_WAIT_MS);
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
        const antiRugCeiling = gweiWei(must(process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        // Setup facts: the public leg bids exactly the routine ceiling, and its wait bound elapses unmined.
        expect(w.publicSend.tx.maxFeePerGas).toBe(gweiWei('15'));
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const d = await dispatchEthAntiRug(w);
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        // Reachability (true under the bug and every fix): the anti-rug exit of T was dispatched live.
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const taker = sellsSince(w.sc, d.from).find((s) => s.tx.nonce === w.stuckNonce);
        const alertsNamingBoth = taker
            ? recordedAlerts()
                  .slice(d.alertFrom)
                  .filter((a) => a.message.includes(w.publicSend.hash) && a.message.includes(taker.hash)).length
            : 0;
        const tradesRows = (w.sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy' AND tx_hash != ?").get(w.heldBuyHash) as { n: number })
            .n;

        // closes-finding: AUD-BUY-025
        fixedBug(ctx, 'AUD-BUY-025', {
            claim: 'antirug-waits-behind-ceiling-stuck-deliberate-buy',
            // prettier-ignore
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
        const antiRugCeiling = gweiWei(must(process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        const { getStuckWallets } = await import('../../../src/infra/concurrency/nonceAuthority.ts');
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        // T's V2 public fallback sell (the router's fee-on-transfer sell) estimates and executes.
        w.sc.node.setRead(w.sc.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', '0x');
        expect(getStuckWallets().map((s) => s.nonce)).toEqual([w.stuckNonce]);
        const d1 = await dispatchEthAntiRug(w);
        // Every bundle misses. Plan 24-27 (AUD-EXIT-032): the dispatch is no longer given up at the 60 s
        // watchdog during its private attempt (before, its aborted public fallback left the position held:
        // exit.failed.held). The missed takeover bundle's grant goes back to the settling deliberate buy
        // unsettled, the buy keeps the lock, and the exit's next attempt, its anti-rug public fallback, is
        // lent the same nonce again and sells.
        await driveEth(w.sc, {
            forMs: w.sc.graph.exitEngine.exitGiveUpMs(w.sc.ctx, 'anti-rug') + 60_000,
            held: w.held,
            mode: 'miss',
            until: () => d1.settled() && w.buyResult() !== undefined,
        });
        expect(d1.result()).toBe(true);
        expect(opLogged('antirug.exit.bounded-abort')).toBe(false);
        const sells = sellsSince(w.sc, d1.from);
        const bundles = sells.filter((s) => s.route === 'bundle');
        expect(bundles.length).toBeGreaterThan(0);
        expect(bundles.every((s) => s.tx.nonce === w.stuckNonce && w.sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        expect(opLogged('tx.takeover.not-landed')).toBe(true);
        // The grant of the missed bundle came back to the settling deliberate buy unsettled ('unused'), and
        // the buy kept the lock: every lend, the fallback's included, came from it on the stuck nonce, and
        // only the last one (the fallback's) came back taken.
        const returned = opEntries('tx.takeover.returned').map((e) => e.status);
        expect(returned.length).toBeGreaterThanOrEqual(2);
        expect(returned.slice(0, -1).every((s) => s === 'unused')).toBe(true);
        expect(returned[returned.length - 1]).toBe('taken');
        const lends = opEntries('nonce.lock.lent');
        expect(lends).toHaveLength(returned.length);
        expect(lends.every((e) => e.lender === 'buy.deliberate.public' && e.nonce === w.stuckNonce)).toBe(true);
        // The next anti-rug attempt (the exit's own public fallback, now reached) keeps the pinned nonce and
        // the bid floor, within the anti-rug ceiling, and it is the one sell that mines.
        const publics = sells.filter((s) => s.route === 'public');
        expect(publics).toHaveLength(1);
        const next = must(publics[0], 'next');
        expect(next.tx.nonce).toBe(w.stuckNonce);
        expect(bumped(w.publicSend.tx.maxFeePerGas, next.tx.maxFeePerGas)).toBe(true);
        expect(bumped(w.publicSend.tx.maxPriorityFeePerGas, next.tx.maxPriorityFeePerGas)).toBe(true);
        expect(atMost(next.tx.maxFeePerGas, antiRugCeiling)).toBe(true);
        expect(w.sc.node.statusOf(next.hash)).toBe('mined');
        expect(deliberateOutcome(w)).toBe('NONCE_LOCK_PREEMPTED:nonce-takeover');
        expect(getStuckWallets()).toEqual([]);
    });

    // Plan 24-13 Task 1 (D-12, D-05; review L290@0b6e6a0, moved from 24-12 Task 11 by plan check round 1):
    // a plain correct-behavior case committed inside the AUD-BUY-001 fix (its RED run at the parent, where
    // the deliberate buy writes no intent row, is in the 24-13 SUMMARY).
    it('deliberate public buy stuck past PUBLIC_TX_WAIT_MS: its same-nonce replacement hash is in the deliberate buy intent row before the node receives the replacement', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_MAX_GAS_PRICE_GWEI: '24' } });
        seenAt.clear();
        const { buy, publicSend } = await deliberatePublicSent(sc);
        let result: string | null | undefined;
        buy.then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        const stuckNonce = publicSend.tx.nonce;
        const held = new Set([publicSend.hash]);
        const intentHashes = (): string[] => {
            const row = sc.graph.db.prepare("SELECT signed_hashes AS h FROM buy_intents WHERE source = 'deliberate'").get() as { h: string | null } | undefined;
            return row?.h ? (JSON.parse(row.h) as Array<{ hash: string }>).map((x) => x.hash) : [];
        };
        // The replacement's broadcast is parked at the node; the intent row is read while it is.
        const replacementSend = sc.node.hold('eth_sendRawTransaction');
        await driveEth(sc, { forMs: 3 * 60_000, held, mode: 'miss', until: () => replacementSend.parkedNow === 1 || result !== undefined });
        expect(replacementSend.parkedNow).toBe(1);
        const atBroadcast = intentHashes();
        replacementSend.release();
        await driveEth(sc, { forMs: 3 * 60_000, held, mode: 'miss', until: () => result !== undefined });
        const replacements = walletPublicSends(sc).filter((s) => s.tx.nonce === stuckNonce && s.hash !== publicSend.hash);
        expect(replacements).toHaveLength(1);
        const replacement = must(replacements[0], 'replacement');
        expect(atBroadcast).toContain(publicSend.hash);
        expect(atBroadcast).toContain(replacement.hash);
        expect(
            must(seenAt.get(replacement.hash), 'seenAt.get(replacement.hash)') - must(seenAt.get(publicSend.hash), 'seenAt.get(publicSend.hash)'),
        ).toBeGreaterThanOrEqual(SETTLE_WAIT_MS);
        expect(result).toBe(replacement.hash);
        const tradeRow = sc.graph.db.prepare("SELECT id, tx_hash AS h FROM trades WHERE action = 'buy'").get() as { id: number; h: string };
        expect(tradeRow.h).toBe(replacement.hash);
        expect(sc.graph.db.prepare("SELECT state, trade_id AS tradeId FROM buy_intents WHERE source = 'deliberate'").all()).toEqual([
            { state: 'landed', tradeId: tradeRow.id },
        ]);
        await settleAntiRugArming(sc, 1);
    });

    // Plan 24-13 Task 1 (D-57, D-58; OD-17, OD-54): a plain correct-behavior case committed inside the
    // AUD-BUY-001 fix (its RED at the parent, where the deliberate buy writes no intent row, and under the
    // named mutation "executeDeliberateBuy leaves the intent signed after a takeover" are in the 24-13 SUMMARY).
    it('a deliberate public buy taken over by an anti-rug exit: the takeover hash is in its intent row tagged takeover before the relay receives the anti-rug transaction, the intent resolves not-landed preempted-by-antirug, and no trades row is written', async () => {
        const w = await heldTAndDeliberatePublic({ ETH_MAX_GAS_PRICE_GWEI: '15' });
        // The public leg bids exactly the routine ceiling (no 12.5% replacement fits under it), and its
        // wait bound elapses unmined.
        expect(w.publicSend.tx.maxFeePerGas).toBe(gweiWei('15'));
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const intentRow = (): { state: string; reason: string | null; h: string | null } | undefined =>
            w.sc.graph.db.prepare("SELECT state, resolution_reason AS reason, signed_hashes AS h FROM buy_intents WHERE source = 'deliberate'").get() as
                { state: string; reason: string | null; h: string | null } | undefined;
        // The taker's first relay call (its bundle's simulation) is parked; the intent row is read while it is.
        let dispatched = false;
        const takerFirstRelayCall = w.sc.node.hold('eth_callBundle', { after: () => dispatched });
        dispatched = true;
        const d = await dispatchEthAntiRug(w);
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => takerFirstRelayCall.parkedNow === 1 || d.settled() });
        expect(takerFirstRelayCall.parkedNow).toBe(1);
        const atTakerRelay = intentRow();
        takerFirstRelayCall.release();
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        const taker = sellsSince(w.sc, d.from).find((s) => s.tx.nonce === w.stuckNonce);
        expect(taker).toBeDefined();
        expect(w.sc.node.statusOf(must(taker, 'taker').hash)).toBe('mined');
        const takeoverAtRelay = (JSON.parse(atTakerRelay?.h ?? '[]') as Array<{ hash: string; takeover?: { by: string } }>).filter(
            (x) => x.takeover !== undefined,
        );
        expect(takeoverAtRelay.map((x) => x.hash)).toEqual([must(taker, 'taker').hash]);
        expect(intentRow()).toMatchObject({ state: 'not-landed', reason: `preempted-by-antirug: ${must(taker, 'taker').hash}` });
        expect(deliberateOutcome(w)).toBe('NONCE_LOCK_PREEMPTED:nonce-takeover');
        expect(w.buyResult()).toBe('threw');
        expect(w.sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy' AND tx_hash != ?").get(w.heldBuyHash)).toEqual({ n: 0 });
        expect(d.result()).toBe(true);
    });

    // Plan 24-13 Task 2 (D-57, D-13; AUD-SCRIPTS-004's startup step): a plain correct-behavior case committed
    // inside the AUD-SCRIPTS-004 fix (its RED under the named mutation "the deliberate block keeps the claim
    // after a takeover" is in the 24-13 SUMMARY). The confirmed deliberate buy runs through the startup step
    // itself (runDeliberateBuy, the function startMultiChainBot calls after its boot), in process: the
    // takeover needs an anti-rug exit in the process that holds the position.
    // Plan 24-13 continuation (operator ruling D-70): this case made the confirmed deliberate buy of the held
    // token T; D-70 refuses that before the confirmation, so the deliberate buy is of a second token B. The
    // startup step buys on the chain's first V2 DEX (uniswap-v2), so T is held on sushiswap-v2 and B is
    // launched on uniswap-v2 (secondLaunch). The claim probe moves with the claim: the step's own claim
    // check (checkDeliberateBuyGuards, the same chain:token claim set a detection's claimBuy reads) for B,
    // where the old probe was a detection of T (which then held the claim).
    it('a confirmed deliberate buy taken over by an anti-rug exit: the startup step logs deliberate.preempted-by-antirug, does not retry, and releases its chain:token claim and its forced reservation', async () => {
        seenAt.clear();
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v2',
            dexName: 'sushiswap-v2',
            overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', ETH_MAX_GAS_PRICE_GWEI: '15' },
        });
        const pos = await heldPosition(sc);
        sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since T's buy: the deliberate buy runs the bot's guards.
        await driveEth(sc, { forMs: 31_000, held: new Set(), mode: 'land' });
        const b = deliberateTokenB(sc);
        expect(b.dex.name).toBe('uniswap-v2');
        const amount = sc.ctx.chain.snipeAmount;
        const instruction = { chain: 'eth', token: b.token, amountWei: parseEther(amount), amountText: amount };
        const lines = [`BUY ${amount} eth ${b.token}`];
        const io = { write: (): void => undefined, readLine: (): Promise<string | null> => Promise.resolve(lines.shift() ?? null) };
        let stepDone = false;
        sc.graph.bot.runDeliberateBuy([sc.ctx], instruction, io).then(
            () => (stepDone = true),
            () => (stepDone = true),
        );
        await missBundlesUntil(sc, { until: () => walletPublicSends(sc).length > 0 || stepDone, what: 'the deliberate buy reaching its public send' });
        const publicSend = must(walletPublicSends(sc)[0], 'publicSend');
        expect(publicSend).toBeDefined();
        const held = new Set([publicSend.hash]);
        seenAt.set(publicSend.hash, Date.now());
        // The public leg bids exactly the routine ceiling, and its wait bound elapses unmined.
        await driveEth(sc, { forMs: SETTLE_WAIT_MS + 13_000, held, mode: 'miss' });
        const w = { sc, tradeId: pos.tradeId } as unknown as DeliberateWorld;
        const d = await dispatchEthAntiRug(w);
        await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held, mode: 'land', until: () => d.settled() && stepDone });
        expect(stepDone).toBe(true);
        expect(opEntries('deliberate.preempted-by-antirug')).toHaveLength(1);
        // Not retried: the one deliberate public send at its nonce, nothing after it.
        expect(walletPublicSends(sc).filter((s) => s.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase())).toHaveLength(1);
        // The forced reservation is released: the in-flight count is the open trades rows alone.
        const { riskCountedInputs } = await import('../../../src/risk/riskManager.ts');
        const openRows = (sc.graph.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE action = 'buy' AND status = 'pending'").get() as { n: number }).n;
        expect(riskCountedInputs('eth').openPositions).toBe(openRows);
        // The chain:token claim is released: B's claim is free again (a claim the step still held refuses
        // here with 'claimed', op deliberate.skip.claimed); the probe's own claim and reservation are then released.
        const from = recordedLogs().length;
        const probe = sc.graph.bot.checkDeliberateBuyGuards(sc.ctx, instruction);
        sc.graph.bot.releaseDeliberateHold(probe);
        expect(probe.refusals).not.toContain('claimed');
        expect(opEntries('deliberate.skip.claimed', from)).toEqual([]);
        expect(d.result()).toBe(true);
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 24 plan 24-12 Task 12 (AUD-EXIT-009; OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): every exit
// public transaction inside withNonceLock (the approvals, the public fallback sell) settles through the
// one settle helper. A routine exit passes its anti-rug upgrade signal (24-05 AC-40), so an anti-rug exit
// of the same token takes the routine exit's own stuck approval over (D-57 same-token approval); a
// routine fallback sell taken over by another position's anti-rug exit ends as preempted-by-antirug,
// which is not a failed exit. Public-route (passthrough) chains for the two labelled claims, as in the
// Task 10 block (exit approvals stay public settles before and after 24-16); the bloXroute case runs a
// BSC scenario on its own strategy (bloXroute), whose anti-rug sells are private relay transactions.
// Every outcome is read within a bounded fake-time window, through the real exitTrigger.ts dispatch.
// ---------------------------------------------------------------------------------------------

const APPROVE_SELECTOR = '0x095ea7b3';
const V2_FOT_SELL_SELECTOR = id('swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)').slice(0, 10);

/**
 * Drive the chain one block per block time for `forMs` (or until `until`): each block includes every
 * accepted public or bloXroute transaction of the wallet except the `held` ones (`holdIf` adds to them).
 */
async function driveWallet(
    sc: Scenario,
    opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const blockMs = BLOCK_MS[sc.chain as TakeoverChain];
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(blockMs, 50);
        const include: string[] = [];
        // A transaction whose nonce is already used can never be included (a real node drops it).
        const used = sc.node.minedCount(sc.wallet.address);
        for (const s of sc.node.submitted) {
            if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
            if (s.status !== 'accepted' || senderOf(s) !== wallet || s.tx.nonce < used) continue;
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
            if ((s.route === 'public' || s.route === 'bloxroute') && !opts.held.has(s.hash)) include.push(s.hash);
        }
        sc.node.mine({ include });
    }
    return opts.until?.() ?? false;
}

/** A held, armed position of the scenario's V3 token T (its sell side installed). */
async function heldT(chain: TakeoverChain, overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v3'>; tradeId: number }> {
    seenAt.clear();
    const sc = await createScenario({ chain, dexType: 'v3', overrides: { [`${FEE_PREFIX[chain]}_ANTIRUG_LIVE_EXECUTE`]: 'true', ...overrides } });
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): T's exits approve first in these cases, so T's own
    // approve-at-buy is refused once (fixtures/AUD-EXIT-002-position.ts refuseApproveAtBuy).
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldT: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
    // T's approve answers true to an eth_call, as a real ERC-20 does (a takeover approval is simulated first).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    return { sc, tradeId: row.id };
}

/** A second token U launched on the chain's V2 DEX, sniped, mined and armed. */
async function heldU(sc: Scenario<'v3'>): Promise<{ u: SecondV2Launch; tradeId: number }> {
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await driveWallet(sc, { forMs: 31_000, held: new Set() });
    const from = sc.node.submitted.length;
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): once U is armed the bot approves U's router
    // (approve-at-buy); U's approve answers true to an eth_call, as a real ERC-20 does (bloXroute
    // simulates every transaction before it sends it), and heldU returns once that approval ended.
    sc.node.setRead(u.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await u.fire();
    await stepUntilTrue(() => uBuySends(sc, u, from).length === 1, { what: 'the bot sending its snipe buy of U', maxSteps: 20_000 });
    const rowOf = (): { id: number; status: string } | undefined =>
        sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { id: number; status: string } | undefined;
    const approveAtBuyEnded = (tradeId: number): boolean =>
        recordedLogs().some(
            (l) =>
                ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'].includes(String(l.obj?.op)) &&
                l.obj?.tradeId === tradeId,
        );
    await driveWallet(sc, {
        forMs: 90_000,
        held: new Set(),
        until: () =>
            rowOf() !== undefined &&
            subscribedTo(sc, u.pair) &&
            opEntries('exit.monitor.started').length >= 2 &&
            approveAtBuyEnded(must(rowOf(), 'rowOf()').id),
    });
    const row = rowOf();
    if (!row || row.status !== 'pending' || !subscribedTo(sc, u.pair)) throw new Error(`heldU: U not bought and armed (${JSON.stringify(row)})`);
    return { u, tradeId: row.id };
}

interface RoutineFallback {
    fallback: Submitted;
    stuckNonce: number;
    held: Set<string>;
    result(): boolean | 'threw' | undefined;
}

/**
 * U's routine (stop-loss) exit, driven to its public fallback sell, which is held unmined. U's router
 * refuses the private sell at its pre-send simulation, so the private leg sends nothing and the exit
 * goes to the public fallback (the fee-on-transfer sell with a quoted floor); its approval is mined in
 * the next block. Plan 24-16 (AUD-EXIT-006, OD-39, D-34): the private V2 sell is the same
 * fee-on-transfer-safe call as the fallback, so the router tells them apart by the swap deadline each
 * build signs (src/exitEngine.ts: the private builder now + 60 s, the public fallback now + 600 s); it
 * refused the plain swapExactTokensForETH before.
 */
async function routineFallbackOfU(sc: Scenario<'v3'>, u: SecondV2Launch, uTradeId: number): Promise<RoutineFallback> {
    sc.node.setRead(u.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', ({ args }) =>
        (args[4] as bigint) <= BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x',
    );
    const wallet = sc.wallet.address.toLowerCase();
    const from = sc.node.submitted.length;
    let result: boolean | 'threw' | undefined;
    sc.graph.exitEngine
        .executeFullSell(sc.ctx, u.dex, u.token, null, 'stop-loss', { kind: 'trade', tradeId: uTradeId }, 'triage AUD-EXIT-009 routine fallback')
        .then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
    const fallbackOf = (): Submitted | undefined =>
        sc.node.submitted
            .slice(from)
            .find(
                (s) =>
                    senderOf(s) === wallet &&
                    s.route === 'public' &&
                    s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase() &&
                    s.tx.data.startsWith(V2_FOT_SELL_SELECTOR),
            );
    const held = new Set<string>();
    await driveWallet(sc, { forMs: 120_000, held, until: () => fallbackOf() !== undefined || result !== undefined, holdIf: (s) => s === fallbackOf() });
    const fallback = fallbackOf();
    if (!fallback) throw new Error(`routineFallbackOfU: no public fallback sell of U (exit result ${String(result)})`);
    held.add(fallback.hash);
    expect(fallback.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held fallback sell holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(fallback.tx.nonce);
    return { fallback, stuckNonce: fallback.tx.nonce, held, result: () => result };
}

/** An anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
async function dispatchExit(
    sc: Scenario,
    dex: Scenario['dex'] | SecondV2Launch['dex'],
    token: string,
    feeTier: number | null,
    tradeId: number,
): Promise<Dispatch & { fromBroadcast: number }> {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
    const from = sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    const fromBroadcast = harnessState().broadcasts.length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(sc.ctx, dex, token, feeTier, { kind: 'trade', tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, fromBroadcast, settled: () => result !== undefined, result: () => result };
}

function failureCount(sc: Scenario, tradeId: number): number {
    return (sc.graph.db.prepare('SELECT exit_failure_count AS n FROM exit_state WHERE trade_id = ?').get(tradeId) as { n: number | null } | undefined)?.n ?? 0;
}

async function breakerSlots(chain: string, token: string): Promise<number> {
    const { getRecentTriggers } = await import('../../../src/anti-rug/circuitBreaker.ts');
    return getRecentTriggers(chain).filter((t) => t.token.toLowerCase() === token.toLowerCase()).length;
}

function pendingAndArmed(sc: Scenario, u: SecondV2Launch, tradeId: number): boolean {
    const row = sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(tradeId) as { status: string } | undefined;
    const exitState = sc.graph.db.prepare('SELECT exit_status AS s FROM exit_state WHERE trade_id = ?').get(tradeId) as { s: string | null } | undefined;
    return (
        row?.status === 'pending' &&
        exitState !== undefined &&
        exitState.s !== 'exit_failed_held' &&
        subscribedTo(sc, u.pair) &&
        sc.graph.exitManager.hasExitMonitorTimer(sc.chain, u.token, `trade:${tradeId}`)
    );
}

describe('AUD-EXIT-009 (D-04, D-05, D-57, D-58): exit public transactions settle through the helper; an anti-rug exit takes an exit settling nonce over', () => {
    it('antirug-waits-behind-own-stuck-approval: a routine exit of T stuck in its approval wrap at the routine ceiling, then anti-rug fires on T and upgrades it; the approval is re-sent on the stuck nonce at the anti-rug fee and the sell follows on the next nonce with anti-rug settings', async (ctx) => {
        // The routine ceiling equals the approval's bid (2 x the harness base fee + its 0.01 gwei tip;
        // approvals are sent at the node's fee until 24-16 wires D-31), so no 12.5% replacement fits under
        // it: the approval is stuck there.
        const { sc, tradeId } = await heldT('base', { BASE_MAX_GAS_PRICE_GWEI: '0.011' });
        const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        expect(sc.ctx.chain.antiRug.gasMultiplier).not.toBe(1);
        const wallet = sc.wallet.address.toLowerCase();
        const from = sc.node.submitted.length;
        let routine: boolean | 'threw' | undefined;
        sc.graph.exitEngine
            .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'triage AUD-EXIT-009 own approval')
            .then(
                (v) => (routine = v),
                () => (routine = 'threw'),
            );
        const isApproval = (s: Submitted): boolean =>
            senderOf(s) === wallet && s.tx.to?.toLowerCase() === sc.token.toLowerCase() && s.tx.data.startsWith(APPROVE_SELECTOR);
        const firstApproval = (): Submitted | undefined => sc.node.submitted.slice(from).find(isApproval);
        const held = new Set<string>();
        await driveWallet(sc, { forMs: 30_000, held, until: () => firstApproval() !== undefined, holdIf: (s) => s === firstApproval() });
        const approve = firstApproval();
        if (!approve) throw new Error('the routine exit sent no approval');
        held.add(approve.hash);
        const stuckNonce = approve.tx.nonce;
        // Setup facts: the approval bids above the routine ceiling, and its wait bound elapses unmined.
        expect(must(approve.tx.maxFeePerGas, 'approve.tx.maxFeePerGas') * 9n).toBeGreaterThan(gweiWei('0.011') * 8n);
        await driveWallet(sc, { forMs: SETTLE_WAIT_MS + 6_000, held });
        expect(sc.node.minedCount(sc.wallet.address)).toBe(stuckNonce);
        const logFrom = recordedLogs().length;
        const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tradeId);
        await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held, until: () => d.settled() && routine !== undefined });
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const resent = sc.node.submitted.slice(from).find((s) => isApproval(s) && s.tx.nonce === stuckNonce && s.hash !== approve.hash);
        const sell = sc.node.submitted.slice(from).find((s) => senderOf(s) === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
        const dispatches = recordedLogs()
            .slice(logFrom)
            .filter((l) => l.msg === 'Dispatching TX via MEV strategy');
        const sellDispatch = dispatches[dispatches.length - 1];

        // closes-finding: AUD-EXIT-009
        fixedBug(ctx, 'AUD-EXIT-009', {
            claim: 'antirug-waits-behind-own-stuck-approval',
            // prettier-ignore
            correct: { approvalResentOnStuckNonce: true, approvalBidAtLeast1125: true, approvalWithinAntirugCeiling: true, sellSignedOnNextNonce: true, sellSettings: 'anti-rug', reentrantErrors: 0, dispatchOutcomes: 1 },
            // prettier-ignore
            actual: {
                approvalResentOnStuckNonce: resent !== undefined,
                approvalBidAtLeast1125: bumped(approve.tx.maxFeePerGas, resent?.tx.maxFeePerGas) && bumped(approve.tx.maxPriorityFeePerGas, resent?.tx.maxPriorityFeePerGas),
                approvalWithinAntirugCeiling: atMost(resent?.tx.maxFeePerGas, antiRugCeiling),
                sellSignedOnNextNonce: sell?.tx.nonce === stuckNonce + 1,
                sellSettings: sell === undefined || sellDispatch === undefined ? null : sellDispatch.obj?.gasMultiplier === sc.ctx.chain.antiRug.gasMultiplier ? 'anti-rug' : 'routine',
                reentrantErrors: recordedLogs().filter((l) => JSON.stringify(l.obj ?? {}, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)).includes('NONCE_LOCK_REENTRANT')).length,
                dispatchOutcomes: exitFiredSince(d.fromBroadcast, tradeId).length,
            },
        });
    });

    it('antirug-waits-behind-stuck-routine-fallback: a routine public fallback sell of U stuck at its routine ceiling, then an anti-rug exit of T takes its nonce; the routine attempt ends preempted-by-antirug, not a failed exit, and U stays pending and armed', async (ctx) => {
        // The routine ceiling equals the fallback sell's market bid, so it is sent at the ceiling and no
        // 12.5% replacement fits under it.
        const { sc, tradeId: tTradeId } = await heldT('base', { BASE_MAX_GAS_PRICE_GWEI: '0.011' });
        const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        const { u, tradeId: uTradeId } = await heldU(sc);
        const r = await routineFallbackOfU(sc, u, uTradeId);
        // Setup facts: the fallback sell bids exactly the routine ceiling, and its wait bound elapses unmined.
        expect(r.fallback.tx.maxFeePerGas).toBe(gweiWei('0.011'));
        await driveWallet(sc, { forMs: SETTLE_WAIT_MS + 6_000, held: r.held });
        expect(sc.node.minedCount(sc.wallet.address)).toBe(r.stuckNonce);
        const failuresBefore = failureCount(sc, uTradeId);
        const slotsBefore = await breakerSlots(sc.chain, u.token);
        const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
        await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const wallet = sc.wallet.address.toLowerCase();
        const tTargets = new Set([sc.token.toLowerCase(), sc.dex.swapRouterAddress.toLowerCase()]);
        const taker = sc.node.submitted
            .slice(d.from)
            .find((s) => senderOf(s) === wallet && tTargets.has((s.tx.to ?? '').toLowerCase()) && s.tx.nonce === r.stuckNonce);
        const preempted = opEntries('exit.preempted-by-antirug').filter((e) => String(e.token).toLowerCase() === u.token.toLowerCase());

        // closes-finding: AUD-EXIT-009
        fixedBug(ctx, 'AUD-EXIT-009', {
            claim: 'antirug-waits-behind-stuck-routine-fallback',
            // prettier-ignore
            correct: { antiRugSignedOnStuckNonce: true, bidAtLeast1125: true, withinAntirugCeiling: true, routineOutcome: 'preempted-by-antirug', routineFailureCountDelta: 0, breakerSlotsForCancel: 0, routinePositionPendingAndArmed: true, alertsNamingBoth: 1 },
            // prettier-ignore
            actual: {
                antiRugSignedOnStuckNonce: taker !== undefined,
                bidAtLeast1125: bumped(r.fallback.tx.maxFeePerGas, taker?.tx.maxFeePerGas) && bumped(r.fallback.tx.maxPriorityFeePerGas, taker?.tx.maxPriorityFeePerGas),
                withinAntirugCeiling: atMost(taker?.tx.maxFeePerGas, antiRugCeiling),
                routineOutcome: preempted.length === 1 && r.result() === false ? 'preempted-by-antirug' : String(r.result()),
                routineFailureCountDelta: failureCount(sc, uTradeId) - failuresBefore,
                breakerSlotsForCancel: (await breakerSlots(sc.chain, u.token)) - slotsBefore,
                routinePositionPendingAndArmed: pendingAndArmed(sc, u, uTradeId),
                alertsNamingBoth: taker ? recordedAlerts().slice(d.alertFrom).filter((a) => a.message.includes(r.fallback.hash) && a.message.includes(taker.hash)).length : 0,
            },
        });
    });

    it('antirug-bloxroute-takes-settling-fallback-legacy: on a BSC scenario on its bloXroute strategy, an anti-rug sell of T reaches the bloXroute relay signed on the nonce of the routine public fallback sell of U (still settling under its routine ceiling) with a gas price at least 12.5% higher, within the anti-rug ceiling', async () => {
        const { sc, tradeId: tTradeId } = await heldT('bsc');
        expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
        expect(sc.ctx.chain.gas.type).toBe('legacy');
        const antiRugCeiling = gweiWei(must(process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BSC_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        // T's router allowance is in place, so the anti-rug exit's first transaction is its sell (its
        // approval acquisition signs nothing and leaves the grant for the sell acquisition).
        sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        const { u, tradeId: uTradeId } = await heldU(sc);
        const r = await routineFallbackOfU(sc, u, uTradeId);
        // Setup fact: the fallback sell is priced far under the routine ceiling (its first wait still running).
        expect(must(r.fallback.tx.gasPrice, 'r.fallback.tx.gasPrice') * 4n).toBeLessThan(
            gweiWei(must(process.env.BSC_MAX_GAS_PRICE_GWEI, 'process.env.BSC_MAX_GAS_PRICE_GWEI')),
        );
        await driveWallet(sc, { forMs: 6_000, held: r.held });
        const failuresBefore = failureCount(sc, uTradeId);
        const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
        await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const wallet = sc.wallet.address.toLowerCase();
        const tSells = sc.node.submitted
            .slice(d.from)
            .filter((s) => senderOf(s) === wallet && s.tx.to?.toLowerCase() === sc.dex.swapRouterAddress.toLowerCase());
        const taker = tSells.find((s) => s.tx.nonce === r.stuckNonce);
        expect(taker).toBeDefined();
        expect(must(taker, 'taker').route).toBe('bloxroute');
        expect(bumped(r.fallback.tx.gasPrice, must(taker, 'taker').tx.gasPrice)).toBe(true);
        expect(atMost(must(taker, 'taker').tx.gasPrice, antiRugCeiling)).toBe(true);
        expect(sc.node.statusOf(must(taker, 'taker').hash)).toBe('mined');
        // The fallback sell never mined: the relay transaction consumed its nonce (the node drops it).
        expect(sc.node.statusOf(r.fallback.hash)).not.toBe('mined');
        expect(sc.node.minedCount(sc.wallet.address)).toBeGreaterThan(r.stuckNonce);
        expect(opEntries('exit.preempted-by-antirug').filter((e) => String(e.token).toLowerCase() === u.token.toLowerCase())).toHaveLength(1);
        expect(r.result()).toBe(false);
        expect(failureCount(sc, uTradeId)).toBe(failuresBefore);
        expect(
            recordedAlerts()
                .slice(d.alertFrom)
                .filter((a) => a.message.includes(r.fallback.hash) && a.message.includes(must(taker, 'taker').hash)),
        ).toHaveLength(1);
        expect(d.result()).toBe(true);
        expect(pendingAndArmed(sc, u, uTradeId)).toBe(true);
    });

    it('private-route approval takeover on the Flashbots-strategy ETH chain: an anti-rug exit whose allowance is short, queued behind a deliberate public buy stuck at its ceiling, signs its approval as a Flashbots bundle transaction on the stuck nonce at the takeover bid; its sell bundle follows on the next nonce', async () => {
        // Rule 2 (24-12 Task 12) made an exit approval's takeover go through the public route, because an
        // exit approval was a public send on every chain. Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31):
        // an exit-time approval is now private, so its takeover signs on the lent nonce through the
        // chain's strategy (src/utils/privateApproval.ts approvePrivatelyLocked, the strategy's takeover
        // input), here a Flashbots bundle transaction, like the sell's own takeover (AUD-BUY-025). Was:
        // the approval on the public route. Task 10's tx.takeover.not-wired branch signed it at the
        // node's pending nonce while the lock was lent (still asserted absent).
        const w = await heldTAndDeliberatePublic({ ETH_MAX_GAS_PRICE_GWEI: '15' }, { allowanceInPlace: false });
        const antiRugCeiling = gweiWei(must(process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.ETH_ANTIRUG_MAX_GAS_PRICE_GWEI'));
        // T's approve answers true to an eth_call, as a real ERC-20 does (the takeover approval is simulated first).
        w.sc.node.setRead(w.sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
        await driveEth(w.sc, { forMs: SETTLE_WAIT_MS + 13_000, held: w.held, mode: 'miss' });
        expect(w.sc.node.minedCount(w.sc.wallet.address)).toBe(w.stuckNonce);
        const d = await dispatchEthAntiRug(w);
        await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => d.settled() && w.buyResult() !== undefined });
        expect(opEntries('antirug.exit.dispatch').length).toBe(1);
        const wallet = w.sc.wallet.address.toLowerCase();
        const approval = w.sc.node.submitted
            .slice(d.from)
            .find((s) => senderOf(s) === wallet && s.tx.to?.toLowerCase() === w.sc.token.toLowerCase() && s.tx.data.startsWith(APPROVE_SELECTOR));
        expect(approval).toBeDefined();
        expect(must(approval, 'approval').route).toBe('bundle');
        expect(must(approval, 'approval').tx.nonce).toBe(w.stuckNonce);
        expect(bumped(w.publicSend.tx.maxFeePerGas, must(approval, 'approval').tx.maxFeePerGas)).toBe(true);
        expect(bumped(w.publicSend.tx.maxPriorityFeePerGas, must(approval, 'approval').tx.maxPriorityFeePerGas)).toBe(true);
        expect(atMost(must(approval, 'approval').tx.maxFeePerGas, antiRugCeiling)).toBe(true);
        expect(w.sc.node.statusOf(must(approval, 'approval').hash)).toBe('mined');
        const [sell] = sellsSince(w.sc, d.from);
        expect(sell?.route).toBe('bundle');
        expect(sell?.tx.nonce).toBe(w.stuckNonce + 1);
        expect(w.sc.node.statusOf(must(sell, 'the sell').hash)).toBe('mined');
        expect(d.result()).toBe(true);
        expect(deliberateOutcome(w)).toBe('NONCE_LOCK_PREEMPTED:nonce-takeover');
        expect(opLogged('tx.takeover.not-wired')).toBe(false);
    });
});
