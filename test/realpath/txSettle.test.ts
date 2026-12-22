// test/realpath/txSettle.test.ts
// Phase 24 plan 24-12 Task 10 (D-04, D-05; OD-54; review concerns L289 and L290 @0b6e6a0): the settle
// helper src/utils/txSettle.ts settleUnderLock, driven on the real path: the scenario's own bot wallet
// and HTTP provider against the FakeNode, a public transaction sent inside the graph's real
// withNonceLock, the settle awaited inside that same lock (as every caller does). The cases:
//   (1) mined; (2) replaced by us (our own repriced copy mines); (3) the nonce consumed by another
//   transaction; (4) stuck past PUBLIC_TX_WAIT_MS, then replaced on the same nonce at both fee fields
//   >= 1.125 x and mined; (5) the same on a legacy (BSC-shaped) fee market, gasPrice >= 1.125 x;
//   (6) stuck at the ceiling (the base fee above ETH_MAX_GAS_PRICE_GWEI) then replaced and recovered
//   when the fee falls; (7) a replacement's hash reaches onSigned before the node sees it; (8) a
//   throwing onSigned sends nothing and the lock is kept; (9) getStuckWallets() lists the stuck wallet
//   (and a lock-wait timeout on it names the stuck nonce), GET /health reports it as stuckWallets, and
//   both drop it on recovery.
// Fake time: a block every 12 s, each mined with an explicit include list (an unnamed pending
// transaction stays pending); each case reads its result within a stated bound.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction, parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from './harness/chain.ts';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
import { dashboardOverrides, openDashboard } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { must } from '../helpers/must.ts';

type TxSettleModule = typeof import('../../src/submission/txSettle.ts');
type NonceAuthorityModule = typeof import('../../src/infra/concurrency/nonceAuthority.ts');

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('tx-settle.target');

/** The graph's own module instances (loadGraph ran vi.resetModules first; see fixtures/AUD-TX-002-lock.ts). */
async function graphModules(): Promise<{ settle: TxSettleModule; lock: NonceAuthorityModule }> {
    return { settle: await import('../../src/submission/txSettle.ts'), lock: await import('../../src/infra/concurrency/nonceAuthority.ts') };
}

interface Run {
    sent: TransactionResponse;
    result: Promise<unknown>;
    done: () => boolean;
    value(): unknown;
}

/**
 * Send one public transaction from the bot wallet inside its real wallet lock and settle it there.
 * `fees`: EIP-1559 maxFee/tip in gwei, or a legacy gasPrice.
 */
async function sendAndSettle(
    sc: Scenario,
    fees: { maxFee: bigint; tip: bigint } | { gasPrice: bigint },
    opts: Parameters<TxSettleModule['settleUnderLock']>[4] = {},
    leg: 'buy' | 'sell' | 'antirug-sell' = 'buy',
): Promise<Run> {
    const { settle, lock } = await graphModules();
    let sentResolve!: (tx: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    const result = lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const fee =
            'gasPrice' in fees
                ? { type: 0, gasPrice: fees.gasPrice * GWEI }
                : { type: 2, maxFeePerGas: fees.maxFee * GWEI, maxPriorityFeePerGas: fees.tip * GWEI };
        const tx = await sc.ctx.wallet.sendTransaction({ to: TARGET, value: parseEther('0.001'), gasLimit: 21_000n, ...fee });
        sentResolve(tx);
        return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, leg, opts);
    });
    result.then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > 0, { what: 'the transaction reaching the node', maxSteps: 2_000 });
    const sent = await sentP;
    return { sent, result, done: () => done, value: () => value };
}

/** Mine an empty block every 12 s of fake time until `pred()` holds or `windowMs` passed (a bounded wait). */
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

function opCount(op: string): number {
    return recordedLogs().filter((l) => l.obj?.op === op).length;
}

function alertsMatching(re: RegExp): string[] {
    return recordedAlerts()
        .map((a) => a.message)
        .filter((m) => re.test(m));
}

describe('settleUnderLock (plan 24-12 Task 10, D-04, D-05)', () => {
    // Each case: limit 60 s. Measured alone 0.08 to 1.1 s per case (4.8 s for the nine); each boots a
    // scenario graph, whose cold load is the slow part under a full parallel run.
    it('(1) mined: a receipt for the sent hash settles it as mined', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
        sc.node.mine({ include: [run.sent.hash] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash, replaced: false });
        expect(walletSends(sc)).toHaveLength(1);
    });

    it('(2) replaced by us: our own repriced copy (same target, calldata, value) mines and is our outcome under its hash', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
        sc.node.neverMine(run.sent.hash);
        const o = run.sent;
        const raw = await sc.wallet.signTransaction({
            type: 2,
            chainId: o.chainId,
            nonce: o.nonce,
            to: must(o.to, 'o.to'),
            data: o.data,
            value: o.value,
            gasLimit: o.gasLimit,
            maxFeePerGas: (must(o.maxFeePerGas, 'o.maxFeePerGas') * 12n) / 10n,
            maxPriorityFeePerGas: (must(o.maxPriorityFeePerGas, 'o.maxPriorityFeePerGas') * 12n) / 10n,
        });
        const copy = sc.node.addForeignTransaction(raw);
        sc.node.mine({ include: [copy] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: copy, replaced: true });
        expect(opCount('tx.settle.repriced-landed')).toBe(1);
    });

    it('(3) consumed by another: a different transaction at the nonce mines and the settle reports it, not ours', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
        sc.node.neverMine(run.sent.hash);
        const o = run.sent;
        const raw = await sc.wallet.signTransaction({
            type: 2,
            chainId: o.chainId,
            nonce: o.nonce,
            to: labelAddress('tx-settle.other'),
            data: '0x',
            value: 1n,
            gasLimit: 21_000n,
            maxFeePerGas: 40n * GWEI,
            maxPriorityFeePerGas: 3n * GWEI,
        });
        const other = sc.node.addForeignTransaction(raw);
        sc.node.mine({ include: [other] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: o.nonce, hash: other });
    });

    it(
        '(4) stuck then replaced: still unmined at PUBLIC_TX_WAIT_MS, it is resent on the same nonce with both fee fields >= 1.125 x, and the replacement mining settles it',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
            const [orig, repl] = walletSends(sc);
            expect(must(repl, 'repl').nonce).toBe(must(orig, 'orig').nonce);
            expect(must(repl, 'repl').data).toBe(must(orig, 'orig').data);
            expect(must(must(repl, 'repl').maxFeePerGas, 'repl.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
                must(must(orig, 'orig').maxFeePerGas, 'orig.maxFeePerGas') * 9n,
            );
            expect(must(must(repl, 'repl').maxPriorityFeePerGas, 'repl.maxPriorityFeePerGas') * 8n).toBeGreaterThanOrEqual(
                must(must(orig, 'orig').maxPriorityFeePerGas, 'orig.maxPriorityFeePerGas') * 9n,
            );
            expect(must(must(repl, 'repl').maxFeePerGas, 'repl.maxFeePerGas')).toBeLessThanOrEqual(sc.ctx.chain.gas.maxGasPriceWei);
            expect(alertsMatching(/TX REPLACED/)).toHaveLength(1);
            expect(run.done()).toBe(false);
            sc.node.mine({ include: [must(must(repl, 'repl').hash, 'repl.hash')] });
            await blocksUntil(sc, run.done, 60_000);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: must(repl, 'repl').hash, replaced: true });
        },
    );

    it('(5) legacy fee market (BSC-shaped): stuck then replaced with gasPrice >= 1.125 x the previous bid', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
        const run = await sendAndSettle(sc, { gasPrice: 3n });
        sc.node.neverMine(run.sent.hash);
        await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
        const [orig, repl] = walletSends(sc);
        expect(must(repl, 'repl').type).toBe(0);
        expect(must(repl, 'repl').nonce).toBe(must(orig, 'orig').nonce);
        expect(must(must(repl, 'repl').gasPrice, 'repl.gasPrice') * 8n).toBeGreaterThanOrEqual(must(must(orig, 'orig').gasPrice, 'orig.gasPrice') * 9n);
        expect(must(must(repl, 'repl').gasPrice, 'repl.gasPrice')).toBeLessThanOrEqual(sc.ctx.chain.gas.maxGasPriceWei);
        sc.node.mine({ include: [must(must(repl, 'repl').hash, 'repl.hash')] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: must(repl, 'repl').hash });
    });

    it(
        '(6) stuck at the ceiling (base fee above ETH_MAX_GAS_PRICE_GWEI) keeps the lock and alerts; when the fee falls a valid replacement is sent and its mining recovers the wallet',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { lock } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            await blocksUntil(sc, () => alertsMatching(/WALLET STUCK/).length > 0, 90_000, 150n);
            expect(walletSends(sc)).toHaveLength(1);
            expect(opCount('tx.stuck.ceiling')).toBe(1);
            expect(alertsMatching(/WALLET STUCK/)[0]).toContain('ETH_MAX_GAS_PRICE_GWEI');
            // Two more minutes at the high fee: no replacement, no repeated alert (at most once per 10 x the bound), lock kept.
            await blocksUntil(sc, () => false, 120_000, 150n);
            expect(walletSends(sc)).toHaveLength(1);
            expect(alertsMatching(/WALLET STUCK/)).toHaveLength(1);
            expect(run.done()).toBe(false);
            // The fee falls: the next block's re-check sends a valid replacement.
            await blocksUntil(sc, () => walletSends(sc).length === 2, 60_000, 20n);
            const [orig, repl] = walletSends(sc);
            expect(must(must(repl, 'repl').maxFeePerGas, 'repl.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
                must(must(orig, 'orig').maxFeePerGas, 'orig.maxFeePerGas') * 9n,
            );
            expect(lock.getStuckWallets()).toHaveLength(1);
            sc.node.mine({ include: [must(must(repl, 'repl').hash, 'repl.hash')] });
            await blocksUntil(sc, run.done, 60_000, 20n);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: must(repl, 'repl').hash });
            expect(lock.getStuckWallets()).toEqual([]);
            expect(alertsMatching(/WALLET RECOVERED/)).toHaveLength(1);
        },
    );

    it("(7) a replacement's hash is passed to onSigned before the node receives it", { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const seen: Array<{ hash: string; nonce: number; nodeHadIt: boolean; deadlineTs?: number }> = [];
        const run = await sendAndSettle(
            sc,
            { maxFee: 30n, tip: 2n },
            {
                deadlineTs: 1_800_000_000,
                onSigned: (hash, nonce, validity) =>
                    seen.push({ hash, nonce, nodeHadIt: sc.node.statusOf(hash) !== undefined, deadlineTs: validity.deadlineTs }),
            },
        );
        sc.node.neverMine(run.sent.hash);
        await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
        const repl = must(walletSends(sc)[1], 'walletSends(sc)[1]');
        expect(seen).toEqual([{ hash: repl.hash, nonce: run.sent.nonce, nodeHadIt: false, deadlineTs: 1_800_000_000 }]);
        sc.node.mine({ include: [must(repl.hash, 'repl.hash')] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash });
    });

    it('(8) a throwing onSigned sends nothing, alerts, and keeps the lock until the nonce settles', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        let calls = 0;
        const run = await sendAndSettle(
            sc,
            { maxFee: 30n, tip: 2n },
            {
                onSigned: () => {
                    calls += 1;
                    throw new Error('intent row write refused');
                },
            },
        );
        await blocksUntil(sc, () => calls > 0, 90_000);
        await blocksUntil(sc, () => false, 24_000);
        expect(walletSends(sc)).toHaveLength(1);
        expect(opCount('tx.replace.record-failed')).toBeGreaterThanOrEqual(1);
        expect(alertsMatching(/TX NOT REPLACED/).length).toBeGreaterThanOrEqual(1);
        expect(run.done()).toBe(false);
        // The original mines: the settle ends on it (the lock was held the whole time).
        sc.node.mine({ include: [run.sent.hash] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
    });

    it(
        '(9) getStuckWallets and GET /health list the stuck wallet with its nonce and hash, a lock-wait timeout on it names the stuck nonce, and the mark is dropped on recovery',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { NONCE_LOCK_WAIT_MS: '400000', ...(await dashboardOverrides()) } });
            const { dash, cookie } = await openDashboard(sc);
            // Plan 24-28 Task 2 (AUD-API-026, IN-36): the quarantine is served behind the session, at /api/health/detail.
            const health = async (): Promise<unknown> =>
                ((await stepUntil(dash.request('GET', '/api/health/detail', { cookie }))).body as { stuckWallets: unknown }).stuckWallets;
            expect(await health()).toEqual([]);
            const { lock } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 60n, tip: 2n });
            sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000, 150n);
            const [mark] = lock.getStuckWallets();
            expect(mark).toMatchObject({ chain: 'eth', wallet: sc.ctx.wallet.address.toLowerCase(), nonce: run.sent.nonce, hash: run.sent.hash });
            expect(must(mark, 'mark').reason).toContain('ETH_MAX_GAS_PRICE_GWEI');
            expect(await health()).toEqual([mark]);
            // A later op for the wallet waits its bound and is dropped; its alert names the stuck nonce.
            const probe = lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => 'ran');
            let probeErr: unknown;
            probe.catch((e: unknown) => {
                probeErr = e;
            });
            await blocksUntil(sc, () => probeErr !== undefined, 430_000, 150n);
            expect(String((probeErr as { message?: unknown }).message)).toContain('wait timeout');
            expect(alertsMatching(new RegExp(`STUCK behind nonce ${run.sent.nonce} \\(transaction ${run.sent.hash}`))).toHaveLength(1);
            // The original mines once the fee falls: the mark is dropped.
            sc.node.mine({ include: [run.sent.hash], baseFeePerGas: 20n * GWEI });
            await blocksUntil(sc, run.done, 60_000, 20n);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
            expect(lock.getStuckWallets()).toEqual([]);
            expect(await health()).toEqual([]);
        },
    );
});

/**
 * A priority waiter on the bot wallet, queued now through the graph's real withNonceLock with `op`.
 * `body` runs inside its turn (it reads the takeover grant there, as every exit acquisition body does).
 */
async function queueWaiter(
    sc: Scenario,
    op: string,
    body: () => Promise<unknown> = async () => 'ran',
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
        { lane: 'priority', op },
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

/**
 * A taker body (D-57): reads the grant, signs on the lent nonce with both fee fields raised 12.5% over
 * the lender's bid through replacementBid's takeover mode, records the hash before the broadcast,
 * broadcasts it, and returns what it did. `before` runs first (to mine the stuck hash for a lost race).
 */
function takerBody(
    sc: Scenario,
    seen: { grantNonce?: number; hash?: string; lostRace?: boolean; recordedBeforeNode?: boolean },
    before?: () => void,
): () => Promise<unknown> {
    return async () => {
        const { settle } = await graphModules();
        const rec = await import('../../src/submission/mev/reconciliation.ts');
        before?.();
        const t = settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address);
        if (t === null) return 'no-grant';
        seen.grantNonce = t.grant.nonce;
        // The node's own count (an ethers read could be answered from its 250 ms request cache).
        const latest = sc.node.minedCount(sc.ctx.wallet.address);
        if (latest > t.grant.nonce) {
            seen.lostRace = true;
            t.grant.settle({ status: 'lost-race' });
            return 'lost-race';
        }
        const r = rec.replacementBid(t.payload.previousBid, t.payload.previousBid, t.payload.ceilings, t.payload.feeMarket, { takeover: true });
        if (r.kind !== 'bid') throw new Error(`takerBody: no valid takeover bid (${r.field})`);
        const raw = await sc.ctx.wallet.signTransaction({
            type: 2,
            chainId: 1n,
            nonce: t.grant.nonce,
            to: labelAddress('tx-settle.antirug'),
            data: '0x',
            value: 0n,
            gasLimit: 21_000n,
            ...(r.bid as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }),
        });
        const hash = must(Transaction.from(raw).hash, 'Transaction.from(raw).hash');
        t.payload.recordSigned(hash, t.grant.nonce, { token: labelAddress('tx-settle.token-t') });
        seen.recordedBeforeNode = sc.node.statusOf(hash) === undefined;
        await sc.ctx.httpProvider.broadcastTransaction(raw);
        seen.hash = hash;
        sc.node.mine({ include: [hash] });
        t.grant.settle({ status: 'taken', hash });
        return 'taken';
    };
}

describe('settleUnderLock D-57 / D-58 takeover (plan 24-12 Task 10)', () => {
    // Each case: limit 60 s (same basis as above).
    it(
        'lend: an anti-rug waiter queued behind a settling buy is lent the nonce within one wake, below the ceiling, with no replacement of the buy; the taken hash mining returns preempted-by-antirug with one alert naming both',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const recorded: Array<{ hash: string; takeover?: { by: string } }> = [];
            const run = await sendAndSettle(
                sc,
                { maxFee: 30n, tip: 2n },
                { onSigned: (hash, _n, v) => recorded.push({ hash, takeover: v.takeover }), token: labelAddress('tx-settle.token-u'), kind: 'buy' },
            );
            sc.node.neverMine(run.sent.hash);
            // The settle has made its first chain read and is asleep in its per-block wait (next re-check
            // at 12 s) before the waiter queues, so only the wake can lend within the bound below.
            await blocksUntil(sc, () => false, 3_000);
            expect(run.done()).toBe(false);
            const queuedAt = Date.now();
            const seen: { grantNonce?: number; hash?: string; recordedBeforeNode?: boolean } = {};
            const taker = await queueWaiter(sc, 'antirug.sell', takerBody(sc, seen));
            await blocksUntil(sc, taker.done, 30_000);
            expect(taker.value()).toBe('taken');
            // Within one wake: under 2 s of fake time, so the queueing itself woke the settle (one eth
            // per-block re-check is 12 s; a settle that saw the waiter only at its next re-check fails
            // here), and well before the buy's 60 s wait bound; no replacement of the buy was signed.
            expect(Date.now() - queuedAt).toBeLessThan(2_000);
            expect(seen.grantNonce).toBe(run.sent.nonce);
            const [, takeover] = walletSends(sc);
            expect(walletSends(sc)).toHaveLength(2);
            expect(must(takeover, 'takeover').hash).toBe(seen.hash);
            expect(must(must(takeover, 'takeover').maxFeePerGas, 'takeover.maxFeePerGas') * 8n).toBeGreaterThanOrEqual(
                must(run.sent.maxFeePerGas, 'run.sent.maxFeePerGas') * 9n,
            );
            expect(must(must(takeover, 'takeover').maxPriorityFeePerGas, 'takeover.maxPriorityFeePerGas') * 8n).toBeGreaterThanOrEqual(
                must(run.sent.maxPriorityFeePerGas, 'run.sent.maxPriorityFeePerGas') * 9n,
            );
            expect(seen.recordedBeforeNode).toBe(true);
            expect(recorded).toEqual([{ hash: seen.hash, takeover: { by: 'antirug.sell' } }]);
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({
                kind: 'preempted-by-antirug',
                nonce: run.sent.nonce,
                cancelledHashes: [run.sent.hash],
                takeoverHash: seen.hash,
                takenBy: 'antirug.sell',
            });
            expect(opCount('tx.replaced.stuck')).toBe(0);
            const both = alertsMatching(/TAKEN OVER BY ANTI-RUG/);
            expect(both).toHaveLength(1);
            expect(both[0]).toContain(run.sent.hash);
            expect(both[0]).toContain(must(seen.hash, 'seen.hash'));
        },
    );

    it(
        'lost race: the stuck hash mines before the taker signs; the taker settles lost-race and the lender returns its own mined outcome',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            const seen: { lostRace?: boolean } = {};
            const taker = await queueWaiter(
                sc,
                'antirug.sell',
                takerBody(sc, seen, () => sc.node.mine({ include: [run.sent.hash] })),
            );
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000);
            expect(taker.value()).toBe('lost-race');
            expect(seen.lostRace).toBe(true);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
            expect(alertsMatching(/TAKEN OVER BY ANTI-RUG/)).toHaveLength(0);
        },
    );

    it(
        "lost race after signing: a taker whose prior hash (the settling transaction it took over) mines after the taker signed settles lost-race with that hash, never mined: that receipt is not the taker's landing",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const priorNonce = sc.node.minedCount(sc.ctx.wallet.address);
            // The lender's transaction reaches this node after the taker's, priced above it so the node
            // admits it (a mempool that kept the lender's copy and mined it); the settle sees what it would
            // on any node: a receipt for the prior hash and none for its own.
            const priorRaw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: priorNonce,
                to: labelAddress('tx-settle.lender'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 60n * GWEI,
                maxPriorityFeePerGas: 6n * GWEI,
            });
            const priorHash = must(Transaction.from(priorRaw).hash, 'Transaction.from(priorRaw).hash');
            const run = await sendAndSettle(sc, { maxFee: 40n, tip: 3n }, { priorHashes: [priorHash] }, 'antirug-sell');
            expect(run.sent.nonce).toBe(priorNonce);
            sc.node.neverMine(run.sent.hash);
            expect(sc.node.addForeignTransaction(priorRaw)).toBe(priorHash);
            sc.node.mine({ include: [priorHash] });
            await blocksUntil(sc, run.done, 30_000);
            expect(run.value()).toMatchObject({ kind: 'lost-race', nonce: priorNonce, hash: priorHash });
            expect(sc.node.statusOf(run.sent.hash)).not.toBe('mined');
        },
    );

    it(
        'unused grant: a taker that signs nothing hands the nonce back; the settle keeps holding the lock and settles its own transaction',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            const taker = await queueWaiter(sc, 'antirug.approve', async () => 'allowance-sufficient');
            await blocksUntil(sc, taker.done, 30_000);
            expect(taker.value()).toBe('allowance-sufficient');
            expect(
                recordedLogs()
                    .filter((l) => l.obj?.op === 'tx.takeover.returned')
                    .map((l) => l.obj?.status),
            ).toEqual(['unused']);
            const routine = (await graphModules()).lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => 'routine-ran');
            let routineDone = false;
            routine.then(
                () => (routineDone = true),
                () => (routineDone = true),
            );
            await blocksUntil(sc, () => false, 24_000);
            expect(run.done()).toBe(false);
            expect(routineDone).toBe(false);
            expect(walletSends(sc)).toHaveLength(1);
            sc.node.mine({ include: [run.sent.hash] });
            await blocksUntil(sc, () => run.done() && routineDone, 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
        },
    );

    it(
        'a priority waiter outside TAKEOVER_ELIGIBLE_OPS (test.priority-other) is never lent the nonce and does not wake the settle',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            const other = await queueWaiter(sc, 'test.priority-other');
            await blocksUntil(sc, () => false, 30_000);
            expect(other.started()).toBe(false);
            expect(opCount('tx.takeover.lend')).toBe(0);
            sc.node.mine({ include: [run.sent.hash] });
            await blocksUntil(sc, () => run.done() && other.done(), 30_000);
            expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
            expect(other.value()).toBe('ran');
        },
    );

    it('a settle on the antirug-sell leg is never lent to a later anti-rug waiter (AC-24 arrival order)', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, {}, 'antirug-sell');
        const waiter = await queueWaiter(sc, 'antirug.sell');
        await blocksUntil(sc, () => false, 30_000);
        expect(waiter.started()).toBe(false);
        expect(opCount('tx.takeover.lend')).toBe(0);
        sc.node.mine({ include: [run.sent.hash] });
        await blocksUntil(sc, () => run.done() && waiter.done(), 30_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
        expect(waiter.value()).toBe('ran');
    });

    it(
        'a healthy antirug-sell settle with an eligible waiter queued sets no stuck mark through its first wait and after a valid self-replacement; only once a later bound elapses with the anti-rug ceiling blocking it is it takeoverBlocked (one blocked alert), and false again after a valid replacement',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { NONCE_LOCK_PRIORITY_WAIT_MS: '600000' } });
            const { lock } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, {}, 'antirug-sell');
            sc.node.neverMine(run.sent.hash);
            const waiter = await queueWaiter(sc, 'antirug.sell');
            await blocksUntil(sc, () => false, 50_000);
            expect(lock.getStuckWallets()).toEqual([]);
            expect(alertsMatching(/WALLET STUCK|ANTI-RUG BLOCKED/)).toHaveLength(0);
            await blocksUntil(sc, () => walletSends(sc).length === 2, 30_000);
            expect(lock.getStuckWallets()).toEqual([]);
            expect(waiter.started()).toBe(false);
            const repl = must(walletSends(sc)[1], 'walletSends(sc)[1]');
            sc.node.neverMine(must(repl.hash, 'repl.hash'));
            await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 120_000, 400n);
            expect(lock.getStuckWallets()[0]).toMatchObject({ nonce: run.sent.nonce, takeoverBlocked: true, ownerOp: 'unnamed' });
            expect(opCount('tx.stuck.antirug-blocked')).toBe(1);
            await blocksUntil(sc, () => walletSends(sc).length === 3, 60_000, 20n);
            expect(lock.getStuckWallets()[0]).toMatchObject({ takeoverBlocked: false });
            sc.node.mine({ include: [must(must(walletSends(sc)[2], 'walletSends(sc)[2]').hash, 'walletSends(sc)[2].hash')] });
            await blocksUntil(sc, () => run.done() && waiter.done(), 60_000, 20n);
            expect(lock.getStuckWallets()).toEqual([]);
            expect(waiter.value()).toBe('ran');
        },
    );

    it(
        'antiRugUpgraded.requested() turning true at a below-ceiling wait returns antirug-takeover-due with the anti-rug ceilings, woken by whenRequested()',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            let flag = false;
            let wake!: () => void;
            const woken = new Promise<void>((r) => (wake = r));
            const run = await sendAndSettle(
                sc,
                { maxFee: 30n, tip: 2n },
                { antiRugUpgraded: { requested: () => flag, whenRequested: () => ({ promise: woken, dispose: () => {} }) } },
                'sell',
            );
            await blocksUntil(sc, () => false, 5_000);
            expect(run.done()).toBe(false);
            flag = true;
            wake();
            const at = Date.now();
            await blocksUntil(sc, run.done, 30_000);
            expect(Date.now() - at).toBeLessThan(2_000);
            const v = run.value() as { kind: string; nonce: number; grant: { ceilings: { totalWei: bigint } } };
            expect(v.kind).toBe('antirug-takeover-due');
            expect(v.nonce).toBe(run.sent.nonce);
            expect(v.grant.ceilings.totalWei).toBe(sc.ctx.chain.gas.antiRugMaxGasPriceWei);
        },
    );

    // Plan 24-18 Task 6 (AUD-API-004, D-58 (a)): Emergency Sell All's two acquisitions are eligible too.
    it(
        'TAKEOVER_ELIGIBLE_OPS equals the ops nonceLockOptsForExit gives the anti-rug and operator-emergency reasons on the priority lane, both steps',
        { timeout: 60_000 },
        async () => {
            await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const exit = await import('../../src/exit/exitEngine.ts');
            const ops = (['anti-rug', 'operator-emergency'] as const).flatMap((reason) =>
                (['approve', 'sell'] as const).map((step) => exit.nonceLockOptsForExit(reason, step)),
            );
            expect(ops.map((o) => o.op)).toEqual(['antirug.approve', 'antirug.sell', 'operator.emergency-approve', 'operator.emergency-sell']);
            expect(ops.every((o) => o.lane === 'priority')).toBe(true);
            expect(new Set(ops.map((o) => o.op))).toEqual(new Set(settle.TAKEOVER_ELIGIBLE_OPS));
        },
    );
});
