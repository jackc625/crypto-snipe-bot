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
import { labelAddress } from './harness/chain';
import { recordedAlerts, recordedLogs } from './harness/capture';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world';
import { dashboardOverrides, openDashboard } from './triage/fixtures/AUD-API-001-dashboard-sell';

type TxSettleModule = typeof import('../../src/utils/txSettle');
type NonceAuthorityModule = typeof import('../../src/utils/nonceAuthority');

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('tx-settle.target');

/** The graph's own module instances (loadGraph ran vi.resetModules first; see fixtures/AUD-TX-002-lock.ts). */
async function graphModules(): Promise<{ settle: TxSettleModule; lock: NonceAuthorityModule }> {
    return { settle: await import('../../src/utils/txSettle'), lock: await import('../../src/utils/nonceAuthority') };
}

interface Run {
    sent: TransactionResponse;
    result: Promise<unknown>;
    done(): boolean;
    value(): unknown;
}

/**
 * Send one public transaction from the bot wallet inside its real wallet lock and settle it there.
 * `fees`: EIP-1559 maxFee/tip in gwei, or a legacy gasPrice.
 */
async function sendAndSettle(sc: Scenario, fees: { maxFee: bigint; tip: bigint } | { gasPrice: bigint }, opts: Parameters<TxSettleModule['settleUnderLock']>[4] = {}): Promise<Run> {
    const { settle, lock } = await graphModules();
    let sentResolve!: (tx: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    const result = lock.withNonceLock(sc.ctx.wallet.address, async () => {
        const fee = 'gasPrice' in fees ? { type: 0, gasPrice: fees.gasPrice * GWEI } : { type: 2, maxFeePerGas: fees.maxFee * GWEI, maxPriorityFeePerGas: fees.tip * GWEI };
        const tx = await sc.ctx.wallet.sendTransaction({ to: TARGET, value: parseEther('0.001'), gasLimit: 21_000n, ...fee });
        sentResolve(tx);
        return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'buy', opts);
    });
    result.then(
        (v) => {
            done = true;
            value = v;
        },
        (e) => {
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
    return recordedAlerts().map((a) => String(a.message)).filter((m) => re.test(m));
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
        const raw = await sc.wallet.signTransaction({ type: 2, chainId: o.chainId, nonce: o.nonce, to: o.to!, data: o.data, value: o.value, gasLimit: o.gasLimit, maxFeePerGas: (o.maxFeePerGas! * 12n) / 10n, maxPriorityFeePerGas: (o.maxPriorityFeePerGas! * 12n) / 10n });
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
        const raw = await sc.wallet.signTransaction({ type: 2, chainId: o.chainId, nonce: o.nonce, to: labelAddress('tx-settle.other'), data: '0x', value: 1n, gasLimit: 21_000n, maxFeePerGas: 40n * GWEI, maxPriorityFeePerGas: 3n * GWEI });
        const other = sc.node.addForeignTransaction(raw);
        sc.node.mine({ include: [other] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: o.nonce, hash: other });
    });

    it('(4) stuck then replaced: still unmined at PUBLIC_TX_WAIT_MS, it is resent on the same nonce with both fee fields >= 1.125 x, and the replacement mining settles it', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
        sc.node.neverMine(run.sent.hash);
        await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
        const [orig, repl] = walletSends(sc);
        expect(repl.nonce).toBe(orig.nonce);
        expect(repl.data).toBe(orig.data);
        expect(repl.maxFeePerGas! * 8n).toBeGreaterThanOrEqual(orig.maxFeePerGas! * 9n);
        expect(repl.maxPriorityFeePerGas! * 8n).toBeGreaterThanOrEqual(orig.maxPriorityFeePerGas! * 9n);
        expect(repl.maxFeePerGas!).toBeLessThanOrEqual(sc.ctx.chain.gas.maxGasPriceWei);
        expect(alertsMatching(/TX REPLACED/)).toHaveLength(1);
        expect(run.done()).toBe(false);
        sc.node.mine({ include: [repl.hash!] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash, replaced: true });
    });

    it('(5) legacy fee market (BSC-shaped): stuck then replaced with gasPrice >= 1.125 x the previous bid', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
        const run = await sendAndSettle(sc, { gasPrice: 3n });
        sc.node.neverMine(run.sent.hash);
        await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
        const [orig, repl] = walletSends(sc);
        expect(repl.type).toBe(0);
        expect(repl.nonce).toBe(orig.nonce);
        expect(repl.gasPrice! * 8n).toBeGreaterThanOrEqual(orig.gasPrice! * 9n);
        expect(repl.gasPrice!).toBeLessThanOrEqual(sc.ctx.chain.gas.maxGasPriceWei);
        sc.node.mine({ include: [repl.hash!] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash });
    });

    it('(6) stuck at the ceiling (base fee above ETH_MAX_GAS_PRICE_GWEI) keeps the lock and alerts; when the fee falls a valid replacement is sent and its mining recovers the wallet', { timeout: 60_000 }, async () => {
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
        expect(repl.maxFeePerGas! * 8n).toBeGreaterThanOrEqual(orig.maxFeePerGas! * 9n);
        expect(lock.getStuckWallets()).toHaveLength(1);
        sc.node.mine({ include: [repl.hash!] });
        await blocksUntil(sc, run.done, 60_000, 20n);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash });
        expect(lock.getStuckWallets()).toEqual([]);
        expect(alertsMatching(/WALLET RECOVERED/)).toHaveLength(1);
    });

    it('(7) a replacement\'s hash is passed to onSigned before the node receives it', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const seen: Array<{ hash: string; nonce: number; nodeHadIt: boolean; deadlineTs?: number }> = [];
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, {
            deadlineTs: 1_800_000_000,
            onSigned: (hash, nonce, validity) => seen.push({ hash, nonce, nodeHadIt: sc.node.statusOf(hash) !== undefined, deadlineTs: validity.deadlineTs }),
        });
        sc.node.neverMine(run.sent.hash);
        await blocksUntil(sc, () => walletSends(sc).length === 2, 90_000);
        const repl = walletSends(sc)[1];
        expect(seen).toEqual([{ hash: repl.hash, nonce: run.sent.nonce, nodeHadIt: false, deadlineTs: 1_800_000_000 }]);
        sc.node.mine({ include: [repl.hash!] });
        await blocksUntil(sc, run.done, 60_000);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: repl.hash });
    });

    it('(8) a throwing onSigned sends nothing, alerts, and keeps the lock until the nonce settles', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        let calls = 0;
        const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n }, {
            onSigned: () => {
                calls += 1;
                throw new Error('intent row write refused');
            },
        });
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

    it('(9) getStuckWallets and GET /health list the stuck wallet with its nonce and hash, a lock-wait timeout on it names the stuck nonce, and the mark is dropped on recovery', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { NONCE_LOCK_WAIT_MS: '5000', ...(await dashboardOverrides()) } });
        const { dash } = await openDashboard(sc);
        const health = async (): Promise<unknown> => ((await stepUntil(dash.request('GET', '/health', {}))).body as { stuckWallets: unknown }).stuckWallets;
        expect(await health()).toEqual([]);
        const { lock } = await graphModules();
        const run = await sendAndSettle(sc, { maxFee: 60n, tip: 2n });
        sc.node.mine({ include: [], baseFeePerGas: 150n * GWEI });
        await blocksUntil(sc, () => lock.getStuckWallets().length > 0, 90_000, 150n);
        const [mark] = lock.getStuckWallets();
        expect(mark).toMatchObject({ chain: 'eth', wallet: sc.ctx.wallet.address.toLowerCase(), nonce: run.sent.nonce, hash: run.sent.hash });
        expect(mark.reason).toContain('ETH_MAX_GAS_PRICE_GWEI');
        expect(await health()).toEqual([mark]);
        // A later op for the wallet waits its bound and is dropped; its alert names the stuck nonce.
        const probe = lock.withNonceLock(sc.ctx.wallet.address, async () => 'ran');
        let probeErr: unknown;
        probe.catch((e) => (probeErr = e));
        await blocksUntil(sc, () => probeErr !== undefined, 30_000, 150n);
        expect(String((probeErr as Error).message)).toContain('wait timeout');
        expect(alertsMatching(new RegExp(`STUCK behind nonce ${run.sent.nonce} \\(transaction ${run.sent.hash}`))).toHaveLength(1);
        // The original mines once the fee falls: the mark is dropped.
        sc.node.mine({ include: [run.sent.hash], baseFeePerGas: 20n * GWEI });
        await blocksUntil(sc, run.done, 60_000, 20n);
        expect(run.value()).toMatchObject({ kind: 'mined', hash: run.sent.hash });
        expect(lock.getStuckWallets()).toEqual([]);
        expect(await health()).toEqual([]);
    });
});
