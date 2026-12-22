// test/realpath/triage/AUD-BUY-072.test.ts
// Phase 27 code review WR-01 (operator ruling D-51, card OD-87): AUD-BUY-072. A landed V2 snipe whose gas read and a
// later bookkeeping read both fail once never gets its buy gas recorded, because its error path no longer knows the hash.
//
// The site: src/execution/snipeV2.ts. The original snipeNewPair set submittedHash = realHash right after submitBuyTx
// returned; the 27-32 break-up (598e07af) lost it, so settleSnipeV2Error (src/execution/snipeV2.steps.ts) passes
// realHash null and ensureArmedWithRetry (src/execution/intentArm.ts) arms the position but skips recordBuyGas. The
// row's buy_gas_wei stays NULL, which the daily-loss limit and the P&L count as 0.
//
// Each case is a real ETH launch bought by the bot's own handler. The LP baseline read before the trades row is parked
// for 300 ms of fake time, past ethers' 250 ms request cache, so the gas read that follows it reaches the node and fails
// once; then the wallet's token balance read after the row fails once, and the retry's own balance read is parked the
// same way, so its gas read does not get the cached failure. Correct: the retry arms the position and writes the gas
// from the buy's own receipt. The V2 case fails before the behavior(27-findings) fix; the V3 twin passes, as
// src/execution/snipeV3.ts kept the assignment.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own answers.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { msgLogged, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** Land the handler's bundle with the gas read and the balance read after the trades row each failing once. */
async function landWithTwoFailedReads(sc: Scenario, p: Promise<string>, baselineRead: string, rowLogged: string): Promise<void> {
    await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
    const buy = must(sc.node.submitted[0], 'buy');
    const baseline = sc.node.hold('eth_call', { to: sc.pair, selector: baselineRead, after: () => sc.node.isMined(buy.hash) });
    let released = false;
    const gasRead = sc.node.failNext('eth_getTransactionReceipt', { after: () => released });
    const balanceRead = sc.node.failNext('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => msgLogged(rowLogged) });
    const retryRead = sc.node.hold('eth_call', { to: sc.token, selector: 'balanceOf(address)', after: () => balanceRead.fired === 1 });
    const fromLog = recordedLogs().length;
    await stepFor(12_000);
    sc.node.mine({ include: [buy.hash] });
    await stepUntilTrue(() => baseline.heldCount === 1, { what: 'the LP baseline read parked at the node', maxSteps: 20_000 });
    await stepFor(300, 50);
    released = true;
    baseline.release();
    await stepUntilTrue(() => retryRead.heldCount === 1, { what: "the retry's balance read parked at the node", maxSteps: 20_000 });
    await stepFor(300, 50);
    retryRead.release();
    expect(await stepUntil(p, { maxSteps: 20_000 })).toBe('evaluated');
    await waitAntiRugArmed(sc);
    await stepUntilTrue(() => opEntries('buy.outcome.armed', fromLog).length === 1, { what: 'the retry arming the buy', maxSteps: 20_000 });

    expect([gasRead.fired, balanceRead.fired]).toEqual([1, 1]);
    expect(opEntries('buy.gas.unrecorded', fromLog)).toEqual([expect.objectContaining({ hash: buy.hash, reason: 'receipt-read-failed' })]);
    expect(opEntries('buy.outcome.bookkeeping-error', fromLog)).toHaveLength(1);
    const receipt = must(
        await stepUntil(sc.ctx.httpProvider.getTransactionReceipt(buy.hash), { maxSteps: 2_000 }),
        '(await stepUntil(sc.ctx.httpProvider.getTransactionReceipt(buy.hash), { maxSteps: 2_000 }))',
    );
    const row = sc.graph.db.prepare("SELECT tx_hash, status, buy_gas_wei FROM trades WHERE action = 'buy'").get();
    expect(row).toEqual({ tx_hash: buy.hash, status: 'pending', buy_gas_wei: (receipt.gasUsed * receipt.gasPrice).toString() });
}

describe('AUD-BUY-072: the buy gas of a landed snipe whose bookkeeping failed is recorded by the retry (OD-87)', () => {
    it('v2: the gas read and the balance read each fail once; the retry writes buy_gas_wei', { timeout: 120_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const l = await sc.fireNewPair();
        const t0 = getAddress('0x' + must(l.log.topics[1], 'the token0 topic').slice(26));
        const t1 = getAddress('0x' + must(l.log.topics[2], 'the token1 topic').slice(26));
        const p = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, t0, t1, sc.pair);
        await landWithTwoFailedReads(sc, p, 'totalSupply()', 'MEV bundle submitted');
    });

    it('v3 twin: the gas read and the balance read each fail once; the retry writes buy_gas_wei', { timeout: 120_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const l = await sc.fireNewPool();
        const topics = l.poolCreated.topics;
        const t0 = getAddress('0x' + must(topics[1], 'the token0 topic').slice(26));
        const t1 = getAddress('0x' + must(topics[2], 'the token1 topic').slice(26));
        const p = sc.graph.bot.handleNewV3PoolForChain(sc.ctx, sc.dex, t0, t1, Number(BigInt(must(topics[3], 'topics[3]'))), sc.pair, l.block);
        await landWithTwoFailedReads(sc, p, 'liquidity()', 'V3 MEV bundle submitted');
    });
});
