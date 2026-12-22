// test/realpath/characterization/flashbotsStrategy.test.ts
// Phase 27 plan 27-24 Task 2 (STRUCT-06, AC-16): characterization pins for FlashbotsMevStrategy.sendTransaction
// (src/submission/mev/flashbots.ts 75-615) and its nested signAndSubmit (271-599), written before their break-up
// (27-28). Each test runs a real Flashbots send on the ETH world: the real escalatePrivateSell (src/submission/txManager.ts)
// through sendTxWithRetry, or a direct strategy call with no broadcast handle (the AUD-TX-049 shape), to the FakeNode's
// relay, inside the graph's real withNonceLock. Takeover cases use a real lender: a public transaction settling inside
// the wallet lock through the real settleUnderLock, which lends its nonce to an anti-rug waiter queued through the same
// real lock; the waiter's escalation reads the real grant (currentTakeover, takeoverInput). Each test asserts what
// today's code does at one or more branch points the rest of the real-path suite never reached (27-MONEY-PATH.md, the
// FlashbotsMevStrategy.sendTransaction and signAndSubmit tables). The ids each test pins are named on the test, as
// `<line>:<column>` ids of src/submission/mev/flashbots.ts at the 27-23 measurement; an id inside signAndSubmit counts
// for both functions.
//
// Branch lines pinned here (27-23 gap ids): 136:99, 139:61, 198:20, 219:16 (its implicit else), 241:12, 314:106,
// 316:55, 368:78, 369:94, 384:101, 394:16, 411:16 (its implicit else), 414:16, 424:16, 428:59, 428:76, 436:12, 441:16,
// 492:20, 565:12 (its implicit else), 568:20 (its implicit else); and, so the pin set stays one file, the arms the rest of
// the suite reached: 113:74, 118:73, 139:91, 168:20, 192:58, 206:16, 207:16, 219:16 (true), 222:126, 241:12 (false),
// 247:56, 247:69, 248:12, 279:48, 314:129, 316:116, 354:12, 377:16, 394:16 (false), 502:16 and 519:12. The pins of both
// AC16 lines (27-MONEY-PATH.md) are this file alone. Not reached by any test and not on the approved list (reasons in the
// 27-24 slice notes): 195:18, 450:12, 453:73, 547:64.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's and the
// relay's own answers (a held or failed relay call, an HTTP error status, a reorg, a block with a zero base fee).

import { describe, expect, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxManagerModule = typeof import('../../../src/submission/txManager.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type SellTxModule = typeof import('../../../src/exit/sellTx.ts');
type FlashbotsModule = typeof import('../../../src/submission/mev/flashbots.ts');
type Takeover = NonNullable<ReturnType<TxSettleModule['currentTakeover']>>;

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const LENDER_TO = labelAddress('char-fb.lender');
const TOKEN = labelAddress('char-fb.token');
const SELL = { to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n };

/** The graph's own module instances (loadGraph ran vi.resetModules first). */
async function graphModules(): Promise<{ tx: TxManagerModule; lock: NonceAuthorityModule; settle: TxSettleModule; sellTx: SellTxModule; fb: FlashbotsModule }> {
    return {
        tx: await import('../../../src/submission/txManager.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        settle: await import('../../../src/submission/txSettle.ts'),
        sellTx: await import('../../../src/exit/sellTx.ts'),
        fb: await import('../../../src/submission/mev/flashbots.ts'),
    };
}

interface Run {
    done(): boolean;
    /** The resolved value, or the rejection reason (unknown: a rejection can be any value). */
    value(): unknown;
}

function track(p: Promise<unknown>): Run {
    let done = false;
    let value: unknown;
    p.then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    return { done: () => done, value: () => value };
}

/** The real private sell escalation (escalatePrivateSell), inside the wallet's routine lock as the exit's sell holds it. */
async function privateSell(sc: Scenario, attempts: number, gasMultiplier?: number): Promise<Run> {
    const { tx, lock } = await graphModules();
    return track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, () => tx.escalatePrivateSell(async () => ({ ...SELL }), sc.ctx, attempts, gasMultiplier), {
            op: 'exit.sell',
        }),
    );
}

/** A direct strategy call with no broadcast handle (maxRetries 0: one attempt), inside the wallet's routine lock. */
async function directSend(sc: Scenario): Promise<Run> {
    const { fb, lock } = await graphModules();
    const strategy = new fb.FlashbotsMevStrategy(sc.ctx.chain.mevConfig, sc.ctx.chain);
    return track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, () => strategy.sendTransaction({ ...SELL }, sc.ctx.wallet, sc.ctx.httpProvider, 0), {
            op: 'exit.sell',
        }),
    );
}

/** A public transaction of the bot wallet settling inside its real wallet lock (the lender of a takeover). */
async function lender(
    sc: Scenario,
    fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint },
): Promise<{ run: Run; sent: TransactionResponse }> {
    const { settle, lock } = await graphModules();
    let sent!: TransactionResponse;
    const before = sc.node.submitted.length;
    const run = track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
            sent = await sc.ctx.wallet.sendTransaction({
                to: LENDER_TO,
                value: 1n,
                gasLimit: 60_000n,
                ...('gasPrice' in fee ? { type: 0 } : { type: 2 }),
                ...fee,
            });
            return settle.settleUnderLock(sent, sc.ctx.wallet, sc.ctx, 'buy', {});
        }),
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: "the lender's send", maxSteps: 2_000 });
    return { run, sent };
}

/**
 * An anti-rug sell queued now on the priority lane: once the lender lends it the nonce, it runs `before(t)` and then the
 * real private escalation with the takeover grant (the Flashbots taker).
 */
async function taker(
    sc: Scenario,
    attempts: number,
    opts: { before?: (t: Takeover) => Promise<void>; gasMultiplier?: number; seen?: (t: Takeover) => void } = {},
): Promise<Run> {
    const { lock, settle, tx, sellTx } = await graphModules();
    const r = track(
        lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            async () => {
                const t = settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address);
                if (t === null) throw new Error('no takeover grant');
                opts.seen?.(t);
                await opts.before?.(t);
                return tx.escalatePrivateSell(
                    async () => ({ ...SELL }),
                    sc.ctx,
                    attempts,
                    opts.gasMultiplier,
                    undefined,
                    undefined,
                    'antirug-sell',
                    sellTx.takeoverInput(t, TOKEN),
                );
            },
            { lane: 'priority', op: 'antirug.sell' },
        ),
    );
    await stepFor(0, 1);
    return r;
}

/** Step fake time, mining an empty block every 12 s while `mining()` holds, until `until()` holds (throws past `maxMs`). */
async function drive(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000, mining: () => boolean = () => true): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 12_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            if (mining()) sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

/** The wallet's bundle transactions the relay received, in order (one entry per signed attempt). */
function bundles(sc: Scenario): string[] {
    return sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.hash);
}

function relayCalls(sc: Scenario, method: string): number {
    return sc.node.relay.filter((r) => r.method === method).length;
}

function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

function errText(o: Record<string, unknown>): string {
    const e = o.err as { message?: unknown } | string | undefined;
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
    return typeof e === 'string' ? e : String(e?.message ?? '');
}

async function funded(): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

const EIP1559_LENDER = { maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI };

describe('FlashbotsMevStrategy.sendTransaction / signAndSubmit characterization (27-24, AC-16)', () => {
    it(
        'pins 139:61, 314:106, 316:55, 368:78, 369:94: on a legacy fee market an anti-rug takeover at a 1.5x gas multiplier bids one gas price over the lender and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            // The chain configured legacy, as fee-gas-eth-v2-legacy configures it (scenarios/riskAndFees.test.ts).
            sc.ctx.chain.gas = { ...sc.ctx.chain.gas, type: 'legacy' };
            sc.node.setFees({ legacy: true, gasPrice: 10n * GWEI });
            const lend = await lender(sc, { gasPrice: 10n * GWEI });
            const take = await taker(sc, 1, { gasMultiplier: 1.5 });
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the taker's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            const signedTx = must(
                sc.node.submitted.find((s) => s.hash === h),
                'sc.node.submitted.find((s) => s.hash === h)',
            ).tx;
            // Priced by one gas price and no type field: ethers signs a gas-price-only request as type 1 (EIP-2930, an
            // empty access list), with no EIP-1559 fee field.
            expect(signedTx.type).toBe(1);
            expect(signedTx.maxFeePerGas).toBeNull();
            // The 10 gwei gas price plus the 1.5x multiplier's competitive floor (15 - 10 = 5 gwei), above the 11.25 gwei
            // replacement bump over the lender's 10 gwei.
            expect(signedTx.gasPrice).toBe(15n * GWEI);
            expect(signedTx.nonce).toBe(lend.sent.nonce);
            const [signed] = ops('tx.takeover.signed');
            expect(signed).toMatchObject({
                route: 'flashbots',
                hash: h,
                maxFeePerGas: null,
                maxPriorityFeePerGas: null,
                gasPrice: must(signedTx.gasPrice, 'signedTx.gasPrice').toString(),
            });
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: h });
        },
    );

    it(
        'pins 136:99: on an EIP-1559 block with a zero base fee the node gives no priority fee; the sell signs its own floor tip and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.node.mine({ include: [], baseFeePerGas: 0n });
            const fee = await stepUntil(sc.ctx.httpProvider.getFeeData());
            expect(fee.maxPriorityFeePerGas).toBeNull();
            await stepFor(1_000);
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the sell's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            const signedTx = must(
                sc.node.submitted.find((s) => s.hash === h),
                'sc.node.submitted.find((s) => s.hash === h)',
            ).tx;
            expect(signedTx.type).toBe(2);
            // maxFeePerGas = 2 x the zero base fee + the tip.
            expect(signedTx.maxPriorityFeePerGas).toBe(GWEI);
            expect(signedTx.maxFeePerGas).toBe(GWEI);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 198:20, 241:12: a takeover bundle that missed its first target block lands in a later one; the race reads it as ours (tx.takeover.landed-late)',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc, EIP1559_LENDER);
            const take = await taker(sc, 1);
            await drive(sc, () => relayCalls(sc, 'flashbots_getBundleStatsV2') > 0, "the taker's attempt returning");
            const [h] = bundles(sc);
            expect(
                must(
                    sc.node.submitted.find((s) => s.hash === h),
                    'sc.node.submitted.find((s) => s.hash === h)',
                ).targetBlocks,
            ).toContain(sc.node.mine({ include: [must(h, 'h')] }));
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(ops('tx.takeover.landed-late').map((o) => o.hash)).toEqual([h]);
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: h });
        },
    );

    it(
        'pins 219:16 (implicit else): a reorg that takes out the transaction below the lent nonce makes the taker sign normally on the lower nonce, with no lost race and no takeover',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const n0 = sc.node.minedCount(sc.wallet.address);
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: n0,
                to: labelAddress('char-fb.earlier'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                maxFeePerGas: 40n * GWEI,
                maxPriorityFeePerGas: 3n * GWEI,
            });
            const earlier = sc.node.addForeignTransaction(raw);
            const b0 = sc.node.mine({ include: [earlier] });
            await stepFor(1_000);
            const lend = await lender(sc, EIP1559_LENDER);
            expect(lend.sent.nonce).toBe(n0 + 1);
            const take = await taker(sc, 1, {
                before: async () => {
                    expect(sc.node.reorg({ fromBlock: b0, drop: [earlier] }).dropped).toEqual([earlier]);
                    // Past ethers' request cache, so the taker reads the nonce the reorg left.
                    await new Promise((r) => setTimeout(r, 300));
                },
            });
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the taker's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            expect(
                must(
                    sc.node.submitted.find((s) => s.hash === h),
                    'sc.node.submitted.find((s) => s.hash === h)',
                ).tx.nonce,
            ).toBe(n0);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(
                sc,
                () => take.done(),
                'the taker ending',
                120_000,
                () => false,
            );
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => lend.run.done(), 'the lender ending');
            expect(ops('tx.takeover.lost-race')).toHaveLength(0);
            expect(ops('tx.takeover.signed')).toHaveLength(0);
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 384:101, 394:16: a relay simulation that reports a revert with an empty error names the revert data; the takeover hash is withdrawn from the lender and nothing is sent',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.node.setRelay('eth_callBundle', (params) => {
                const txs = (params as Array<{ txs?: string[] }>)[0]?.txs ?? [];
                return {
                    result: {
                        bundleGasPrice: '0',
                        bundleHash: '0x' + '11'.repeat(32),
                        coinbaseDiff: '0',
                        ethSentToCoinbase: '0',
                        gasFees: '0',
                        results: txs.map(() => ({ gasUsed: 21_000, error: '', revert: '0xdeadbeef' })),
                        stateBlockNumber: 0,
                        totalGasUsed: 21_000,
                    },
                };
            });
            const lend = await lender(sc, EIP1559_LENDER);
            let grant!: Takeover;
            const take = await taker(sc, 1, { seen: (t) => (grant = t) });
            await drive(
                sc,
                () => take.done(),
                'the taker ending',
                120_000,
                () => false,
            );
            const [signed] = ops('tx.takeover.signed');
            const [sim] = ops('flashbots.simulate.revert');
            expect(errText(must(sim, 'sim'))).toBe('Flashbots simulate: tx would revert (0xdeadbeef)');
            expect(ops('tx.takeover.withdrawn').map((o) => o.hash)).toEqual([must(signed, 'signed').hash]);
            expect(grant.payload.hashes).not.toContain(must(signed, 'signed').hash);
            expect(relayCalls(sc, 'eth_sendBundle')).toBe(0);
            expect(take.value()).toMatchObject({ landed: false, lastSignedHash: undefined });
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => lend.run.done(), 'the lender ending');
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 411:16 (implicit else), 424:16 (false): a direct send with no broadcast handle whose relay send times out is decided from chain truth and returns the landed hash',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const held = sc.node.hold('eth_sendBundle');
            const send = await directSend(sc);
            await drive(
                sc,
                () => ops('flashbots.send.relay-timeout').length > 0,
                'the relay send timing out',
                60_000,
                () => false,
            );
            held.release();
            await drive(
                sc,
                () => bundles(sc).length === 1,
                'the late relay answer',
                10_000,
                () => false,
            );
            const [h] = bundles(sc);
            expect(must(ops('flashbots.send.relay-timeout')[0], "ops('flashbots.send.relay-timeout')[0]").signedTxHash).toBe(h);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h);
        },
    );

    it(
        'pins 428:76: a sell whose relay send times out writes the signed hash, nonce and target to its handle with no lender hashes, and lands from chain truth',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const held = sc.node.hold('eth_sendBundle');
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => ops('flashbots.send.relay-timeout').length > 0,
                'the relay send timing out',
                60_000,
                () => false,
            );
            held.release();
            await drive(
                sc,
                () => bundles(sc).length === 1,
                'the late relay answer',
                10_000,
                () => false,
            );
            const [h] = bundles(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(relayCalls(sc, 'eth_sendBundle')).toBe(1);
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 428:59: a takeover whose relay send times out writes the lender hashes to its handle; its bundle lands later and settles the grant taken',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc, EIP1559_LENDER);
            const held = sc.node.hold('eth_sendBundle');
            const take = await taker(sc, 1);
            await drive(
                sc,
                () => ops('flashbots.send.relay-timeout').length > 0,
                'the relay send timing out',
                60_000,
                () => false,
            );
            held.release();
            await drive(
                sc,
                () => bundles(sc).length === 1,
                'the late relay answer',
                10_000,
                () => false,
            );
            const [h] = bundles(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: h });
        },
    );

    it('pins 414:16 (true): a relay send refused with an HTTP error status ends the attempt with that error', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_sendBundle', { http: { status: 503, body: 'relay unavailable' } });
        const sell = await privateSell(sc, 1);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('flashbots.send.relay-timeout')).toHaveLength(0);
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('Request failed with status 503')]);
        expect(relayCalls(sc, 'eth_sendBundle')).toBe(1);
        expect(bundles(sc)).toEqual([]);
    });

    it('pins 436:12, 441:16 (false): a relay send answered with an error ends the attempt with "Flashbots error"', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_sendBundle', { error: { code: -32000, message: 'bundle refused' } });
        const sell = await privateSell(sc, 1);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('Flashbots error: bundle refused')]);
        expect(ops('tx.takeover.withdrawn')).toHaveLength(0);
        expect(relayCalls(sc, 'eth_sendBundle')).toBe(1);
    });

    it('pins 441:16 (true): a takeover whose relay send is answered with an error withdraws its hash from the lender', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const lend = await lender(sc, EIP1559_LENDER);
        sc.node.failNext('eth_sendBundle', { error: { code: -32000, message: 'bundle refused' } });
        let grant!: Takeover;
        const take = await taker(sc, 1, { seen: (t) => (grant = t) });
        await drive(
            sc,
            () => take.done(),
            'the taker ending',
            120_000,
            () => false,
        );
        const [signed] = ops('tx.takeover.signed');
        expect(ops('tx.takeover.withdrawn').map((o) => o.hash)).toEqual([must(signed, 'signed').hash]);
        expect(grant.payload.hashes).not.toContain(must(signed, 'signed').hash);
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('Flashbots error: bundle refused')]);
        sc.node.mine({ include: [lend.sent.hash] });
        await drive(sc, () => lend.run.done(), 'the lender ending');
        expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
    });

    it(
        'pins 492:20 (false): a fan-out relay call that times out is skipped; the attempt goes on to the rest of the fan-out and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const held = sc.node.hold('eth_sendBundle', { after: () => relayCalls(sc, 'eth_sendBundle') >= 2 });
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => ops('flashbots.fanout.relay-timeout').length > 0,
                'the fan-out call timing out',
                60_000,
                () => false,
            );
            held.release();
            await drive(
                sc,
                () => relayCalls(sc, 'eth_sendBundle') === 4,
                'the rest of the fan-out',
                10_000,
                () => false,
            );
            const [h] = bundles(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('flashbots.fanout.relay-timeout')).toHaveLength(1);
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 492:20 (true): a fan-out relay call refused with an HTTP error status ends the attempt after its hash was written to the handle',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.node.failNext('eth_sendBundle', { http: { status: 502, body: 'bad gateway' }, after: () => relayCalls(sc, 'eth_sendBundle') >= 2 });
            const sell = await privateSell(sc, 1);
            await drive(sc, () => sell.done(), 'the sell ending');
            const [h] = bundles(sc);
            expect(ops('flashbots.fanout.relay-timeout')).toHaveLength(0);
            expect(relayCalls(sc, 'eth_sendBundle')).toBe(2);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h });
        },
    );

    it(
        'pins 568:20 (implicit else): a per-builder stats answer that is an error is not logged as telemetry, and the attempt goes on',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.node.failNext('flashbots_getBundleStatsV2', { error: { code: -32000, message: 'stats unavailable' } });
            const sell = await privateSell(sc, 1);
            await drive(sc, () => relayCalls(sc, 'flashbots_getBundleStatsV2') > 0, "the attempt's stats call");
            const [h] = bundles(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('flashbots.bundle.stats')).toHaveLength(0);
            expect(ops('flashbots.bundle.stats.error')).toHaveLength(0);
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 113:74, 118:73, 279:48, 139:91 (and 314:129, 316:116, 354:12): a legacy sell with no gas limit or value and no multiplier signs at the chain gas limit and the market gas price plus its tip, reporting its hash first',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.ctx.chain.gas = { ...sc.ctx.chain.gas, type: 'legacy' };
            sc.node.setFees({ legacy: true, gasPrice: 10n * GWEI });
            const { tx, lock } = await graphModules();
            const reported: Array<{ hash: string; nonce: number; lastTargetBlock?: number }> = [];
            const sell = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () =>
                        tx.escalatePrivateSell(
                            async () => ({ to: DEAD, data: '0x' }),
                            sc.ctx,
                            1,
                            undefined,
                            undefined,
                            undefined,
                            'sell',
                            undefined,
                            (s) => {
                                reported.push({ hash: s.hash, nonce: s.nonce, lastTargetBlock: s.lastTargetBlock });
                            },
                        ),
                    { op: 'exit.sell' },
                ),
            );
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the sell's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            const sub = must(
                sc.node.submitted.find((s) => s.hash === h),
                'sc.node.submitted.find((s) => s.hash === h)',
            );
            expect(sub.tx.gasLimit).toBe(sc.ctx.chain.gas.maxGasLimit);
            expect(sub.tx.value).toBe(0n);
            expect(sub.tx.maxFeePerGas).toBeNull();
            // The 10 gwei gas price plus the 1 gwei tip floor: no multiplier, so no competitive floor above the gas price.
            expect(sub.tx.gasPrice).toBe(11n * GWEI);
            expect(reported).toEqual([{ hash: h, nonce: sub.tx.nonce, lastTargetBlock: Math.max(...sub.targetBlocks) }]);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 219:16 (true), 222:126: the settling transaction mined before the taker read its nonce; the taker settles the grant lost-race and sells on the next nonce at its normal bid',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc, EIP1559_LENDER);
            const take = await taker(sc, 1, {
                before: async () => {
                    sc.node.mine({ include: [lend.sent.hash] });
                    await new Promise((r) => setTimeout(r, 300));
                },
            });
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the taker's bundle",
                120_000,
                () => false,
            );
            const [h] = bundles(sc);
            expect(
                must(
                    sc.node.submitted.find((s) => s.hash === h),
                    'sc.node.submitted.find((s) => s.hash === h)',
                ).tx.nonce,
            ).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: lend.sent.nonce, latest: lend.sent.nonce + 1, prior: [{ hash: lend.sent.hash }] }),
            ]);
            expect(ops('tx.takeover.signed')).toHaveLength(0);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 168:20, 206:16, 247:56, 248:12: the settling transaction mines while the takeover bundle can still land; the race reads it as a lost race and the taker re-signs on the next nonce',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc, EIP1559_LENDER);
            const take = await taker(sc, 1);
            await drive(sc, () => relayCalls(sc, 'flashbots_getBundleStatsV2') > 0, "the taker's attempt returning");
            const [h0] = bundles(sc);
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(
                sc,
                () => bundles(sc).length === 2,
                "the taker's attempt on the next nonce",
                120_000,
                () => false,
            );
            const h1 = must(bundles(sc)[1], 'bundles(sc)[1]');
            expect(
                must(
                    sc.node.submitted.find((s) => s.hash === h1),
                    'sc.node.submitted.find((s) => s.hash === h1)',
                ).tx.nonce,
            ).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([expect.objectContaining({ nonce: lend.sent.nonce, hash: h0, minedPriorHash: lend.sent.hash })]);
            sc.node.mine({ include: [h1] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h1 });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 192:58, 207:16, 241:12 (false), 247:69: a takeover bundle that can no longer land leaves the grant unsettled (tx.takeover.not-landed) and hands the lender hashes on',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc, EIP1559_LENDER);
            const take = await taker(sc, 1);
            await drive(sc, () => take.done(), 'the taker ending');
            const [h] = bundles(sc);
            expect(ops('tx.takeover.not-landed').map((o) => o.hash)).toEqual([h]);
            expect(take.value()).toMatchObject({ landed: false, lastSignedHash: h, lastNonce: lend.sent.nonce, lastLenderHashes: [lend.sent.hash] });
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => lend.run.done(), 'the lender ending');
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it('pins 377:16, 394:16 (false): a relay that refuses to simulate the bundle ends the attempt before any send', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_callBundle', { error: { code: -32000, message: 'simulation refused' } });
        const sell = await privateSell(sc, 1);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('flashbots.simulate.revert').map(errText)).toEqual(['Flashbots simulate rejected: simulation refused']);
        expect(ops('tx.takeover.withdrawn')).toHaveLength(0);
        expect(relayCalls(sc, 'eth_sendBundle')).toBe(0);
        expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: undefined });
    });

    it('pins 502:16: a fan-out relay call answered with an error ends the attempt naming its block', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_sendBundle', { error: { code: -32000, message: 'builder refused' }, after: () => relayCalls(sc, 'eth_sendBundle') >= 2 });
        const sell = await privateSell(sc, 1);
        await drive(sc, () => sell.done(), 'the sell ending');
        const [h] = bundles(sc);
        const target = Math.min(
            ...must(
                sc.node.submitted.find((s) => s.hash === h),
                'sc.node.submitted.find((s) => s.hash === h)',
            ).targetBlocks,
        );
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([
            expect.stringContaining(`Flashbots eth_sendBundle error (block ${String(target)}): builder refused`),
        ]);
        expect(relayCalls(sc, 'eth_sendBundle')).toBe(2);
        expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h });
    });

    it(
        'pins 519:12: the first target block not appearing within the confirm window is logged (flashbots.wait.head-bound) and the attempt is decided from chain state',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => sell.done(),
                'the sell ending',
                300_000,
                () => false,
            );
            const [h] = bundles(sc);
            expect(ops('flashbots.wait.head-bound').map((o) => o.signedTxHash)).toEqual([h]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h });
        },
    );

    it(
        'pins 565:12 (implicit else): a relay send answer with no bundle hash skips the stats call; the attempt is decided from chain truth',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.node.setRelay('eth_sendBundle', () => ({ result: {} }));
            const sell = await privateSell(sc, 1);
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(relayCalls(sc, 'eth_sendBundle')).toBe(4);
            expect(relayCalls(sc, 'flashbots_getBundleStatsV2')).toBe(0);
            expect(bundles(sc)).toEqual([]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: expect.stringMatching(/^0x[0-9a-f]{64}$/) as unknown });
        },
    );
});
