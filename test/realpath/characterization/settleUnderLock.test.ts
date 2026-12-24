// test/realpath/characterization/settleUnderLock.test.ts
// Phase 27 plan 27-24 Task 2 (STRUCT-06, AC-16): characterization pins for settleUnderLock
// (src/submission/txSettle.ts 147-873), written before its break-up (27-27). Each test drives the real settle helper
// the way test/realpath/txSettle.test.ts does: a public transaction sent from the scenario's bot wallet through its
// HTTP provider to the FakeNode, inside the graph's real withNonceLock, and settled inside that same lock (as every
// caller does); takeover-eligible waiters queue through the same real lock and read their grant there. Each test
// asserts what today's code does at one or more branch points the rest of the real-path suite never reached
// (27-MONEY-PATH.md, the settleUnderLock table). The ids each test pins are named on the test, as `<line>:<column>`
// ids of src/submission/txSettle.ts at the 27-23 measurement.
//
// Branch lines pinned here (27-23 gap ids): 166:37, 225:179, 284:8, 286:8, 298:8, 315:114, 317:71, 333:95, 359:16,
// 377:8, 485:8, 488:19, 490:54, 490:67, 500:99, 505:8, 508:84, 508:110, 509:115, 548:46, 549:58, 550:16, 577:94, 679:61,
// 680:20, 682:24, 684:20, 684:47, 695:34, 698:20, 743:20, 761:24, 769:23, 769:27, 769:46, 769:75, 770:124, 825:8,
// 830:54, 840:59, 840:75, 840:109; and, so the pin set stays small, the other arm of 163:12, 248:8, 307:8, 571:8, 609:109,
// 621:20, 626:12, 633:69, 707:20, 723:24 and 744:24. settleUnderLock's AC16 pins (27-MONEY-PATH.md) are this file plus
// the cited real-path tests test/realpath/txSettle.test.ts (the settle's own cases: mined, replaced, consumed, stuck at
// the ceiling, the lend, the upgrade) and the triage tests AUD-TX-041 (a replacement whose broadcast fails), AUD-TX-047
// (a taker that re-sends the settling approval), AUD-TX-048 (the takeover payload's live hashes), AUD-TX-054 (the
// consumed-nonce attribution deadline, failed block and start-block reads) and AUD-TX-049 (a bloXroute settle called
// with no finality handle, so no chain block time). Not reached by any test and not on the approved list (reasons in
// the 27-24 slice notes): 165:17, 370:8, 392:8, 396:246, 477:8, 770:89, 785:24, 793:24.
//
// The 682:24 case with a failed transaction read is finding AUD-TX-068, alias F27-TX-001, fixed under card OD-83: when
// takenOver cannot read the taker's transaction, the consumed-nonce scan leaves the decision to the next check, which
// ends the settle preempted-by-antirug by the taker's hash with one TAKEN OVER BY ANTI-RUG alert. The case asserts that
// plainly, as test/realpath/triage/AUD-TX-068.test.ts does.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a failed or held read, a hidden receipt, a reorg) and the harness's failing alert channel.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, Wallet, parseEther, type TransactionResponse } from 'ethers';
import { REVERT_EMPTY, labelAddress } from '../harness/chain.ts';
import { failAlerts, recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type ReconciliationModule = typeof import('../../../src/submission/mev/reconciliation.ts');
type NotifierModule = typeof import('../../../src/infra/notifier.ts');
type SettleOpts = Parameters<TxSettleModule['settleUnderLock']>[4];
type Leg = 'buy' | 'sell' | 'antirug-sell';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('char-settle.target');
const ERC20 = new Interface(['function approve(address,uint256)']);

/** The graph's own module instances (loadGraph ran vi.resetModules first; see fixtures/AUD-TX-002-lock.ts). */
async function graphModules(): Promise<{ settle: TxSettleModule; lock: NonceAuthorityModule; rec: ReconciliationModule }> {
    return {
        settle: await import('../../../src/submission/txSettle.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        rec: await import('../../../src/submission/mev/reconciliation.ts'),
    };
}

interface Run {
    sent: TransactionResponse;
    done: () => boolean;
    value(): unknown;
}

type Fees = { maxFee: bigint; tip: bigint } | { gasPrice: bigint };

/** Send one public transaction from the bot wallet inside its real wallet lock and settle it there. */
async function sendAndSettle(
    sc: Scenario,
    fees: Fees,
    opts: SettleOpts = {},
    leg: Leg = 'buy',
    tx: { to: string; data: string; value: bigint } = { to: TARGET, data: '0x', value: parseEther('0.001') },
): Promise<Run> {
    const { settle, lock } = await graphModules();
    let sentResolve!: (t: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    const before = sc.node.submitted.length;
    lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const fee =
            'gasPrice' in fees
                ? { type: 0, gasPrice: fees.gasPrice * GWEI }
                : { type: 2, maxFeePerGas: fees.maxFee * GWEI, maxPriorityFeePerGas: fees.tip * GWEI };
        const t = await sc.ctx.wallet.sendTransaction({ ...tx, gasLimit: 60_000n, ...fee });
        sentResolve(t);
        return settle.settleUnderLock(t, sc.ctx.wallet, sc.ctx, leg, opts);
    }).then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: 'the transaction reaching the node', maxSteps: 2_000 });
    const sent = await sentP;
    return { sent, done: () => done, value: () => value };
}

/** Step fake time, mining an empty block every 12 s, until `pred()` holds or `windowMs` passed (a bounded wait). */
async function blocksUntil(sc: Scenario, pred: () => boolean, windowMs: number, baseFeeGwei?: bigint): Promise<void> {
    const end = Date.now() + windowMs;
    let next = Date.now() + 12_000;
    while (!pred() && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [], ...(baseFeeGwei !== undefined ? { baseFeePerGas: baseFeeGwei * GWEI } : {}) });
            next = Date.now() + 12_000;
        }
    }
}

/** The wallet's transactions the node accepted, in order. */
function walletSends(sc: Scenario): Transaction[] {
    const w = sc.ctx.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === w).map((s) => s.tx);
}

function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

function alertsMatching(re: RegExp): string[] {
    return recordedAlerts()
        .map((a) => a.message)
        .filter((m) => re.test(m));
}

/** A priority waiter on the bot wallet, queued now through the graph's real withNonceLock with `op`. */
async function queueWaiter(
    sc: Scenario,
    op: string,
    body: () => Promise<unknown> = async () => 'ran',
    signal?: AbortSignal,
): Promise<{ started(): boolean; done: () => boolean; value(): unknown }> {
    const { lock } = await graphModules();
    let started = false;
    let done = false;
    let value: unknown;
    lock.withNonceLock(
        sc.ctx.chain.name,
        sc.ctx.wallet.address,
        async () => {
            started = true;
            return body();
        },
        { lane: 'priority', op, ...(signal ? { signal } : {}) },
    ).then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    await stepFor(0, 1);
    return { started: () => started, done: () => done, value: () => value };
}

/** Sign (not send) a transaction at the takeover grant's nonce with the takeover bid over the lender's. */
async function signTakeover(
    sc: Scenario,
    t: NonNullable<ReturnType<TxSettleModule['currentTakeover']>>,
    tx: { to: string; data: string; value: bigint },
    market: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint } = t.payload.previousBid,
): Promise<{ raw: string; hash: string }> {
    const { rec } = await graphModules();
    const r = rec.replacementBid(t.payload.previousBid, market, t.payload.ceilings, t.payload.feeMarket, { takeover: true });
    if (r.kind !== 'bid') throw new Error(`signTakeover: no valid takeover bid (${r.field})`);
    const raw = await sc.ctx.wallet.signTransaction({ chainId: sc.ctx.chain.chainId, nonce: t.grant.nonce, gasLimit: 60_000n, ...tx, ...r.bid });
    return { raw, hash: must(Transaction.from(raw).hash, 'Transaction.from(raw).hash') };
}

/**
 * Park the consumed-nonce scan's first block read (the first eth_getBlockByNumber once `after()` holds) for 300 ms of
 * fake time, past ethers' 250 ms request cache: the scan's receipt read of the hash it finds then reaches the node
 * instead of reusing the main check's answer from a moment before.
 */
async function parkScanRead(sc: Scenario, after: () => boolean): Promise<void> {
    const h = sc.node.hold('eth_getBlockByNumber', { after });
    await stepUntilTrue(() => h.parkedNow > 0, { what: 'the consumed-nonce scan reading a block', maxSteps: 20_000 });
    await stepFor(300, 50);
    h.release();
}

describe('settleUnderLock characterization (27-24, AC-16)', () => {
    it(
        'pins 166:37, 163:12: an alert the channel refuses is logged (tx.settle.alert-failed) and the settle goes on to its outcome',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const notifier: NotifierModule = await import('../../../src/infra/notifier.ts');
            const fail = failAlerts(new Error('characterization: the alert channel refused'));
            // The alert routed as the passthrough and bloXroute settles route it (opts.alert: the send's finality alert, 163:12).
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, { alert: (m: string) => notifier.sendCtxAlert(sc.ctx, m) });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
            await stepFor(100, 10);
            // The TX REPLACED alert was sent through the failing channel, caught by the settle and logged.
            expect(fail.calls).toBeGreaterThanOrEqual(1);
            expect(fail.unobserved).toBe(0);
            const failed = ops('tx.settle.alert-failed');
            expect(failed).toHaveLength(1);
            expect(String((must(failed[0], 'failed[0]').err as { message?: unknown }).message)).toBe('characterization: the alert channel refused');
            fail.restore();
            const repl = must(walletSends(sc)[1], 'walletSends(sc)[1]');
            sc.node.mine({ include: [must(repl.hash, 'repl.hash')] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash, replaced: true });
        },
    );

    it(
        'pins 359:16 and 698:20: the consumed-nonce scan skips a block transaction of another sender, and a found consumer whose receipt read is still null is decided at the next check',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            const other = Wallet.createRandom();
            sc.node.setBalance(other.address, parseEther('1'));
            const otherRaw = await other.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: 0,
                to: TARGET,
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            });
            const otherHash = sc.node.addForeignTransaction(otherRaw);
            const consumerRaw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: run.sent.nonce,
                to: labelAddress('char-settle.consumer'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            });
            const consumer = sc.node.addForeignTransaction(consumerRaw);
            const hidden = sc.node.hideReceipt(consumer, 1);
            // The other sender's transaction comes first in the block, so the scan reads past it.
            sc.node.mine({ include: [otherHash, consumer] });
            await blocksUntil(sc, run.done, 60_000);
            expect(hidden.hidden).toBe(1);
            expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: run.sent.nonce, hash: consumer });
            expect(ops('tx.settle.nonce-consumed').map((o) => o.hash)).toEqual([consumer]);
        },
    );

    it(
        'pins 761:24 and 284:8: a taker that settles its grant taken with a hash it never recorded has that hash watched; while it is unmined (no last target block) the settle signs no replacement past its bound; its mining preempts the settle',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            let takerHash = '';
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await blocksUntil(sc, taker.done, 30_000);
            expect(taker.value()).toBe('taken');
            expect(ops('tx.takeover.returned').map((o) => o.status)).toEqual(['taken']);
            // Two of its 60 s wait bounds pass: no replacement of the settle's own transaction is signed.
            await blocksUntil(sc, () => false, 130_000);
            expect(run.done()).toBe(false);
            expect(walletSends(sc)).toHaveLength(2);
            expect(ops('tx.replaced.stuck')).toHaveLength(0);
            sc.node.mine({ include: [takerHash] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({
                kind: 'preempted-by-antirug',
                takeoverHash: takerHash,
                takenBy: 'antirug.sell',
                cancelledHashes: [run.sent.hash],
            });
            // 253:114, 266:37: no token on either side.
            const [both] = alertsMatching(/TAKEN OVER BY ANTI-RUG/);
            expect(both).toContain(`the transaction at nonce ${run.sent.nonce} of wallet`);
            expect(ops('tx.preempted.antirug')[0]).toMatchObject({ token: null, takerToken: null });
        },
    );

    it(
        'pins 548:46, 549:58, 550:16, 286:8, 500:99, 505:8, 508:110, 509:115: a taker withdraws an unknown hash (no-op) and a recorded one (logged), the lender cannot record either takeover hash (one alert, no token), and a failed head read keeps a bundle taker hash blocking the ladder',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const recordErr = new Error('characterization: the write-ahead record is busy');
            const run = await sendAndSettle(
                sc,
                {
                    maxFee: 30n,
                    tip: 2n,
                },
                {
                    onSigned: (_h, _n, v) => {
                        if (v.takeover) throw recordErr;
                    },
                },
            );
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            const startedAt = Date.now() - 3_000;
            let kept = '';
            let withdrawn = '';
            const lastTargetBlock = sc.node.head + 1_000;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const a = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                t.payload.recordSigned(a.hash, t.grant.nonce, { lastTargetBlock });
                // An unknown hash: nothing to take back.
                t.payload.withdrawSigned(`0x${'ab'.repeat(32)}`);
                const b = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 1n });
                t.payload.recordSigned(b.hash, t.grant.nonce, { lastTargetBlock });
                // The first one never reached the network: taken back.
                t.payload.withdrawSigned(a.hash);
                await sc.ctx.httpProvider.broadcastTransaction(b.raw);
                withdrawn = a.hash;
                kept = b.hash;
                t.grant.settle({ status: 'taken', hash: b.hash });
                return 'taken';
            });
            await blocksUntil(sc, taker.done, 30_000);
            expect(taker.value()).toBe('taken');
            expect(ops('tx.takeover.withdrawn').map((o) => o.hash)).toEqual([withdrawn]);
            // Both recordSigned calls failed; one alert, without a token.
            expect(ops('tx.takeover.record-failed').map((o) => o.hash)).toEqual([withdrawn, kept]);
            const notRecorded = alertsMatching(/TAKEOVER NOT RECORDED/);
            expect(notRecorded).toHaveLength(1);
            expect(notRecorded[0]).toContain(`the transaction at nonce ${run.sent.nonce} (op unnamed) of wallet`);
            expect(notRecorded[0]).toContain(`(${recordErr.message})`);
            // The first head read after the wait bound fails: the taker's bundle hash still counts as able to land.
            const headFault = sc.node.failNext('eth_blockNumber', { after: () => Date.now() - startedAt >= 60_000 });
            await blocksUntil(sc, () => false, 90_000);
            expect(headFault.fired).toBe(1);
            expect(ops('tx.settle.read-failed').some((o) => o.what === 'block number')).toBe(true);
            expect(run.done()).toBe(false);
            expect(ops('tx.replaced.stuck')).toHaveLength(0);
            sc.node.mine({ include: [kept] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: kept });
        },
    );

    it(
        'pins 307:8, 315:114, 317:71, 333:95, 744:24: a stuck settle lent to a taker that re-sends its transaction unchanged, which mines REVERTED, clears the stuck mark and ends reverted under the taker hash',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle, lock } = await graphModules();
            const spender = labelAddress('char-settle.spender');
            sc.node.setRead(TARGET, 'approve(address,uint256)', REVERT_EMPTY);
            const ours = { to: TARGET, data: ERC20.encodeFunctionData('approve', [spender, 1n]), value: 0n };
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 2n }, {}, 'buy', ours);
            sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000, 150n);
            expect(lock.getStuckWallets()[0]).toMatchObject({ nonce: run.sent.nonce, takeoverBlocked: false });
            let takerHash = '';
            const taker = await queueWaiter(sc, 'antirug.approve', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                // Priced for the 150 gwei base fee, under the anti-rug ceiling.
                const s = await signTakeover(sc, t, ours, { maxFeePerGas: 300n * GWEI, maxPriorityFeePerGas: 3n * GWEI });
                t.payload.recordSigned(s.hash, t.grant.nonce);
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                sc.node.mine({ include: [s.hash], baseFeePerGas: 150n * GWEI });
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000, 150n);
            expect(sc.node.succeeded(takerHash)).toBe(false);
            expect(ops('tx.takeover.lend')).toHaveLength(1);
            expect(run.value()).toMatchObject({ kind: 'reverted', hash: takerHash });
            expect(lock.getStuckWallets()).toEqual([]);
            const [same] = alertsMatching(/re-sent unchanged/);
            expect(same).toContain('and REVERTED (status 0): gas paid, nothing executed.');
            expect(same).toContain(`the transaction at nonce ${run.sent.nonce} of wallet`);
            expect(ops('tx.takeover.same-transaction')[0]).toMatchObject({ hash: takerHash, status: 0 });
            // The stuck mark was cleared by the takeover itself, so no WALLET RECOVERED alert follows.
            expect(alertsMatching(/WALLET RECOVERED/)).toHaveLength(0);
        },
    );

    it(
        'pins 488:19, 490:67, 769:23, 769:27, 769:46, 769:75, 770:124, 577:94, 508:84: with the base fee above the anti-rug ceiling an eligible waiter cannot take over; past the bound the wallet is takeover-blocked and alerted naming the token; once the fee falls the lend goes through',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle, lock } = await graphModules();
            const token = labelAddress('char-settle.token');
            const run = await sendAndSettle(
                sc,
                { maxFee: 30n, tip: 2n },
                {
                    token,
                    kind: 'buy',
                    onSigned: (_h, _n, v) => {
                        if (v.takeover) throw new Error('characterization: the write-ahead record is busy');
                    },
                },
            );
            sc.node.mine({ include: [], baseFeePerGas: 400n * GWEI });
            let recorded = '';
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                // Recorded, never sent: the grant comes back unsettled.
                t.payload.recordSigned(s.hash, t.grant.nonce, { token });
                recorded = s.hash;
                return 'recorded-only';
            });
            // Before the 60 s bound: below the bump, nothing alerted.
            await blocksUntil(sc, () => false, 40_000, 400n);
            expect(alertsMatching(/ANTI-RUG BLOCKED/)).toHaveLength(0);
            expect(lock.getStuckWallets()).toEqual([]);
            await blocksUntil(sc, () => alertsMatching(/ANTI-RUG BLOCKED/).length > 0, 40_000, 400n);
            const [blocked] = alertsMatching(/ANTI-RUG BLOCKED/);
            expect(blocked).toContain(`the transaction of \`${token}\` at nonce ${run.sent.nonce}`);
            expect(blocked).toContain('maxFeePerGas needs at least 400.0 gwei, above ETH_ANTIRUG_MAX_GAS_PRICE_GWEI (300.0 gwei)');
            expect(lock.getStuckWallets()[0]).toMatchObject({ nonce: run.sent.nonce, takeoverBlocked: true });
            expect(waiter.started()).toBe(false);
            expect(ops('tx.replaced.stuck')).toHaveLength(0);
            // The fee falls: the takeover bid is valid and the nonce is lent.
            await blocksUntil(sc, waiter.done, 30_000, 20n);
            expect(waiter.value()).toBe('recorded-only');
            expect(ops('tx.takeover.lend')).toHaveLength(1);
            const [notRecorded] = alertsMatching(/TAKEOVER NOT RECORDED/);
            expect(notRecorded).toContain(`the transaction of \`${token}\` at nonce ${run.sent.nonce}`);
            sc.node.mine({ include: [run.sent.hash], baseFeePerGas: 20n * GWEI });
            await blocksUntil(sc, run.done, 30_000, 20n);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
            expect(sc.node.statusOf(recorded)).toBeUndefined();
        },
    );

    it(
        'pins 830:54 and 490:54: on a legacy fee market a gas price above the routine ceiling blocks the replacement (WALLET STUCK on BSC_MAX_GAS_PRICE_GWEI) and one above the anti-rug ceiling blocks the takeover',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2', overrides: { NONCE_LOCK_PRIORITY_WAIT_MS: '600000' } });
            const { lock } = await graphModules();
            sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
            const run = await sendAndSettle(sc, { gasPrice: 3n });
            sc.node.neverMine(run.sent.hash);
            sc.node.setFees({ legacy: true, gasPrice: 25n * GWEI });
            await blocksUntil(sc, () => alertsMatching(/WALLET STUCK/).length > 0, 90_000);
            expect(alertsMatching(/WALLET STUCK/)[0]).toContain('gasPrice at least 25.0 gwei, above BSC_MAX_GAS_PRICE_GWEI (20.0 gwei)');
            expect(walletSends(sc)).toHaveLength(1);
            sc.node.setFees({ legacy: true, gasPrice: 70n * GWEI });
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => 'unused');
            await blocksUntil(sc, () => alertsMatching(/ANTI-RUG BLOCKED/).length > 0, 30_000);
            expect(alertsMatching(/ANTI-RUG BLOCKED/)[0]).toContain('gasPrice needs at least 70.0 gwei, above BSC_ANTIRUG_MAX_GAS_PRICE_GWEI (60.0 gwei)');
            expect(lock.getStuckWallets()[0]).toMatchObject({ takeoverBlocked: true });
            expect(waiter.started()).toBe(false);
            sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
            await blocksUntil(sc, waiter.done, 30_000);
            expect(waiter.value()).toBe('unused');
            // Back from the unused grant, the settle replaces its transaction at the lower price; that replacement mines.
            await blocksUntil(sc, () => walletSends(sc).length === 2, 30_000);
            const repl = must(walletSends(sc)[1], 'walletSends(sc)[1]');
            expect(must(repl.gasPrice, 'repl.gasPrice') * 8n).toBeGreaterThanOrEqual(must(run.sent.gasPrice, 'run.sent.gasPrice') * 9n);
            sc.node.mine({ include: [must(repl.hash, 'repl.hash')] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash, replaced: true });
        },
    );

    it(
        'pins 840:59, 840:109, 571:8, 225:179, 633:69: an anti-rug settle whose tip cannot rise 12.5% under MEV_SELL_MAX_PRIORITY_FEE_GWEI is takeover-blocked with no waiter to alert; consumed by a transaction no scan can read, it ends unattributed and recovers with no hash',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { lock } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 24n }, {}, 'antirug-sell');
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000);
            expect(lock.getStuckWallets()[0]).toMatchObject({ nonce: run.sent.nonce, takeoverBlocked: true });
            const [stuck] = alertsMatching(/WALLET STUCK/);
            expect(stuck).toContain('maxPriorityFeePerGas at least 27.0 gwei, above MEV_SELL_MAX_PRIORITY_FEE_GWEI (25.0 gwei)');
            expect(alertsMatching(/ANTI-RUG BLOCKED/)).toHaveLength(0);
            expect(walletSends(sc)).toHaveLength(1);
            // Another transaction at the nonce mines; every full block read fails from then on.
            const consumerRaw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: run.sent.nonce,
                to: labelAddress('char-settle.consumer'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 80n * GWEI,
                maxPriorityFeePerGas: 30n * GWEI,
            });
            const consumer = sc.node.addForeignTransaction(consumerRaw);
            sc.node.mine({ include: [consumer] });
            const minedAt = Date.now();
            const blockFault = sc.node.failNext('eth_getBlockByNumber', { times: 1_000_000, after: () => Date.now() >= minedAt });
            // (633:69) One nonce read fails once the nonce was seen consumed: it stays decided.
            const nonceFault = sc.node.failNext('eth_getTransactionCount', { after: () => ops('tx.settle.scan-incomplete').length > 0 });
            await blocksUntil(sc, run.done, 90_000);
            expect(blockFault.fired).toBeGreaterThan(0);
            expect(nonceFault.fired).toBe(1);
            expect(ops('tx.settle.read-failed').some((o) => o.what === 'latest nonce')).toBe(true);
            expect(ops('tx.settle.scan-incomplete').length).toBeGreaterThan(0);
            expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: run.sent.nonce, hash: null, receipt: null });
            expect(lock.getStuckWallets()).toEqual([]);
            const [recovered] = alertsMatching(/WALLET RECOVERED/);
            expect(recovered).toContain(`nonce ${run.sent.nonce} of wallet \`${sc.ctx.wallet.address}\` settled (nonce-consumed) after`);
        },
    );

    it(
        'pins 840:75, 609:109: a buy whose tip cannot rise 12.5% under MEV_BUY_MAX_PRIORITY_FEE_GWEI is stuck naming that knob; it then mines REVERTED',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { lock } = await graphModules();
            sc.node.setRead(TARGET, 'approve(address,uint256)', REVERT_EMPTY);
            const ours = { to: TARGET, data: ERC20.encodeFunctionData('approve', [labelAddress('char-settle.spender'), 1n]), value: 0n };
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 24n }, {}, 'buy', ours);
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000);
            expect(lock.getStuckWallets()[0]).toMatchObject({ nonce: run.sent.nonce, takeoverBlocked: false });
            expect(alertsMatching(/WALLET STUCK/)[0]).toContain('maxPriorityFeePerGas at least 27.0 gwei, above MEV_BUY_MAX_PRIORITY_FEE_GWEI (25.0 gwei)');
            sc.node.mine({ include: [run.sent.hash] });
            await blocksUntil(sc, run.done, 30_000);
            expect(sc.node.succeeded(run.sent.hash)).toBe(false);
            expect(run.value()).toMatchObject({ kind: 'reverted', hash: run.sent.hash });
            expect(alertsMatching(/WALLET RECOVERED/)[0]).toContain(`settled (reverted ${run.sent.hash})`);
        },
    );

    it(
        'pins 377:8: an eligible waiter that queues while a replacement is being priced stops that replacement before it is signed; the nonce is lent instead',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            const startedAt = Date.now();
            // getFeeData's priority-fee read is made only by the replacement's market bid.
            const hold = sc.node.hold('eth_maxPriorityFeePerGas', { after: () => Date.now() - startedAt >= 55_000 });
            await blocksUntil(sc, () => hold.parkedNow > 0, 90_000);
            const waiter = await queueWaiter(sc, 'antirug.approve', async () => 'allowance-sufficient');
            hold.release();
            await blocksUntil(sc, waiter.done, 30_000);
            expect(waiter.value()).toBe('allowance-sufficient');
            expect(ops('tx.takeover.lend')).toHaveLength(1);
            expect(ops('tx.takeover.returned').map((o) => o.status)).toEqual(['unused']);
            // The replacement priced while the waiter queued was never signed: the lend came first.
            const lendAt = recordedLogs().findIndex((l) => l.obj?.op === 'tx.takeover.lend');
            const firstReplace = recordedLogs().findIndex((l) => l.obj?.op === 'tx.replaced.stuck');
            expect(firstReplace === -1 || firstReplace > lendAt).toBe(true);
            await blocksUntil(sc, () => walletSends(sc).length === 2, 30_000);
            sc.node.mine({ include: [must(must(walletSends(sc)[1], 'walletSends(sc)[1]').hash, 'walletSends(sc)[1].hash')] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', replaced: true });
        },
    );

    it(
        'pins 825:8, 743:20, 485:8: a failed fee read skips the replacement this check; an eligible waiter that gives up while the takeover bid is priced is not lent to; a failed fee read skips the takeover this check',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            const startedAt = Date.now();
            // (825:8) The replacement's latest-block read is held past ethers' 250 ms request cache, so getFeeData
            // reads the block again; that read fails.
            const h1 = sc.node.hold('eth_getBlockByNumber', { after: () => Date.now() - startedAt >= 55_000 });
            await blocksUntil(sc, () => h1.parkedNow > 0, 90_000);
            await stepFor(300, 50);
            const f1 = sc.node.failNext('eth_getBlockByNumber');
            h1.release();
            await stepFor(1_000, 50);
            expect(f1.fired).toBe(1);
            expect(ops('tx.settle.read-failed').map((o) => o.what)).toEqual(['fee data']);
            expect(walletSends(sc)).toHaveLength(1);
            // The next check replaces it; the replacement is kept out of blocks too.
            await blocksUntil(sc, () => walletSends(sc).length === 2, 30_000);
            // (743:20) A waiter queues (past ethers' 250 ms request cache of the replacement's reads), and gives up while
            // the takeover bid's block read is held.
            await stepFor(1_000, 50);
            const h2 = sc.node.hold('eth_getBlockByNumber');
            const quit = new AbortController();
            const w1 = await queueWaiter(sc, 'antirug.sell', async () => 'w1-ran', quit.signal);
            await stepUntilTrue(() => h2.parkedNow > 0, { what: 'the takeover bid reading the latest block', maxSteps: 2_000 });
            quit.abort(new Error('characterization: the anti-rug exit gave up'));
            await stepFor(10, 1);
            h2.release();
            await stepFor(1_000, 50);
            expect(w1.done()).toBe(true);
            expect(w1.started()).toBe(false);
            expect(ops('tx.takeover.lend')).toHaveLength(0);
            // (485:8) Another waiter queues; the takeover bid's fee read fails the same way as above.
            const h3 = sc.node.hold('eth_getBlockByNumber');
            const w2 = await queueWaiter(sc, 'antirug.sell', async () => 'w2-ran');
            await stepUntilTrue(() => h3.parkedNow > 0, { what: 'the takeover bid reading the latest block', maxSteps: 2_000 });
            await stepFor(300, 50);
            const f3 = sc.node.failNext('eth_getBlockByNumber');
            h3.release();
            await stepFor(500, 50);
            expect(f3.fired).toBe(1);
            expect(ops('tx.settle.read-failed').map((o) => o.what)).toEqual(['fee data', 'fee data']);
            expect(w2.started()).toBe(false);
            // The next check lends to it.
            await blocksUntil(sc, w2.done, 30_000);
            expect(w2.value()).toBe('w2-ran');
            expect(ops('tx.takeover.lend')).toHaveLength(1);
            sc.node.mine({ include: [must(must(walletSends(sc)[1], 'walletSends(sc)[1]').hash, 'walletSends(sc)[1].hash')] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', replaced: true });
        },
    );

    it(
        'pins 679:61, 680:20, 682:24 (a decided takeover), 248:8: a stuck settle lent to a taker whose hash had no visible receipt at the main check; the consumed-nonce scan finds it and the settle is preempted, its stuck mark cleared',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle, lock } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 2n });
            sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000, 150n);
            let takerHash = '';
            let hidden: { readonly hidden: number } | undefined;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(
                    sc,
                    t,
                    { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n },
                    { maxFeePerGas: 300n * GWEI, maxPriorityFeePerGas: 3n * GWEI },
                );
                t.payload.recordSigned(s.hash, t.grant.nonce);
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                sc.node.mine({ include: [s.hash] });
                hidden = sc.node.hideReceipt(s.hash, 2);
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await parkScanRead(sc, () => (hidden?.hidden ?? 0) >= 2);
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000, 150n);
            expect(must(hidden, 'hidden').hidden).toBe(2);
            expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: takerHash, takenBy: 'antirug.sell' });
            expect(alertsMatching(/TAKEN OVER BY ANTI-RUG/)).toHaveLength(1);
            expect(lock.getStuckWallets()).toEqual([]);
            expect(alertsMatching(/WALLET RECOVERED/)).toHaveLength(0);
        },
    );

    it(
        "pins 682:24 (an undecided takeover): the scan finds the taker hash but the taker transaction's read fails; the next check decides it, preempted by the taker hash (finding AUD-TX-068, OD-83)",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            let takerHash = '';
            let hidden: { readonly hidden: number } | undefined;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                t.payload.recordSigned(s.hash, t.grant.nonce);
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                sc.node.mine({ include: [s.hash] });
                hidden = sc.node.hideReceipt(s.hash, 2);
                sc.node.failNext('eth_getTransactionByHash');
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await parkScanRead(sc, () => (hidden?.hidden ?? 0) >= 2);
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000);
            expect(must(hidden, 'hidden').hidden).toBe(2);
            const v = run.value() as { kind: string; takeoverHash?: string };
            // Finding AUD-TX-068, alias F27-TX-001 (OD-83): the next check decides the takeover.
            expect({ kind: v.kind, takenOverAlerts: alertsMatching(/TAKEN OVER BY ANTI-RUG/).length }).toStrictEqual({
                kind: 'preempted-by-antirug',
                takenOverAlerts: 1,
            });
            expect(v.takeoverHash).toBe(takerHash);
            expect(ops('tx.settle.read-failed').some((o) => String(o.what) === `transaction ${takerHash}`)).toBe(true);
        },
    );

    it(
        'pins 684:20, 684:47: a prior hash (the stuck transaction a taker took over) mines with its receipt hidden at the main check; the scan reads it as a lost race',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const priorNonce = sc.node.minedCount(sc.ctx.wallet.address);
            const priorRaw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: priorNonce,
                to: labelAddress('char-settle.lender'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 60n * GWEI,
                maxPriorityFeePerGas: 6n * GWEI,
            });
            const priorHash = must(Transaction.from(priorRaw).hash, 'Transaction.from(priorRaw).hash');
            const run = await sendAndSettle(sc, { maxFee: 40n, tip: 3n }, { priorHashes: [priorHash] }, 'antirug-sell');
            sc.node.neverMine(run.sent.hash);
            // The prior hash mines while the settle's nonce read is parked, so that same check sees the nonce consumed.
            const nonceRead = sc.node.hold('eth_getTransactionCount');
            await stepUntilTrue(() => nonceRead.parkedNow > 0, { what: "the settle's nonce read", maxSteps: 20_000 });
            // Past ethers' 250 ms request cache of the settle's start-block read, so the scan reads the new head.
            await stepFor(300, 50);
            sc.node.addForeignTransaction(priorRaw);
            sc.node.mine({ include: [priorHash] });
            const hidden = sc.node.hideReceipt(priorHash, 1);
            nonceRead.release();
            await parkScanRead(sc, () => hidden.hidden >= 1);
            await blocksUntil(sc, run.done, 30_000);
            expect(hidden.hidden).toBe(1);
            expect(run.value()).toMatchObject({ kind: 'lost-race', nonce: priorNonce, hash: priorHash });
        },
    );

    it('pins 695:34: our own repriced copy found by the scan mined REVERTED is our reverted outcome under its hash', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const spender = labelAddress('char-settle.spender');
        sc.node.setRead(TARGET, 'approve(address,uint256)', REVERT_EMPTY);
        const ours = { to: TARGET, data: ERC20.encodeFunctionData('approve', [spender, 1n]), value: 0n };
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, {}, 'buy', ours);
        sc.node.neverMine(run.sent.hash);
        const copyRaw = await sc.wallet.signTransaction({
            type: 2,
            chainId: 1n,
            nonce: run.sent.nonce,
            ...ours,
            gasLimit: 60_000n,
            maxFeePerGas: 36n * GWEI,
            maxPriorityFeePerGas: 3n * GWEI,
        });
        const copy = sc.node.addForeignTransaction(copyRaw);
        sc.node.mine({ include: [copy] });
        await blocksUntil(sc, run.done, 30_000);
        expect(sc.node.succeeded(copy)).toBe(false);
        expect(run.value()).toMatchObject({ kind: 'reverted', hash: copy });
        expect(ops('tx.settle.repriced-landed').map((o) => o.hash)).toEqual([copy]);
    });
    it(
        'pins 621:20, 626:12: a mined taker hash whose transaction read fails at the main check is undecided; the settle checks again and is preempted',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            let takerHash = '';
            let txFault: { readonly fired: number } | undefined;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                t.payload.recordSigned(s.hash, t.grant.nonce);
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                sc.node.mine({ include: [s.hash] });
                txFault = sc.node.failNext('eth_getTransactionByHash');
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000);
            expect(must(txFault, 'txFault').fired).toBe(1);
            expect(ops('tx.settle.read-failed').map((o) => o.what)).toEqual([`transaction ${takerHash}`]);
            expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: takerHash });
            expect(alertsMatching(/TAKEN OVER BY ANTI-RUG/)).toHaveLength(1);
        },
    );

    it(
        'pins 723:24: a stuck routine sell whose exit is upgraded to anti-rug clears its stuck mark and returns antirug-takeover-due',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { lock } = await graphModules();
            let flag = false;
            let wake!: () => void;
            const woken = new Promise<void>((r) => (wake = r));
            const run = await sendAndSettle(
                sc,
                { maxFee: 60n, tip: 24n },
                { antiRugUpgraded: { requested: () => flag, whenRequested: () => ({ promise: woken, dispose: () => {} }) } },
                'sell',
            );
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000);
            expect(alertsMatching(/WALLET STUCK/)[0]).toContain('above MEV_SELL_MAX_PRIORITY_FEE_GWEI (25.0 gwei)');
            flag = true;
            wake();
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'antirug-takeover-due', nonce: run.sent.nonce });
            expect(lock.getStuckWallets()).toEqual([]);
            expect(ops('tx.settle.antirug-takeover-due')).toHaveLength(1);
        },
    );

    it(
        'pins 707:20, 705:23: a nonce consumed by a transaction older than the 256-block scan window is decided nonce-consumed with no hash after three empty scans',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            const consumerRaw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: run.sent.nonce,
                to: labelAddress('char-settle.consumer'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            });
            const consumer = sc.node.addForeignTransaction(consumerRaw);
            sc.node.mine({ include: [consumer] });
            // Past the scan window before the settle's next check (a node that caught up many blocks at once).
            for (let i = 0; i < settle.MAX_SCAN_BLOCKS + 4; i++) sc.node.mine({ include: [] });
            await blocksUntil(sc, run.done, 60_000);
            expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: run.sent.nonce, hash: null, receipt: null });
            const consumed = ops('tx.settle.nonce-consumed');
            expect(consumed).toHaveLength(1);
            expect(must(consumed[0], 'consumed[0]').attribution).toBeUndefined();
        },
    );
    it(
        "pins 298:8: a taker's bloXroute transaction whose receipt the settle read is reorged out before its transaction read (a private transaction is invisible again): read as not ours, the settle is preempted",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const { settle } = await graphModules();
            sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
            const run = await sendAndSettle(sc, { gasPrice: 3n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            let takerHash = '';
            let minedIn = 0;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                t.payload.recordSigned(s.hash, t.grant.nonce);
                sc.node.acceptRelayTransaction(s.raw, 'bloxroute');
                takerHash = s.hash;
                minedIn = sc.node.mine({ include: [s.hash] });
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            // The settle reads the taker's receipt, then its transaction; that read is parked while a reorg drops it.
            const txRead = sc.node.hold('eth_getTransactionByHash', { after: () => taker.done() });
            await blocksUntil(sc, () => txRead.parkedNow > 0, 30_000);
            const r = sc.node.reorg({ fromBlock: minedIn, drop: [takerHash] });
            expect(r.dropped).toEqual([takerHash]);
            txRead.release();
            await blocksUntil(sc, run.done, 30_000);
            expect(sc.node.statusOf(takerHash)).toBe('accepted');
            expect(run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: takerHash, takenBy: 'antirug.sell' });
            expect(alertsMatching(/TAKEN OVER BY ANTI-RUG/)).toHaveLength(1);
        },
    );
});
