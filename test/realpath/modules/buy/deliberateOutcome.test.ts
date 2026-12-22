// test/realpath/modules/buy/deliberateOutcome.test.ts
// Phase 28 plan 28-52 (TEST-10): a deliberate buy whose send step throws after its transaction reached the chain
// (src/execution/deliberateExecute.ts deliberateOutcomeAfterError): what happened is decided from the chain, never from the
// error, and the landed position is recorded and armed.
//
// Each case runs the real executeDeliberateBuy. The send step throws the way it does behind a node front end that
// delivers a transaction and then answers late: the broadcast is parked at the node, the same signed transaction enters
// the pool and is mined, and the parked call is answered by then with "nonce too low". A buy that gives up
// to an anti-rug exit is on the takeover world of triage/AUD-TX-002.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { encodeResult } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { exitStateRow, opEntries, opLogged, settleApproveAtBuy, subscribedTo } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { TAKEOVER_WINDOW_MS, dispatchEthAntiRug, driveEth, heldTAndDeliberatePublic } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, oneOp, refuseBuyRows } from '../exit/exitWorld.ts';
import { intentRow, tradeLines } from './buyWorld.ts';

const TIMEOUT_MS = 180_000;
const FOT_BUY = 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)';

interface LateAnswer {
    sc: Scenario<'v2'>;
    hash: string;
    intentId: number;
    result: () => string | null | undefined;
    fromAlert: number;
}

/**
 * A deliberate buy whose one private attempt misses and whose public send lands while the node still owes its answer;
 * `beforeAnswer` runs once it is mined. Returns when the buy's call ended.
 */
async function landedButThrew(beforeAnswer: (sc: Scenario<'v2'>, hash: string) => void = () => undefined): Promise<LateAnswer> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1', MEV_CONFIRM_WINDOW_MS: '5000' } });
    sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    sc.node.setRead(sc.dex.routerAddress, FOT_BUY, '0x');
    const fromAlert = recordedAlerts().length;
    const send = sc.node.hold('eth_sendRawTransaction');
    let done = false;
    let result: string | null | undefined;
    sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
        (v) => {
            done = true;
            result = v;
        },
        () => (done = true),
    );
    await missBundlesUntil(sc, { until: () => send.parkedNow === 1, what: 'the public send' });
    const raw = String((must(sc.node.callLog.filter((c) => c.method === 'eth_sendRawTransaction').at(-1), 'the send').params as unknown[])[0]);
    const hash = sc.node.addForeignTransaction(raw);
    sc.node.mine({ include: [hash] });
    beforeAnswer(sc, hash);
    await stepFor(500, 50);
    send.release();
    await stepUntilTrue(() => done, { what: 'the deliberate buy ending', maxSteps: 20_000 });
    expect(opEntries('buy.outcome.deciding')).toMatchObject([{ kind: 'deliberate', reason: expect.stringMatching(/nonce/) as string }]);
    return { sc, hash, intentId: 1, result: () => result, fromAlert };
}

describe('a deliberate buy that landed although its send step threw (deliberateOutcomeAfterError)', () => {
    it('found by its receipt: it returns its hash, is recorded and armed, and the operator is told of the error', { timeout: TIMEOUT_MS }, async () => {
        const r = await landedButThrew();
        expect(r.result()).toBe(r.hash);
        const [row] = tradeLines(r.sc);
        const tradeId = must(row, 'the buy row').id;
        expect(row).toMatchObject({ status: 'pending', tx_hash: r.hash });
        expect(intentRow(r.sc, r.intentId)).toMatchObject({ state: 'landed', trade_id: tradeId });
        expect(exitStateRow(r.sc, tradeId)).toBeDefined();
        expect(alertsSince(r.fromAlert).filter((m) => m.startsWith('*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]*'))).toEqual([
            expect.stringContaining(`It is recorded from chain truth (trade ${String(tradeId)}) and armed.`),
        ]);
        await settleApproveAtBuy(r.sc);
    });

    it(
        'found by the balance only: it returns the hash it signed, is armed unconfirmed, and its later receipt confirms it',
        { timeout: TIMEOUT_MS },
        async () => {
            const r = await landedButThrew((sc, hash) => {
                sc.node.hideReceipt(hash, 1_000);
            });
            expect(r.result()).toBe(r.hash);
            expect(intentRow(r.sc, r.intentId)).toMatchObject({ state: 'held-receipt-pending', trade_id: must(tradeLines(r.sc)[0], 'the buy row').id });
            expect(r.sc.graph.exitManager.hasExitMonitorTimer(r.sc.chain, r.sc.token)).toBe(true);
            r.sc.node.hideReceipt(r.hash, 1);
            await stepUntilTrue(() => opLogged('buy.intent.receipt-confirmed'), { what: 'the receipt confirming it', maxSteps: 4_000 });
            expect(intentRow(r.sc, r.intentId).state).toBe('landed');
            expect(tradeLines(r.sc)).toHaveLength(1);
        },
    );

    it(
        'while the trades table refuses its row: it returns its hash, is armed in memory, and its row is written once the table takes it',
        { timeout: TIMEOUT_MS },
        async () => {
            let allow!: () => void;
            const r = await landedButThrew((sc) => {
                allow = refuseBuyRows(sc);
            });
            expect(r.result()).toBe(r.hash);
            expect(tradeLines(r.sc)).toEqual([]);
            expect(oneOp('buy.intent.armed-in-memory', 0)).toMatchObject({ intentId: r.intentId, hash: r.hash });
            await stepUntilTrue(() => subscribedTo(r.sc, r.sc.pair), { what: 'anti-rug arming' });
            allow();
            await stepUntilTrue(() => opLogged('buy.intent.rebound'), { what: 'the row being written', maxSteps: 3_000 });
            expect(tradeLines(r.sc)).toMatchObject([{ status: 'pending', tx_hash: r.hash }]);
            expect(intentRow(r.sc, r.intentId).state).toBe('landed');
        },
    );
});

describe('a deliberate buy whose settling public send an anti-rug exit takes over', () => {
    it(
        "the node fails while the buy's outcome is read: the buy is not reported bought, and the next block's re-check closes its intent as preempted",
        { timeout: TIMEOUT_MS },
        async () => {
            const w = await heldTAndDeliberatePublic();
            const fromLog = recordedLogs().length;
            // The node answers the buy's own receipt read slowly once the nonce is back, and refuses the one after it.
            const count = (op: string): number => opEntries(op, fromLog).length;
            const nonceIsBack = (): boolean => count('exit.full.executed') > 0 && count('tx.takeover.returned') === count('tx.takeover.lend');
            const slow = w.sc.node.hold('eth_getTransactionReceipt', { after: nonceIsBack });
            const read = w.sc.node.failNext('eth_getTransactionReceipt', { after: () => opLogged('buy.preempted-by-antirug', fromLog) });
            const rug = await dispatchEthAntiRug(w);
            await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => slow.parkedNow > 0 });
            await stepFor(300, 10);
            slow.release();
            await driveEth(w.sc, { forMs: TAKEOVER_WINDOW_MS, held: w.held, mode: 'land', until: () => rug.settled() && w.buyResult() !== undefined });
            expect(rug.result()).toBe(true);
            expect(w.buyResult()).toBe('threw');
            expect(read.fired).toBe(1);
            const intent = (): { state: string; resolution_reason: string | null } =>
                w.sc.graph.db.prepare("SELECT state, resolution_reason FROM buy_intents WHERE source = 'deliberate'").get() as {
                    state: string;
                    resolution_reason: string | null;
                };
            expect(opLogged('buy.intent.inconclusive', fromLog)).toBe(true);
            await driveEth(w.sc, { forMs: 60_000, held: w.held, mode: 'land', until: () => intent().state !== 'signed' });
            expect(intent().state).toBe('not-landed');
            expect(intent().resolution_reason).toMatch(/^preempted-by-antirug: 0x/);
        },
    );
});
