// test/realpath/characterization/bloxrouteStrategy.test.ts
// Phase 27 plan 27-24 Task 2 (STRUCT-06, AC-16): characterization pins for BloxrouteMevStrategy.sendTransaction
// (src/submission/mev/bloxroute.ts 94-402) and BloxrouteMevStrategy.settleOpenNonce (423-567), written before their
// break-up (27-28). Each test runs a real bloXroute send on the BSC world: the real escalatePrivateSell
// (src/submission/txManager.ts) through sendTxWithRetry, or a direct strategy call with no broadcast handle (the
// AUD-TX-049 shape), to the harness's bloXroute endpoint (bsc_private_tx, recorded by the FakeNode as a relay
// acceptance), inside the graph's real withNonceLock. A send that ends with its last relayed transaction open cancels
// the nonce through the real settleOpenNonce and settleUnderLock (a public 0-value transfer to the wallet). Takeover
// cases use a real lender (a public transaction settling inside the wallet lock) that lends its nonce to an anti-rug
// waiter queued through the same real lock; the waiter's escalation reads the real grant (currentTakeover,
// takeoverInput). Each test asserts what today's code does at one or more branch points the rest of the real-path suite
// never reached (27-MONEY-PATH.md, the BloxrouteMevStrategy.sendTransaction and settleOpenNonce tables). The ids each
// test pins are named on the test, as `<line>:<column>` ids of src/submission/mev/bloxroute.ts at the 27-23 measurement.
//
// Branch lines pinned here (27-23 gap ids): 112:108, 150:100, 153:77, 185:52, 197:16 (its implicit else), 215:12,
// 327:16 (its implicit else), 351:16, 366:16, 366:20, 366:49, 368:20 (its true arm), 368:24, 368:46,
// 370:20, 399:12, 444:38, 477:12, 483:12, 488:85, 494:12, 511:16, 518:12, 520:16, 527:12, 528:16 (its true arm); and,
// so the pin set stays one file, the arms the rest of the suite reached: 127:74, 134:73, 145:52, 184:20, 189:16, 197:16
// (true), 200:126, 210:12, 215:12 (false), 264:48, 277:12, 434:8, 483:12 (false), 542:12, 551:53, 551:67, 555:12, 559:54
// and 559:70. The pins of both AC16 lines (27-MONEY-PATH.md) are this file alone. Not reached by any test and not on the
// approved list (reasons in the 27-24 slice notes): 174:12 (its implicit else), 368:20 (its implicit else), 528:16 (its
// false arm), 562:12.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the relay's and the
// node's own answers (a relay error answer, an HTTP error status after the relay accepted, a reorg, a read that reverts
// once mined).

import { describe, expect, it } from 'vitest';
import { Interface, parseEther, type TransactionResponse } from 'ethers';
import { REVERT_EMPTY, encodeResult, harnessState, labelAddress, type HttpReply, type HttpRequestInfo } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxManagerModule = typeof import('../../../src/submission/txManager.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type SellTxModule = typeof import('../../../src/exit/sellTx.ts');
type BloxrouteModule = typeof import('../../../src/submission/mev/bloxroute.ts');
type Takeover = NonNullable<ReturnType<TxSettleModule['currentTakeover']>>;

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const LENDER_TO = labelAddress('char-bx.lender');
const TOKEN = labelAddress('char-bx.token');
const TARGET = labelAddress('char-bx.target');
const ERC20 = new Interface(['function approve(address,uint256)']);
/** The sold transaction: an approve on TARGET, whose read the node answers (the strategy simulates it with eth_call). */
const SELL = { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n };
/** The anti-rug taker's own transaction: another approve on TARGET (not the lender's, AUD-TX-047). */
const TAKER_SELL = { ...SELL, data: ERC20.encodeFunctionData('approve', [DEAD, 2n]) };
/** While true, TARGET's approve reverts (its eth_call and a mined transaction calling it). */
let targetReverts = false;

/** The graph's own module instances (loadGraph ran vi.resetModules first). */
async function graphModules(): Promise<{ tx: TxManagerModule; lock: NonceAuthorityModule; settle: TxSettleModule; sellTx: SellTxModule; bx: BloxrouteModule }> {
    return {
        tx: await import('../../../src/submission/txManager.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        settle: await import('../../../src/submission/txSettle.ts'),
        sellTx: await import('../../../src/exit/sellTx.ts'),
        bx: await import('../../../src/submission/mev/bloxroute.ts'),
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

/** The real private sell escalation (escalatePrivateSell, the bloXroute route on BSC), inside the wallet's routine lock. */
async function privateSell(sc: Scenario, attempts: number): Promise<Run> {
    const { tx, lock } = await graphModules();
    return track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, () => tx.escalatePrivateSell(async () => ({ ...SELL }), sc.ctx, attempts), {
            op: 'exit.sell',
        }),
    );
}

/** A direct strategy call with no broadcast handle (maxRetries 0: one attempt), inside the wallet's routine lock. */
async function directSend(sc: Scenario, req: { to: string; data: string; value?: bigint; gasLimit?: bigint } = SELL, gasMultiplier?: number): Promise<Run> {
    const { bx, lock } = await graphModules();
    const strategy = new bx.BloxrouteMevStrategy(sc.ctx.chain.mevConfig, sc.ctx.chain);
    return track(
        lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            () => strategy.sendTransaction({ ...req }, sc.ctx.wallet, sc.ctx.httpProvider, 0, gasMultiplier),
            {
                op: 'exit.sell',
            },
        ),
    );
}

/** A public transaction of the bot wallet settling inside its real wallet lock (the lender of a takeover). */
async function lender(sc: Scenario): Promise<{ run: Run; sent: TransactionResponse }> {
    const { settle, lock } = await graphModules();
    let sent!: TransactionResponse;
    const before = sc.node.submitted.length;
    const run = track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
            sent = await sc.ctx.wallet.sendTransaction({ to: LENDER_TO, value: 1n, gasLimit: 60_000n, type: 0, gasPrice: 3n * GWEI });
            return settle.settleUnderLock(sent, sc.ctx.wallet, sc.ctx, 'buy', {});
        }),
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: "the lender's send", maxSteps: 2_000 });
    return { run, sent };
}

/**
 * An anti-rug sell queued now on the priority lane: once the lender lends it the nonce, it runs `before(t)` and then the
 * real private escalation with the takeover grant (the bloXroute taker).
 */
async function taker(
    sc: Scenario,
    opts: { before?: (t: Takeover) => Promise<void>; seen?: (t: Takeover) => void; onSigned?: (s: { hash: string; nonce: number }) => void } = {},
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
                    async () => ({ ...TAKER_SELL }),
                    sc.ctx,
                    1,
                    undefined,
                    undefined,
                    undefined,
                    'antirug-sell',
                    sellTx.takeoverInput(t, TOKEN),
                    opts.onSigned,
                );
            },
            { lane: 'priority', op: 'antirug.sell' },
        ),
    );
    await stepFor(0, 1);
    return r;
}

/**
 * Wrap the scenario's bloXroute route (world.ts): `answer` sees each bsc_private_tx request with the scenario's own
 * answer (`accept()`, which records the relay acceptance at the node) and returns the reply sent instead.
 */
function relayAnswers(sc: Scenario, answer: (req: HttpRequestInfo, accept: () => Promise<HttpReply>) => Promise<HttpReply>): void {
    const endpoint = sc.ctx.chain.mevConfig.endpoint;
    const route = harnessState().httpRoutes.find((r) => r.prefix === endpoint);
    if (!route) throw new Error('relayAnswers: the scenario has no bloXroute route');
    const original = route.handler;
    route.handler = async (req: HttpRequestInfo): Promise<HttpReply> => {
        const method = (req.data as { method?: string } | undefined)?.method;
        if (method !== 'bsc_private_tx') return original(req);
        return answer(req, async () => original(req));
    };
}

/** Step fake time, mining an empty block every 3 s while `mining()` holds, until `until()` holds (throws past `maxMs`). */
async function drive(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000, mining: () => boolean = () => true): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 3_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            if (mining()) sc.node.mine({ include: [] });
            next = Date.now() + 3_000;
        }
    }
}

/** The wallet's transactions the relay accepted, in order (one entry per relayed attempt). */
function relayed(sc: Scenario): string[] {
    return sc.node.submitted.filter((s) => s.route === 'bloxroute').map((s) => s.hash);
}

/** The cancel transfers (public 0-value transfers of the wallet to itself), in order. */
function cancels(sc: Scenario): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w && (s.tx.to ?? '').toLowerCase() === w)
        .map((s) => s.hash);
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

async function funded(): Promise<Scenario> {
    const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    targetReverts = false;
    sc.node.setRead(TARGET, 'approve(address,uint256)', () => (targetReverts ? REVERT_EMPTY : encodeResult(['bool'], [true])));
    return sc;
}

describe('BloxrouteMevStrategy.sendTransaction / settleOpenNonce characterization (27-24, AC-16)', () => {
    it(
        'pins 112:108, 150:100, 153:77, 327:16 (implicit else), 444:38, 483:12: a direct send with no handle whose relayed transaction stays open cancels its nonce (priced as a buy) and ends with the helper error when the cancel mines',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const send = await directSend(sc);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            const [c] = cancels(sc);
            expect(txOf(sc, must(c, 'c')).nonce).toBe(txOf(sc, must(h, 'h')).nonce);
            expect(ops('bloxroute.cancel.start')).toEqual([
                expect.objectContaining({ nonce: txOf(sc, must(h, 'h')).nonce, leg: 'buy', relayed: [{ hash: h }] }),
            ]);
            sc.node.mine({ include: [must(c, 'c')] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(ops('bloxroute.cancel.mined')).toEqual([expect.objectContaining({ hash: c, cancelled: [{ hash: h }] })]);
            expect(send.value()).toBeInstanceOf(Error);
        },
    );

    it(
        'pins 477:12, 488:85, 494:12 (false), 511:16, 399:12: a direct send whose relayed transaction mines before its cancel reports that transaction landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const send = await directSend(sc);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(ops('bloxroute.cancel.relayed-landed')).toEqual([expect.objectContaining({ hash: h, nonce: txOf(sc, must(h, 'h')).nonce })]);
            expect(send.value()).toBe(h);
        },
    );

    it(
        "pins 494:12 (true): a sell whose relayed transaction mines before its cancel reports it landed and starts the inclusion re-check on the send's finality handle",
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.cancel.relayed-landed').map((o) => o.hash)).toEqual([h]);
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 518:12, 520:16 (true): an earlier relayed attempt at the cancelled nonce mines first; the settle reads it as the lost race and the sell reports it landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 240_000);
            const [h0, h1] = relayed(sc);
            expect(txOf(sc, must(h1, 'h1')).nonce).toBe(txOf(sc, must(h0, 'h0')).nonce);
            sc.node.mine({ include: [must(h0, 'h0')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.cancel.relayed-landed').map((o) => o.hash)).toEqual([h0]);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
        },
    );

    it(
        'pins 520:16 (false): an earlier relayed attempt at the cancelled nonce mines REVERTED; the sell keeps its hash on the handle and logs the revert',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 240_000);
            const [h0] = relayed(sc);
            targetReverts = true;
            sc.node.mine({ include: [must(h0, 'h0')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sc.node.succeeded(must(h0, 'h0'))).toBe(false);
            expect(ops('bloxroute.cancel.relayed-reverted').map((o) => o.hash)).toEqual([h0]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h0, lastNonce: txOf(sc, must(h0, 'h0')).nonce });
        },
    );

    it(
        'pins 527:12, 528:16 (true): the last relayed transaction mines REVERTED before its cancel; the sell keeps its hash on the handle and logs the revert',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            targetReverts = true;
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sc.node.succeeded(must(h, 'h'))).toBe(false);
            expect(ops('bloxroute.cancel.relayed-reverted').map((o) => o.hash)).toEqual([h]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h, lastNonce: txOf(sc, must(h, 'h')).nonce });
        },
    );

    it(
        'pins 351:16, 366:16 (true), 366:20, 366:49, 368:20 (true), 368:24, 368:46, 370:20 (false): a relay error answer ends the attempt; nothing is left open, so no cancel is signed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            relayAnswers(sc, async (req) => ({
                data: { jsonrpc: '2.0', id: (req.data as { id?: unknown }).id ?? null, error: { code: -32000, message: 'tx refused' } },
            }));
            const sell = await privateSell(sc, 1);
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('bloXroute error: tx refused')]);
            expect(ops('bloxroute.relay.accepted')).toHaveLength(0);
            expect(ops('bloxroute.cancel.start')).toHaveLength(0);
            expect(relayed(sc)).toEqual([]);
            expect(cancels(sc)).toEqual([]);
        },
    );

    it('pins 370:20 (true): a takeover whose relay call is answered with an error withdraws its hash from the lender', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const lend = await lender(sc);
        relayAnswers(sc, async (req) => ({
            data: { jsonrpc: '2.0', id: (req.data as { id?: unknown }).id ?? null, error: { code: -32000, message: 'tx refused' } },
        }));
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
        expect(ops('exit.private.not-landed').map((o) => o.err)).toEqual([expect.stringContaining('bloXroute error: tx refused')]);
        sc.node.mine({ include: [lend.sent.hash] });
        await drive(sc, () => lend.run.done(), 'the lender ending');
        expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
    });

    it(
        'pins 366:49 (false): a relay call that fails in transport after the relay accepted is reconciled from chain truth, and the transaction it relayed lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            relayAnswers(sc, async (_req, accept) => {
                await accept();
                return { status: 502, data: { message: 'bad gateway' } };
            });
            const sell = await privateSell(sc, 1);
            await drive(
                sc,
                () => relayed(sc).length === 1,
                'the relay acceptance',
                60_000,
                () => false,
            );
            const [h] = relayed(sc);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.relay.timeout')).toEqual([expect.objectContaining({ signedTxHash: h })]);
            expect(String((must(ops('bloxroute.relay.timeout')[0], "ops('bloxroute.relay.timeout')[0]").err as { message?: string }).message)).toContain(
                'Request failed with status code 502',
            );
            expect(sell.value()).toEqual({ landed: true, txHash: h });
        },
    );

    it(
        'pins 185:52, 215:12: the settling transaction mines while the takeover decides from chain truth; the grant is settled lost-race and the taker re-signs on the next nonce',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc);
            const take = await taker(sc);
            await drive(
                sc,
                () => relayed(sc).length === 1,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const [h0] = relayed(sc);
            expect(txOf(sc, must(h0, 'h0')).nonce).toBe(lend.sent.nonce);
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => relayed(sc).length === 2, "the taker's attempt on the next nonce", 60_000);
            const h1 = must(relayed(sc)[1], 'relayed(sc)[1]');
            expect(txOf(sc, h1).nonce).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([expect.objectContaining({ nonce: lend.sent.nonce, hash: h0, minedPriorHash: lend.sent.hash })]);
            sc.node.mine({ include: [h1] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h1 });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 197:16 (implicit else): a reorg that takes out the transaction below the lent nonce makes the taker sign normally on the lower nonce, with no lost race and no takeover',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const n0 = sc.node.minedCount(sc.wallet.address);
            const raw = await sc.wallet.signTransaction({
                type: 0,
                chainId: 56n,
                nonce: n0,
                to: labelAddress('char-bx.earlier'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                gasPrice: GWEI,
            });
            const earlier = sc.node.addForeignTransaction(raw);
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
                () => relayed(sc).length === 1,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const [h] = relayed(sc);
            expect(txOf(sc, must(h, 'h')).nonce).toBe(n0);
            sc.node.mine({ include: [must(h, 'h')] });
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
        'pins 127:74, 134:73, 145:52, 264:48: a direct send with no gas limit or value at a 3x multiplier relays one gas price at the chain gas limit and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const send = await directSend(sc, { to: TARGET, data: SELL.data }, 3);
            await drive(
                sc,
                () => relayed(sc).length === 1,
                'the relayed transaction',
                60_000,
                () => false,
            );
            const [h] = relayed(sc);
            const t = txOf(sc, must(h, 'h'));
            // The node's 1 gwei gas price plus the 3x multiplier's competitive floor (3 - 1 = 2 gwei), above
            // BSC_PRIORITY_FEE_FLOOR_GWEI (0.1 in test/.env.test).
            expect(t.gasPrice).toBe(3n * GWEI);
            expect(t.gasLimit).toBe(sc.ctx.chain.gas.maxGasLimit);
            expect(t.value).toBe(0n);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h);
        },
    );

    it(
        'pins 184:20, 210:12, 277:12: a takeover relayed with a write-ahead hook lands within the confirm window; the grant is settled taken',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc);
            const signed: Array<{ hash: string; nonce: number }> = [];
            const take = await taker(sc, { onSigned: (s) => void signed.push({ hash: s.hash, nonce: s.nonce }) });
            await drive(
                sc,
                () => relayed(sc).length === 1,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const [h] = relayed(sc);
            expect(signed).toEqual([{ hash: h, nonce: lend.sent.nonce }]);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(ops('tx.takeover.not-landed')).toHaveLength(0);
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: h });
        },
    );

    it(
        'pins 189:16, 215:12 (false), 434:8: a takeover not in a block within the confirm window leaves the grant unsettled; its lent nonce is never cancelled by the taker',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const lend = await lender(sc);
            const take = await taker(sc);
            await drive(sc, () => take.done(), 'the taker ending');
            const [h] = relayed(sc);
            expect(ops('tx.takeover.not-landed').map((o) => o.hash)).toEqual([h]);
            expect(ops('bloxroute.cancel.start')).toHaveLength(0);
            expect(cancels(sc)).toEqual([]);
            expect(take.value()).toMatchObject({ landed: false, lastSignedHash: h, lastNonce: lend.sent.nonce, lastLenderHashes: [lend.sent.hash] });
            sc.node.mine({ include: [lend.sent.hash] });
            await drive(sc, () => lend.run.done(), 'the lender ending');
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 197:16 (true), 200:126: the settling transaction mined before the taker read its nonce; the taker settles the grant lost-race and sells on the next nonce',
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
                () => relayed(sc).length === 1,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const [h] = relayed(sc);
            expect(txOf(sc, must(h, 'h')).nonce).toBe(lend.sent.nonce + 1);
            expect(ops('tx.takeover.lost-race')).toEqual([
                expect.objectContaining({ nonce: lend.sent.nonce, latest: lend.sent.nonce + 1, prior: [{ hash: lend.sent.hash }] }),
            ]);
            sc.node.mine({ include: [must(h, 'h')] });
            await drive(sc, () => take.done() && lend.run.done(), 'the taker and the lender ending');
            expect(take.value()).toEqual({ landed: true, txHash: h });
            expect(lend.run.value()).toMatchObject({ kind: 'mined', hash: lend.sent.hash });
        },
    );

    it(
        'pins 483:12 (false): a sell whose cancel mines clears the decided attempt from its handle, so the guard does not read the cancelled nonce as its own',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [c] = cancels(sc);
            sc.node.mine({ include: [must(c, 'c')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.cancel.mined').map((o) => o.hash)).toEqual([c]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: undefined, lastNonce: undefined });
        },
    );

    it(
        'pins 542:12, 551:67: a sell whose cancel is taken over by an anti-rug sell throws NONCE_LOCK_PREEMPTED requested by the sell',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { tx, lock } = await graphModules();
            const sell = track(
                lock.withNonceLock(
                    sc.ctx.chain.name,
                    sc.ctx.wallet.address,
                    () => tx.sendTxWithRetry(async () => ({ ...SELL }), sc.ctx, 0, undefined, undefined, undefined, { leg: 'sell' }),
                    { op: 'exit.sell' },
                ),
            );
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const take = await taker(sc);
            await drive(
                sc,
                () => relayed(sc).length === 2,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const takeoverHash = must(relayed(sc)[1], 'relayed(sc)[1]');
            sc.node.mine({ include: [takeoverHash] });
            await drive(sc, () => take.done() && sell.done(), 'the taker and the sell ending');
            expect(take.value()).toEqual({ landed: true, txHash: takeoverHash });
            const err = sell.value() as Error & { code?: string };
            expect(err.code).toBe('NONCE_LOCK_PREEMPTED');
            expect(err.message).toContain(`was taken over by antirug.sell (${takeoverHash})`);
            expect(JSON.stringify(err)).toContain('"requestedBy":"sell"');
        },
    );

    it(
        'pins 551:53: a direct send (a buy by default) whose cancel is taken over by an anti-rug sell throws NONCE_LOCK_PREEMPTED requested by the buy',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const send = await directSend(sc);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const take = await taker(sc);
            await drive(
                sc,
                () => relayed(sc).length === 2,
                "the taker's relayed transaction",
                60_000,
                () => false,
            );
            const takeoverHash = must(relayed(sc)[1], 'relayed(sc)[1]');
            sc.node.mine({ include: [takeoverHash] });
            await drive(sc, () => take.done() && send.done(), 'the taker and the send ending');
            const err = send.value() as Error & { code?: string };
            expect(err.code).toBe('NONCE_LOCK_PREEMPTED');
            expect(JSON.stringify(err)).toContain('"requestedBy":"buy.snipe"');
        },
    );

    it(
        'pins 555:12, 559:54: a cancelled nonce consumed by a transaction of another tool keeps the relayed hash on the handle and logs the consumer',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            const raw = await sc.wallet.signTransaction({
                type: 0,
                chainId: 56n,
                nonce: txOf(sc, must(h, 'h')).nonce,
                to: labelAddress('char-bx.other-tool'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                gasPrice: 50n * GWEI,
            });
            const other = sc.node.addForeignTransaction(raw);
            sc.node.mine({ include: [other] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.cancel.nonce-consumed')).toEqual([expect.objectContaining({ nonce: txOf(sc, must(h, 'h')).nonce, hash: other })]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h, lastNonce: txOf(sc, must(h, 'h')).nonce });
        },
    );

    it(
        'pins 559:70: a cancelled nonce consumed by a transaction older than the scan window is logged as consumed by a transaction not found',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { settle } = await graphModules();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => cancels(sc).length > 0, 'the cancel transfer', 120_000);
            const [h] = relayed(sc);
            const raw = await sc.wallet.signTransaction({
                type: 0,
                chainId: 56n,
                nonce: txOf(sc, must(h, 'h')).nonce,
                to: labelAddress('char-bx.other-tool'),
                data: '0x',
                value: 1n,
                gasLimit: 21_000n,
                gasPrice: 50n * GWEI,
            });
            sc.node.mine({ include: [sc.node.addForeignTransaction(raw)] });
            // Past the scan window before the settle's next check (a node that caught up many blocks at once).
            for (let i = 0; i < settle.MAX_SCAN_BLOCKS + 4; i++) sc.node.mine({ include: [] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('bloxroute.cancel.nonce-consumed')).toEqual([expect.objectContaining({ nonce: txOf(sc, must(h, 'h')).nonce, hash: null })]);
            expect(recordedLogs().find((l) => l.obj?.op === 'bloxroute.cancel.nonce-consumed')?.msg).toContain('was consumed by a transaction not found');
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h });
        },
    );
});
