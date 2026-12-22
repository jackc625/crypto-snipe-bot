// test/realpath/triage/AUD-TX-007.test.ts
// Phase 23 plan 23-05 Task 2 (AUDIT-02, RC-22): AUD-TX-007, the base fee is doubled in the
// affordability and reserve math. ethers getFeeData() computes maxFeePerGas = 2 x latest
// baseFeePerGas + maxPriorityFeePerGas (node_modules/ethers/lib.commonjs/providers/
// abstract-provider.js:624-625), and the bot took maxFeePerGas - maxPriorityFeePerGas as "the
// base fee", which is 2 x the real one. One root cause, two sites proven here, one test each:
//   - the buy-time entry gate, src/preflight.ts (sibling in the finding): its refusal log carries
//     the base fee it used (details.baseFeeWei) (claim entry-gate-uses-doubled-base-fee);
//   - the Flashbots strategy, src/utils/mevStrategies/flashbots.ts, whose base fee feeds
//     computeAffordablePriorityFee's headroom and the public-exit reserve (claim
//     strategy-reserve-uses-doubled-base-fee).
//
// Phase 24 plan 24-12 Task 1 (OD-55, D-17) fixed it: one helper, latestFeeMarket
// (src/utils/mevStrategies/reconciliation.ts), reads the chain's CONFIGURED fee market
// (ctx.chain.gas.type): an eip1559 chain prices from the latest block's real baseFeePerGas and
// refuses, fail closed, when the read fails or the block has none; a legacy chain (BSC) prices from
// a bounded eth_gasPrice read and never asks for a base fee (review L288@0b6e6a0). Every strategy and
// the entry gate use it. Both claims are converted to fixedBug below; after them, three plain cases
// guard the fee-market rule the fix creates (their RED runs under named mutations are in the 24-12
// SUMMARY): an eth latest-block read failure refuses the buy, a bsc buy on blocks with no base fee
// is priced from gasPrice and sent, an eth block with no baseFeePerGas refuses the buy.
//
// Each claim test sets the block base fee on the simulated node (mine({ baseFeePerGas })), reads the
// fee data back through real ethers to show the node answers real fee fields, and then sets the
// wallet balance inside the window where the real base fee and the doubled one give different
// answers. The window edges are computed with the bot's own exported functions
// (computeWorstCasePublicExitGas, computePublicExitReserveWei, computeAffordablePriorityFee), so
// the test asserts the decision the code makes, not a hand formula.
//
// The strategy test needs the strategy's own clamp to decide, after the entry gate passed. The gate
// prices the buy at maxGasLimit (300 000 on ETH) and the full maxFeePerGas and the exit with a 2x
// buffer, and since AUD-TX-027's fix (plan 24-12 Task 2, OD-72, D-18) the strategy reserves the sell
// at the same maxGasLimit and a buy whose estimate exceeds it is skipped, so on a steady base fee the
// gate always refuses first. The clamp decides when the base fee RISES between the gate's read and
// the strategy's: the gate reads a 10 gwei block, then, while the buy builder's gas estimate is held
// (after the gate passed, inside the wallet lock), one block at 20 gwei (BASE_FEE) is mined and the
// strategy prices at it. The estimate is an ordinary 250 000 gas. (Until plan 24-12 Task 2 this test
// used a 1 000 000 gas estimate on a steady 20 gwei block, which the gate let through because the
// strategy reserved the sell at the estimate.)
//
// Not proven here: the thin-wallet private SELL refused before submit and sent to the public
// mempool (the finding's capital effect). It needs a full exit scenario and is left to the exit
// triage plans; the derivation it rests on is the strategy one proven here.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, expect } from 'vitest';
import { Transaction, parseEther } from 'ethers';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
/** The block base fee set on the node for both tests: 20 gwei. */
const BASE_FEE = 20n * GWEI;
/** The legacy (BSC-shaped) node's eth_gasPrice answer in the fee-market case. */
const BSC_GAS_PRICE = 3n * GWEI;

function opEntry(op: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.obj?.op === op)?.obj;
}

async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the factory' },
    );
}

/** Mine one block with the test's base fee, and show real ethers reads the fee fields from it. */
async function setBaseFee(sc: Scenario): Promise<{ maxFeePerGas: bigint; priorityFee: bigint }> {
    sc.node.mine({ include: [], baseFeePerGas: BASE_FEE });
    const fee = await stepUntil(sc.ctx.httpProvider.getFeeData());
    const priorityFee = sc.node.priorityFeePerGas;
    // ethers' EIP-1559 heuristic on the node's real block: maxFee = 2 x base + priority.
    expect(fee.maxPriorityFeePerGas).toBe(priorityFee);
    expect(fee.maxFeePerGas).toBe(2n * BASE_FEE + priorityFee);
    return { maxFeePerGas: must(fee.maxFeePerGas, 'fee.maxFeePerGas'), priorityFee };
}

/** EXIT_GATE_SELL_GAS_BUFFER as src/preflight.ts parses it (default 2.0). */
function exitGateBuffer(): number {
    const raw = process.env.EXIT_GATE_SELL_GAS_BUFFER;
    const n = raw === undefined || raw === '' ? NaN : Number.parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : 2.0;
}

describe('AUD-TX-007: the base fee is doubled in the affordability and reserve math (RC-22)', () => {
    it('entry-gate-uses-doubled-base-fee: a buy the wallet can afford at the real base fee is refused by the entry gate, which priced the exit at twice the base fee', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        const { maxFeePerGas } = await setBaseFee(sc);
        const preflight = await import('../../../src/ops/preflight/index.ts');

        // The gate's floor (src/preflight.ts checkEntryExitAffordability, snipe mode) with a given
        // base fee: snipe + maxGasLimit x maxFeePerGas + the public-exit reserve + cushion.
        const chain = sc.ctx.chain;
        const gasLimit = chain.gas.maxGasLimit;
        const floorAt = (baseFeeWei: bigint): bigint =>
            parseEther(chain.snipeAmount) +
            gasLimit * maxFeePerGas +
            preflight.computeWorstCasePublicExitGas({ baseFeeWei, sellGasLimit: gasLimit, sellGasBuffer: exitGateBuffer() }) +
            parseEther(chain.gasBuffer);
        const floorReal = floorAt(BASE_FEE);
        const floorDoubled = floorAt(2n * BASE_FEE);
        expect(floorReal).toBeLessThan(floorDoubled);
        // A balance that covers the floor at the real base fee and not at the doubled one.
        const balance = (floorReal + floorDoubled) / 2n;
        node.setBalance(wallet.address, balance);

        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => opEntry('entry.exit-affordability.refused') !== undefined || node.submitted.length > 0, {
            what: 'the entry gate deciding (refusal, or the buy submitted)',
            maxSteps: 20_000,
        });
        await stepFor(1_000);

        const refusal = opEntry('entry.exit-affordability.refused');
        const details = (refusal?.details ?? {}) as Record<string, unknown>;
        // closes-finding: AUD-TX-007
        fixedBug(ctx, 'AUD-TX-007', {
            claim: 'entry-gate-uses-doubled-base-fee',
            correct: { refused: false, gateBaseFeeWei: null },
            actual: { refused: refusal !== undefined, gateBaseFeeWei: refusal ? String(details.baseFeeWei) : null },
        });
        // Correct-behavior counterparts of the lines that pinned the refusal (plan 24-12 Task 1):
        // details.floor === floorDoubled -> the wallet covers the gate's floor at the real base fee;
        // node.submitted length 0 -> the buy went on to the strategy and was sent (one bundle);
        // the "*Entry REFUSED*" alert -> no such alert. (details.balance and details.maxBuyFeeWei
        // belonged to the refusal line, which no longer exists.)
        expect(balance).toBeGreaterThanOrEqual(floorReal);
        expect(node.submitted.map((s) => s.route)).toEqual(['bundle']);
        expect(recordedAlerts().some((a) => a.message.startsWith('*Entry REFUSED*'))).toBe(false);
    });

    it('strategy-reserve-uses-doubled-base-fee: the Flashbots strategy refuses as unaffordable a buy whose headroom is positive at the real base fee, because its reserve and gas terms use twice the base fee', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        const GATE_BASE_FEE = 10n * GWEI;
        const priorityFee = sc.node.priorityFeePerGas;
        sc.node.mine({ include: [], baseFeePerGas: GATE_BASE_FEE });
        await stepFor(1_000);
        const ESTIMATE = 250_000n;
        node.setFees({ estimateGas: ESTIMATE });
        const preflight = await import('../../../src/ops/preflight/index.ts');
        const reconciliation = await import('../../../src/submission/mev/reconciliation.ts');

        const chain = sc.ctx.chain;
        const snipeValue = parseEther(chain.snipeAmount);
        const gasLimit = chain.gas.maxGasLimit;
        // The entry gate's floor at the base fee it reads (10 gwei): the buy at maxGasLimit x
        // (2 x base + priority), the exit at maxGasLimit + the approval gas with the 2x buffer, the
        // cushion. The balance clears it.
        const gateFloor =
            snipeValue +
            gasLimit * (2n * GATE_BASE_FEE + priorityFee) +
            preflight.computeWorstCasePublicExitGas({ baseFeeWei: GATE_BASE_FEE, sellGasLimit: gasLimit, sellGasBuffer: exitGateBuffer() }) +
            parseEther(chain.gasBuffer);
        // The strategy refuses when headroom = balance - value - reserve - gasLimit x baseFee <= 0
        // (reconciliation.ts computeAffordablePriorityFee); the buy at the estimate, the sell reserved
        // at the chain maxGasLimit (AUD-TX-027 fixed).
        // Since AUD-TX-021's fix (plan 24-12 Task 3) the reserve also counts the sell tip ceiling.
        const sellTip = reconciliation.buildReconcileConfig(process.env, gasLimit, 3, 'sell', sc.ctx.chain).maxPriorityFeeCeilingWei;
        const neededAt = (baseFeeWei: bigint): bigint =>
            snipeValue +
            reconciliation.computePublicExitReserveWei({ baseFeeWei, sellGasLimit: gasLimit, sellPriorityFeeWei: sellTip, l1FeeWei: 0n }) +
            ESTIMATE * baseFeeWei;
        const lo = (gateFloor > neededAt(BASE_FEE) ? gateFloor : neededAt(BASE_FEE)) + 1n;
        const hi = neededAt(2n * BASE_FEE);
        expect(lo).toBeLessThan(hi);
        const balance = (lo + hi) / 2n;
        const affordable = (baseFeeWei: bigint): boolean =>
            reconciliation.computeAffordablePriorityFee({
                desiredPriorityFeeWei: priorityFee,
                ceilingWei: 25n * GWEI,
                walletBalanceWei: balance,
                snipeValueWei: snipeValue,
                baseFeeWei,
                buyGasLimit: ESTIMATE,
                sellGasLimit: gasLimit,
                reserveSellGas: true,
                sellPriorityReserveWei: sellTip,
                l1ExitFeeWei: 0n,
            }).affordable;
        // At the real base fee the buy is affordable; at the doubled one it is not.
        expect(affordable(BASE_FEE)).toBe(true);
        expect(affordable(2n * BASE_FEE)).toBe(false);
        node.setBalance(wallet.address, balance);

        // The base-fee rise between the entry gate and the strategy (see the header): the buy
        // builder's swap estimate is held while one block at BASE_FEE is mined, then one second of fake
        // time passes (out of ethers' 250 ms request cache) before it is answered.
        const swapEstimate = node.hold('eth_estimateGas', { to: sc.dex.routerAddress, selector: 'swapExactETHForTokens(uint256,address[],address,uint256)' });
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => swapEstimate.parkedNow > 0 || opEntry('entry.exit-affordability.refused') !== undefined, {
            what: 'the buy builder estimating its gas (the entry gate passed)',
            maxSteps: 20_000,
        });
        node.mine({ include: [], baseFeePerGas: BASE_FEE });
        await stepFor(1_000);
        swapEstimate.release();
        await stepUntilTrue(
            () =>
                opEntry('mev.escalation.unaffordable') !== undefined || node.submitted.length > 0 || opEntry('entry.exit-affordability.refused') !== undefined,
            { what: 'the strategy deciding (unaffordable, or the bundle submitted)', maxSteps: 20_000 },
        );
        await stepFor(1_000);
        // Setup facts: the entry gate passed and the bot priced the buy with the node's estimate.
        expect(opEntry('entry.exit-affordability.refused')).toBeUndefined();
        expect(node.callLog.some((c) => c.method === 'eth_estimateGas')).toBe(true);

        const unaffordable = opEntry('mev.escalation.unaffordable');
        // closes-finding: AUD-TX-007
        fixedBug(ctx, 'AUD-TX-007', {
            claim: 'strategy-reserve-uses-doubled-base-fee',
            correct: { buySubmitted: true, refusedAsUnaffordable: false },
            actual: { buySubmitted: node.submitted.length > 0, refusedAsUnaffordable: unaffordable !== undefined },
        });
        // Correct-behavior counterparts of the lines that pinned the refusal (plan 24-12 Task 1): the
        // refusal's walletBalanceWei / buyGasLimit / sellGasLimit -> the sent bundle transaction
        // carries the node's estimate as its gas limit; node.relay length 0 -> the relay received the
        // bundle; the "MEV submit unaffordable" fail-clean line -> no fail-clean line at all.
        expect(node.submitted).toHaveLength(1);
        expect(Transaction.from(must(node.submitted[0], 'node.submitted[0]').raw).gasLimit).toBe(ESTIMATE);
        expect(node.relay.some((r) => r.method === 'eth_sendBundle')).toBe(true);
        expect(opEntry('buy.snipe.fail-clean')).toBeUndefined();
    });
});

// -------------------------------------------------------------------------------------------------
// The fee-market rule the fix creates (plan 24-12 Task 1; review L288@0b6e6a0, suggestion
// L294@0b6e6a0). Plain cases: each guards a mechanism the fix itself creates, so its RED is the named
// guard mutation recorded in the 24-12 SUMMARY.
// -------------------------------------------------------------------------------------------------

describe('AUD-TX-007 fix: the fee market follows the chain configuration (latestFeeMarket)', () => {
    it('eth: a failed latest-block read refuses the buy fail closed; nothing is sent, mev.fee.basefee-unavailable is logged and the refusal alerted', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        // Armed once the pair is launched, so it hits the first fee read of the buy (the entry gate's).
        let armed = false;
        const fault = node.failNext('eth_getBlockByNumber', { after: () => armed });
        const launch = sc.fireNewPair();
        armed = true;
        await launch;
        await stepUntilTrue(() => opEntry('entry.exit-affordability.refused') !== undefined || node.submitted.length > 0, {
            what: 'the buy deciding',
            maxSteps: 20_000,
        });
        await stepFor(1_000);
        expect(fault.fired).toBe(1);
        const unavailable = opEntry('mev.fee.basefee-unavailable');
        expect(unavailable).toEqual(expect.objectContaining({ chain: 'eth', feeMarket: 'eip1559' }));
        expect(String(unavailable?.why)).toMatch(/^the latest block read failed/);
        const refusal = opEntry('entry.exit-affordability.refused');
        expect((refusal?.details as Record<string, unknown> | undefined)?.op).toBe('mev.fee.basefee-unavailable');
        expect(node.submitted).toHaveLength(0);
        expect(node.relay).toHaveLength(0);
        expect(recordedAlerts().some((a) => a.message.startsWith('*Entry REFUSED*') && a.message.includes('Fee read refused on eth'))).toBe(true);
    });

    it('bsc: a legacy chain whose blocks carry no baseFeePerGas prices its buy from eth_gasPrice and sends it (no fee-read refusal)', async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { node } = sc;
        node.setFees({ legacy: true, gasPrice: BSC_GAS_PRICE });
        // The node really answers no base fee: its latest block has no baseFeePerGas field.
        const head = (await node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['latest', false] })) as {
            result: Record<string, unknown>;
        };
        expect('baseFeePerGas' in head.result).toBe(false);
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(
            () =>
                node.submitted.length > 0 || opEntry('mev.fee.gasprice-unavailable') !== undefined || opEntry('entry.exit-affordability.refused') !== undefined,
            { what: 'the bsc buy deciding', maxSteps: 20_000 },
        );
        await stepFor(1_000);
        expect(opEntry('mev.fee.basefee-unavailable')).toBeUndefined();
        expect(opEntry('mev.fee.gasprice-unavailable')).toBeUndefined();
        expect(opEntry('entry.exit-affordability.refused')).toBeUndefined();
        expect(node.submitted.map((s) => s.route)).toEqual(['bloxroute']);
        const tx = Transaction.from(must(node.submitted[0], 'node.submitted[0]').raw);
        // A legacy transaction priced from eth_gasPrice: the gas price plus the clamped escalation
        // step (a buy has no gas multiplier, so the competitive floor above the gas price is 0).
        expect(tx.type).toBe(0);
        expect(tx.maxFeePerGas).toBeNull();
        expect(must(tx.gasPrice, 'tx.gasPrice') >= BSC_GAS_PRICE).toBe(true);
        expect(node.callLog.some((c) => c.method === 'eth_gasPrice')).toBe(true);
    });

    it('eth: a block with no baseFeePerGas on a chain configured eip1559 refuses the buy fail closed, logged and alerted; nothing is sent', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        await sc.fireNewPair();
        // A misconfigured or wrong-chain RPC from here on: the node now serves blocks with no base
        // fee (and no EIP-1559 fields) on an EIP-1559 chain, before the buy's first fee read.
        node.setFees({ legacy: true, gasPrice: 25n * GWEI });
        await stepUntilTrue(() => opEntry('mev.fee.basefee-unavailable') !== undefined || node.submitted.length > 0, {
            what: 'the buy deciding',
            maxSteps: 20_000,
        });
        await stepFor(1_000);
        const unavailable = opEntry('mev.fee.basefee-unavailable');
        expect(unavailable).toEqual(expect.objectContaining({ chain: 'eth', feeMarket: 'eip1559' }));
        expect(String(unavailable?.why)).toMatch(/carries no baseFeePerGas on a chain configured eip1559/);
        expect(node.submitted.filter((s) => s.route === 'bundle')).toHaveLength(0);
        expect(node.relay).toHaveLength(0);
        expect(recordedAlerts().some((a) => a.message.startsWith('*Entry REFUSED*') && a.message.includes('carries no baseFeePerGas'))).toBe(true);
    });
});
