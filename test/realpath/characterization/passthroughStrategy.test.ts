// test/realpath/characterization/passthroughStrategy.test.ts
// Phase 27 plan 27-24 Task 2 (STRUCT-06, AC-16): characterization pins for PassthroughMevStrategy.sendTransaction
// (src/submission/mev/passthrough.ts 74-394) and its nested signAndSettle (160-377), written before their break-up
// (27-28). Each test runs a real public send on the Base world (the chain template's passthrough route): the real
// escalatePrivateSell or sendTxWithRetry (src/submission/txManager.ts) to the FakeNode's public pool, settled by the
// real settleUnderLock, inside the graph's real withNonceLock. Takeover cases use a real lender (a public transaction
// settling inside the wallet lock, or a passthrough routine sell) that lends its nonce to an anti-rug waiter queued
// through the same real lock; the waiter's escalation reads the real grant (currentTakeover, takeoverInput). The upgraded
// exit cases run the real settleExitSend (src/exit/sellTx.ts) of a routine exit holding the token's real sell lock,
// upgraded by the real requestAntiRugUpgrade, so the exit takes its own nonce over through sendDueTakeover. Each test
// asserts what today's code does at one or more branch points the rest of the real-path suite never reached
// (27-MONEY-PATH.md, the PassthroughMevStrategy.sendTransaction and signAndSettle tables). The ids each test pins are
// named on the test, as `<line>:<column>` ids of src/submission/mev/passthrough.ts at the 27-23 measurement; an id inside
// signAndSettle counts for both functions.
//
// Branch lines pinned here (27-23 gap ids): 125:99, 145:12, 147:16, 150:126, 154:20, 263:16, 266:20, 327:67, 332:12,
// 340:16, 348:60, 365:12 (its implicit else); and, so the pin set stays one file, the arms the rest of the suite reached:
// 89:108, 96:82, 105:74, 110:73, 115:83, 126:15, 127:36, 129:50, 129:64, 135:100, 138:77, 166:48, 196:19, 203:106,
// 203:129, 205:41, 205:77, 249:16 (false), 300:42, 307:41, 308:53, 308:93, 308:140, 311:42, 312:42, 327:53 and 350:16.
// The pins of both AC16 lines (27-MONEY-PATH.md) are this file alone. Not reached by any test and not on the approved
// list (reasons in the 27-24 slice notes): 345:12.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own answers
// (a refused broadcast, a held read, a reorg, a block with a zero base fee, a read that reverts once mined).

import { describe, expect, it } from 'vitest';
import { Interface, parseEther, type TransactionResponse } from 'ethers';
import { REVERT_EMPTY, encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxManagerModule = typeof import('../../../src/submission/txManager.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type SellTxModule = typeof import('../../../src/exit/sellTx.ts');
type ExitManagerModule = typeof import('../../../src/infra/concurrency/exitManager.ts');
type PassthroughModule = typeof import('../../../src/submission/mev/passthrough.ts');
type Takeover = NonNullable<ReturnType<TxSettleModule['currentTakeover']>>;

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const LENDER_TO = labelAddress('char-pt.lender');
const TOKEN = labelAddress('char-pt.token');
const TARGET = labelAddress('char-pt.target');
const ERC20 = new Interface(['function approve(address,uint256)']);
/** The sold transaction: an approve on TARGET, whose read the node answers (the passthrough simulates it with eth_call). */
const SELL = { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n };
/** The anti-rug taker's own transaction: another approve on TARGET (not the lender's, AUD-TX-047). */
const TAKER_SELL = { ...SELL, data: ERC20.encodeFunctionData('approve', [DEAD, 2n]) };
/** While true, TARGET's approve reverts (its eth_call and a mined transaction calling it). */
let targetReverts = false;
/** A lender bid on Base (5e6 wei base fee): 0.02 gwei cap, 0.002 gwei tip. */
const LENDER_FEE = { maxFeePerGas: 20_000_000n, maxPriorityFeePerGas: 2_000_000n };

/** The graph's own module instances (loadGraph ran vi.resetModules first). */
async function graphModules(): Promise<{
    tx: TxManagerModule;
    lock: NonceAuthorityModule;
    settle: TxSettleModule;
    sellTx: SellTxModule;
    exits: ExitManagerModule;
    pt: PassthroughModule;
}> {
    return {
        tx: await import('../../../src/submission/txManager.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        settle: await import('../../../src/submission/txSettle.ts'),
        sellTx: await import('../../../src/exit/sellTx.ts'),
        exits: await import('../../../src/infra/concurrency/exitManager.ts'),
        pt: await import('../../../src/submission/mev/passthrough.ts'),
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

/** The real private sell escalation (escalatePrivateSell, the passthrough route on Base), inside the wallet's routine lock. */
async function privateSell(sc: Scenario, attempts: number, req: typeof SELL = SELL): Promise<Run> {
    const { tx, lock } = await graphModules();
    return track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, () => tx.escalatePrivateSell(async () => ({ ...req }), sc.ctx, attempts), {
            op: 'exit.sell',
        }),
    );
}

/** A public transaction of the bot wallet settling inside its real wallet lock (the lender of a takeover). */
async function lender(
    sc: Scenario,
    fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint } = LENDER_FEE,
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
 * real private escalation with the takeover grant (the passthrough taker).
 */
async function taker(sc: Scenario, opts: { before?: (t: Takeover) => Promise<void>; req?: typeof SELL; seen?: (t: Takeover) => void } = {}): Promise<Run> {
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
                const req = opts.req ?? TAKER_SELL;
                return tx.escalatePrivateSell(
                    async () => ({ ...req }),
                    sc.ctx,
                    1,
                    undefined,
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

/**
 * A routine exit's public sell of TOKEN, settling through the real settleExitSend inside the wallet lock while the exit
 * holds the token's real sell lock with a run ticket; `upgrade()` has an anti-rug exit upgrade it (requestAntiRugUpgrade).
 */
async function upgradableExit(sc: Scenario): Promise<{ run: Run; sent: TransactionResponse; upgrade(): void }> {
    const { lock, sellTx, exits } = await graphModules();
    exits.tryAcquireSellLock(sc.ctx.chain.name, TOKEN, { ticket: lock.createNonceLockTicket(), holder: 'exit' });
    let sent!: TransactionResponse;
    const before = sc.node.submitted.length;
    const run = track(
        lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            async () => {
                sent = await sc.ctx.wallet.sendTransaction({ ...SELL, type: 2, ...LENDER_FEE });
                return sellTx.settleExitSend(sc.ctx, sent, { what: 'sell', tokenAddress: TOKEN, reason: 'stop-loss', rebuild: async () => ({ ...SELL }) });
            },
            { op: 'exit.sell' },
        ),
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: "the exit's send", maxSteps: 2_000 });
    return {
        run,
        sent,
        upgrade: () => {
            if (exits.requestAntiRugUpgrade(sc.ctx.chain.name, TOKEN, async () => true) === null) throw new Error('no exit to upgrade');
        },
    };
}

/** Step fake time, mining an empty block every 2 s while `mining()` holds, until `until()` holds (throws past `maxMs`). */
async function drive(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000, mining: () => boolean = () => true): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 2_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            if (mining()) sc.node.mine({ include: [] });
            next = Date.now() + 2_000;
        }
    }
}

/** The wallet's public sends the node accepted, in order. */
function sends(sc: Scenario): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w).map((s) => s.hash);
}

function txOf(sc: Scenario, hash: string): NonNullable<ReturnType<typeof sc.node.submitted.find>>['tx'] {
    return must(
        sc.node.submitted.find((s) => s.hash === hash),
        'sc.node.submitted.find((s) => s.hash === hash)',
    ).tx;
}

function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

/** A transaction of the wallet signed by another tool at `nonce`, entering the public pool. */
async function otherToolTx(sc: Scenario, nonce: number, label: string, fee: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }): Promise<string> {
    const raw = await sc.wallet.signTransaction({
        type: 2,
        chainId: 8453n,
        nonce,
        to: labelAddress(label),
        data: '0x',
        value: 1n,
        gasLimit: 21_000n,
        ...fee,
    });
    return sc.node.addForeignTransaction(raw);
}

async function funded(): Promise<Scenario> {
    const sc = await createScenario({ chain: 'base', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    targetReverts = false;
    sc.node.setRead(TARGET, 'approve(address,uint256)', () => (targetReverts ? REVERT_EMPTY : encodeResult(['bool'], [true])));
    return sc;
}

describe('PassthroughMevStrategy.sendTransaction / signAndSettle characterization (27-24, AC-16)', () => {
    it(
        'pins 125:99: on an EIP-1559 block with a zero base fee the node gives no priority fee; the sell signs its own floor tip and lands',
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
                () => sends(sc).length === 1,
                "the sell's send",
                60_000,
                () => false,
            );
            const [h] = sends(sc);
            const t = txOf(sc, must(h, 'h'));
            // maxFeePerGas = 2 x the zero base fee + the tip.
            expect(t.maxFeePerGas).toBe(t.maxPriorityFeePerGas);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it('pins 263:16, 266:20 (false): a broadcast the node refuses outright ends the attempt with the refusal', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_sendRawTransaction', { error: { code: -32000, message: 'insufficient funds for gas * price + value' } });
        const sell = await privateSell(sc, 1);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('passthrough.send.unconfirmed')).toHaveLength(0);
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('insufficient funds')]);
        expect(sends(sc)).toEqual([]);
    });

    it('pins 266:20 (true): a takeover broadcast the node refuses outright withdraws its hash from the lender', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const lend = await lender(sc);
        sc.node.failNext('eth_sendRawTransaction', { error: { code: -32000, message: 'insufficient funds for gas * price + value' } });
        let grant!: Takeover;
        const take = await taker(sc, { seen: (t) => (grant = t) });
        await drive(
            sc,
            () => take.done(),
            'the taker ending',
            60_000,
            () => false,
        );
        const [signed] = ops('tx.takeover.signed');
        expect(ops('tx.takeover.withdrawn').map((o) => o.hash)).toEqual([must(signed, 'signed').hash]);
        expect(grant.payload.hashes).not.toContain(must(signed, 'signed').hash);
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('insufficient funds')]);
        sc.node.mine({ include: [lend.sent.hash] });
        await drive(sc, () => lend.run.done(), 'the lender ending');
        expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
    });

    it(
        'pins 145:12, 147:16 (true), 150:126, 154:20 (false): the settling transaction mined before the taker read its nonce; the grant is settled lost-race and the taker sells on the next nonce',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc);
            const take = await taker(sc, {
                before: async () => {
                    sc.node.mine({ include: [lend.sent.hash] });
                    await new Promise((r) => setTimeout(r, 300));
                },
            });
            await drive(
                sc,
                () => sends(sc).length === 2,
                "the taker's send",
                60_000,
                () => false,
            );
            const h = must(sends(sc)[1], 'sends(sc)[1]');
            expect(txOf(sc, h).nonce).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: lend.sent.nonce, latest: lend.sent.nonce + 1, prior: [{ hash: lend.sent.hash }] }),
            ]);
            expect(ops('tx.takeover.signed')).toHaveLength(0);
            sc.node.mine({ include: [h] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 147:16 (false): a reorg that takes out the transaction below the lent nonce makes the taker sign normally on the lower nonce, with no lost race and no takeover',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const n0 = sc.node.minedCount(sc.wallet.address);
            // Priced low (a 0.006 gwei cap, no tip), so the taker's own bid at that nonce is a valid replacement of it once a reorg puts it back in the pool.
            const earlier = await otherToolTx(sc, n0, 'char-pt.earlier', { maxFeePerGas: 6_000_000n, maxPriorityFeePerGas: 0n });
            const b0 = sc.node.mine({ include: [earlier] });
            await stepFor(1_000);
            const lend = await lender(sc);
            expect(lend.sent.nonce).toBe(n0 + 1);
            const take = await taker(sc, {
                before: async () => {
                    expect(sc.node.reorg({ fromBlock: b0, drop: [earlier] }).dropped).toEqual([earlier]);
                    await new Promise((r) => setTimeout(r, 300));
                },
            });
            await drive(
                sc,
                () => sends(sc).length === 2,
                "the taker's send",
                60_000,
                () => false,
            );
            const h = must(sends(sc)[1], 'sends(sc)[1]');
            expect(txOf(sc, h).nonce).toBe(n0);
            sc.node.mine({ include: [h] });
            await drive(
                sc,
                () => take.done(),
                'the taker ending',
                60_000,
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
        'pins 154:20 (true): an upgraded exit whose own settling sell mined before its takeover read the nonce stops with a lost race and goes on from that sell',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const exit = await upgradableExit(sc);
            const nonceRead = sc.node.hold('eth_getTransactionCount', { after: () => ops('tx.takeover.upgraded-exit').length > 0 });
            exit.upgrade();
            await drive(
                sc,
                () => nonceRead.parkedNow > 0,
                "the takeover's nonce read",
                60_000,
                () => false,
            );
            sc.node.mine({ include: [exit.sent.hash] });
            await stepFor(300, 50);
            nonceRead.release();
            await drive(sc, () => exit.run.done(), 'the exit send ending');
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: exit.sent.nonce, latest: exit.sent.nonce + 1 }),
                expect.objectContaining({ token: TOKEN, nonce: exit.sent.nonce, what: 'sell', minedPriorHash: exit.sent.hash }),
            ]);
            expect(ops('tx.takeover.signed')).toHaveLength(0);
            expect(sends(sc)).toEqual([exit.sent.hash]);
            expect(exit.run.value()).toBe(exit.sent.hash);
        },
    );

    it(
        'pins 340:16 (true): an upgraded exit whose own settling sell mines while its takeover broadcast is unanswered stops with the lost race and goes on from that sell',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const exit = await upgradableExit(sc);
            // The takeover's broadcast is held at the node past RPC_TIMEOUT_MS while the exit's own sell mines: the
            // takeover settles its signed transaction as one that may have been accepted (passthrough.send.unconfirmed).
            const broadcast = sc.node.hold('eth_sendRawTransaction', { after: () => ops('tx.takeover.signed').length > 0 });
            exit.upgrade();
            await drive(
                sc,
                () => broadcast.parkedNow > 0,
                "the exit's takeover broadcast",
                60_000,
                () => false,
            );
            const [signed] = ops('tx.takeover.signed');
            sc.node.mine({ include: [exit.sent.hash] });
            await drive(sc, () => ops('passthrough.send.unconfirmed').length > 0, 'the broadcast timing out', 60_000);
            broadcast.release();
            await drive(sc, () => exit.run.done(), 'the exit send ending');
            expect(ops('passthrough.send.unconfirmed').map((o) => o.signedTxHash)).toEqual([must(signed, 'signed').hash]);
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: exit.sent.nonce, hash: must(signed, 'signed').hash, minedPriorHash: exit.sent.hash }),
                expect.objectContaining({ token: TOKEN, nonce: exit.sent.nonce, what: 'sell', minedPriorHash: exit.sent.hash }),
            ]);
            expect(sends(sc)).toEqual([exit.sent.hash]);
            expect(exit.run.value()).toBe(exit.sent.hash);
        },
    );

    it(
        'pins 332:12, 340:16 (false): the settling transaction mines while the takeover broadcast is unanswered; the grant is settled lost-race and the taker re-signs on the next nonce',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc);
            const broadcast = sc.node.hold('eth_sendRawTransaction', { after: () => ops('tx.takeover.signed').length > 0 });
            const take = await taker(sc);
            await drive(
                sc,
                () => broadcast.parkedNow > 0,
                "the taker's broadcast",
                60_000,
                () => false,
            );
            const [signed] = ops('tx.takeover.signed');
            expect(must(signed, 'signed').nonce).toBe(lend.sent.nonce);
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => ops('passthrough.send.unconfirmed').length > 0, 'the broadcast timing out', 60_000);
            broadcast.release();
            await drive(sc, () => sends(sc).length === 2, "the taker's send on the next nonce", 60_000);
            const h1 = must(sends(sc)[1], 'sends(sc)[1]');
            expect(txOf(sc, h1).nonce).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: lend.sent.nonce, hash: must(signed, 'signed').hash, minedPriorHash: lend.sent.hash }),
            ]);
            sc.node.mine({ include: [h1] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h1 });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 348:60, 327:67: a takeover that mines REVERTED settles the grant taken; the routine passthrough sell it took over throws NONCE_LOCK_PREEMPTED requested by the sell',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { tx, lock } = await graphModules();
            // The lender: a routine passthrough sell through the real dispatcher (sendTxWithRetry, leg sell).
            const routine = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () => tx.sendTxWithRetry(async () => ({ ...SELL }), sc.ctx, 0, undefined, undefined, undefined, { leg: 'sell' }),
                    { op: 'exit.sell' },
                ),
            );
            await drive(
                sc,
                () => sends(sc).length === 1,
                "the routine sell's send",
                60_000,
                () => false,
            );
            const [routineHash] = sends(sc);
            const take = await taker(sc);
            await drive(
                sc,
                () => sends(sc).length === 2,
                "the taker's send",
                60_000,
                () => false,
            );
            const takeoverHash = must(sends(sc)[1], 'sends(sc)[1]');
            targetReverts = true;
            sc.node.mine({ include: [takeoverHash] });
            await drive(sc, () => take.done() && routine.done(), 'the taker and the routine sell ending');
            expect(sc.node.succeeded(takeoverHash)).toBe(false);
            expect(ops('passthrough.wait.reverted').map((o) => o.txHash)).toEqual([takeoverHash]);
            expect(take.value()).toMatchObject({ landed: false, lastSignedHash: takeoverHash });
            const err = routine.value() as Error & { code?: string; details?: Record<string, unknown> };
            expect(err.code).toBe('NONCE_LOCK_PREEMPTED');
            expect(err.message).toContain(
                `The sell at nonce ${String(txOf(sc, must(routineHash, 'routineHash')).nonce)} was taken over by antirug.sell (${takeoverHash})`,
            );
            expect(JSON.stringify(err)).toContain('"requestedBy":"sell"');
        },
    );

    it(
        'pins 365:12 (implicit else): a sell whose nonce another transaction consumed is logged passthrough.nonce-consumed and reconciled, never resubmitted',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => sends(sc).length === 1,
                "the sell's send",
                60_000,
                () => false,
            );
            const [h] = sends(sc);
            const other = await otherToolTx(sc, txOf(sc, must(h, 'h')).nonce, 'char-pt.other-tool', { maxFeePerGas: GWEI, maxPriorityFeePerGas: GWEI / 2n });
            sc.node.mine({ include: [other] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('passthrough.nonce-consumed').map((o) => ({ txHash: o.txHash, consumedBy: o.consumedBy }))).toEqual([{ txHash: h, consumedBy: other }]);
            expect(sends(sc)).toEqual([h]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h });
        },
    );

    it(
        'pins 89:108, 96:82, 105:74, 110:73, 115:83, 126:15, 127:36, 129:50, 135:100, 138:77, 166:48, 196:19, 203:129, 205:77, 300:42, 311:42, 312:42: a direct legacy send with no handle, gas limit or value at a 3x multiplier signs one gas price at the chain gas limit and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.ctx.chain.gas = { ...sc.ctx.chain.gas, type: 'legacy' };
            sc.node.setFees({ legacy: true, gasPrice: 10_000_000n });
            const { pt, lock } = await graphModules();
            const strategy = new pt.PassthroughMevStrategy(sc.ctx.chain);
            const send = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () => strategy.sendTransaction({ to: TARGET, data: SELL.data }, sc.ctx.wallet, sc.ctx.httpProvider, 0, 3),
                    { op: 'exit.sell' },
                ),
            );
            await drive(
                sc,
                () => sends(sc).length === 1,
                'the send',
                60_000,
                () => false,
            );
            const [h] = sends(sc);
            const t = txOf(sc, must(h, 'h'));
            expect(t.maxFeePerGas).toBeNull();
            // The 0.01 gwei gas price plus the 3x multiplier's competitive floor (0.03 - 0.01 = 0.02 gwei), above
            // BASE_PRIORITY_FEE_FLOOR_GWEI (0.01 in test/.env.test).
            expect(t.gasPrice).toBe(30_000_000n);
            expect(t.gasLimit).toBe(sc.ctx.chain.gas.maxGasLimit);
            expect(t.value).toBe(0n);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h);
        },
    );

    it(
        'pins 129:64, 203:106, 205:41: on a legacy fee market a takeover with no multiplier bids one gas price over the lender and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            sc.ctx.chain.gas = { ...sc.ctx.chain.gas, type: 'legacy' };
            sc.node.setFees({ legacy: true, gasPrice: 10_000_000n });
            const lend = await lender(sc, { gasPrice: 10_000_000n });
            const take = await taker(sc);
            await drive(
                sc,
                () => sends(sc).length === 2,
                "the taker's send",
                60_000,
                () => false,
            );
            const h = must(sends(sc)[1], 'sends(sc)[1]');
            const t = txOf(sc, h);
            expect(t.nonce).toBe(lend.sent.nonce);
            expect(t.maxFeePerGas).toBeNull();
            expect(must(t.gasPrice, 't.gasPrice') >= 11_250_000n).toBe(true);
            expect(ops('tx.takeover.signed')).toEqual([expect.objectContaining({ hash: h, bid: { gasPrice: t.gasPrice } })]);
            sc.node.mine({ include: [h] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: h });
        },
    );

    it(
        'pins 249:16 (false), 307:41, 308:53, 308:140, 350:16: a buy with a write-ahead hook still pending at PUBLIC_TX_WAIT_MS is replaced (the hook gets the replacement first) and lands under the replacement',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { tx, lock } = await graphModules();
            const signed: Array<{ hash: string; nonce: number; takeover?: unknown }> = [];
            const buy = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () => tx.escalatePrivateBuy(async () => ({ ...SELL }), sc.ctx, 1, undefined, { onSigned: (s) => void signed.push(s), token: TOKEN }),
                    { op: 'buy.deliberate.private' },
                ),
            );
            await drive(sc, () => sends(sc).length === 2, 'the replacement', 120_000);
            const [h0, h1] = sends(sc);
            expect(txOf(sc, must(h1, 'h1')).nonce).toBe(txOf(sc, must(h0, 'h0')).nonce);
            expect(signed).toEqual([
                { hash: h0, nonce: txOf(sc, must(h0, 'h0')).nonce },
                { hash: h1, nonce: txOf(sc, must(h0, 'h0')).nonce },
            ]);
            sc.node.mine({ include: [must(h1, 'h1')] });
            await drive(sc, () => buy.done(), 'the buy ending');
            expect(ops('passthrough.wait.repriced-landed')).toEqual([expect.objectContaining({ txHash: h0, replacementHash: h1 })]);
            expect(buy.value()).toEqual({ landed: true, txHash: h1 });
        },
    );

    it(
        'pins 308:93, 327:53: a buy with a write-ahead hook taken over by an anti-rug sell records the takeover hash through its hook and throws NONCE_LOCK_PREEMPTED requested by the buy',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { tx, lock } = await graphModules();
            const signed: Array<{ hash: string; nonce: number; takeover?: unknown }> = [];
            const buy = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () => tx.escalatePrivateBuy(async () => ({ ...SELL }), sc.ctx, 1, undefined, { onSigned: (s) => void signed.push(s), token: TOKEN }),
                    { op: 'buy.deliberate.private' },
                ),
            );
            await drive(
                sc,
                () => sends(sc).length === 1,
                "the buy's send",
                60_000,
                () => false,
            );
            const [h0] = sends(sc);
            const take = await taker(sc);
            await drive(
                sc,
                () => sends(sc).length === 2,
                "the taker's send",
                60_000,
                () => false,
            );
            const takeoverHash = must(sends(sc)[1], 'sends(sc)[1]');
            expect(signed).toEqual([
                { hash: h0, nonce: txOf(sc, must(h0, 'h0')).nonce },
                { hash: takeoverHash, nonce: txOf(sc, must(h0, 'h0')).nonce, takeover: { by: 'antirug.sell' } },
            ]);
            sc.node.mine({ include: [takeoverHash] });
            await drive(sc, () => take.done() && buy.done(), 'the taker and the buy ending');
            expect(take.value()).toEqual({ landed: true, txHash: takeoverHash });
            const err = buy.value() as Error & { code?: string };
            expect(err.code).toBe('NONCE_LOCK_PREEMPTED');
            expect(err.message).toContain(`The buy at nonce ${String(txOf(sc, must(h0, 'h0')).nonce)} was taken over by antirug.sell (${takeoverHash})`);
            expect(JSON.stringify(err)).toContain('"requestedBy":"buy.snipe"');
        },
    );
});
