// test/realpath/scenarios/riskAndFees.test.ts
// Phase 23 plan 23-22 Task 2 (CHAR-02, AC-19, AC-22): the golden-master recordings of the risk gate
// and of the fee and gas figures the bot computes on an ETH V2 Flashbots buy. Each test is one
// whole-graph scenario on the fake ETH chain through runScenario (driver.ts), which records the
// ordered timeline of op logs, submitted transactions, relay bodies and DB writes and compares it
// byte for byte with test/realpath/recordings/<name>.jsonl. A normal run never writes a recording;
// only `npm run recordings:update` does (AC-25).
//
// - risk-gate-refused: MAX_OPEN_POSITIONS is 2 and two open buys are seeded through the real
//   insertTrade statement of src/utils/db.ts (never by earlier buys in the scenario) before the new
//   pair arrives. canSnipe refuses with max_positions before the safety bank runs, so nothing is
//   sent and the recording is the two seeded db rows and the exact {"submitted":[]} line (AC-22).
//   The refusal line itself carries no op, so it is not in the recording; assertComplete proves it.
// - fee-gas-eth-v2: a block base fee of 30 gwei (node.mine({ baseFeePerGas })) and a priority fee
//   of 2 gwei (node.setFees({ maxPriorityFeePerGas })), a 10 ETH wallet. The buy's fee fields are
//   checked against the real computation: ethers getFeeData (maxFeePerGas = 2 x base + priority),
//   the strategy's base fee, which since AUD-TX-007's fix (plan 24-12, OD-55, D-17) is the latest
//   block's real baseFeePerGas (latestFeeMarket; before it, maxFeePerGas - maxPriorityFeePerGas,
//   twice the block's base fee), the submitted maxFeePerGas cap 2 x base + the clamped priority, and
//   the real computeAffordablePriorityFee over the inputs the strategy reads.
// - fee-gas-eth-v2-reserve-below / -at / -above: the wallet one wei below, exactly at and one wei
//   above the amount the strategy's affordability clamp (src/utils/mevStrategies/reconciliation.ts
//   computeAffordablePriorityFee) needs: snipe value + the public-exit reserve + buy gas limit x the
//   base fee. The clamp refuses when the headroom is <= 0, so below and at are refused before submit
//   (mev.escalation.unaffordable) and above is submitted with the priority fee the clamp leaves
//   (headroom 1 wei / gas limit = 0). The boundary is computed with the real exported
//   computePublicExitReserveWei at the base fee the strategy reads, and checked with the real
//   computeAffordablePriorityFee at all three balances. Since plan 24-12 (AUD-TX-027, OD-72, D-18)
//   the strategy reserves the sell at the chain maxGasLimit, the entry gate's basis, and a buy whose
//   estimate exceeds maxGasLimit is skipped, so on a steady base fee the entry gate (which also
//   prices the buy at the full maxFeePerGas) always refuses before the strategy's clamp could. The
//   clamp still decides when the base fee RISES between the entry gate's read and the strategy's
//   read, which these scenarios now drive: the gate reads a 10 gwei block, then, while the buy
//   builder's gas estimate (eth_estimateGas, after the gate passed, inside the wallet lock) is held,
//   one block with a 40 gwei base fee is mined and the strategy prices at 40 gwei. The estimate is an
//   ordinary 250 000 gas (under maxGasLimit 300 000). Each balance clears the gate at 10 gwei
//   (asserted). (Before AUD-TX-027's fix these scenarios used a 1 000 000 gas estimate on a steady
//   30 gwei block, so that the strategy's reserve at the estimate exceeded the gate's.)
// - fee-gas-eth-v2-legacy: a legacy-fee node (node.setFees({ legacy: true, gasPrice })): no block
//   carries baseFeePerGas and eth_maxPriorityFeePerGas is refused as such a node does. The buy is a
//   type-0 transaction priced by gasPrice alone, with no EIP-1559 fee field anywhere. Since plan
//   24-12 (AUD-TX-007, review L288@0b6e6a0) the fee market is the chain's CONFIGURED gas type, so the
//   scenario configures the ETH chain as legacy (an eip1559 chain on such a node refuses the buy:
//   test/realpath/triage/AUD-TX-007.test.ts); the Flashbots legacy branch AUD-TX-030 names is the
//   one this reaches.
//
// After the buy, the chain moves as in plan 23-20 (buyAndMine: the bundle lands one 12 s slot
// after it is sent, at a block it targets; then the arming is waited for). Hold points
// (AUD-TX-028): only the reserve scenarios hold a call, the buy builder's eth_estimateGas, which
// decides nothing (it is released with the node's estimate); no other provider read, relay call or bundle is
// parked. No scenario restarts the graph, so AUD-ANTIRUG-025 does not apply.
//
// Tags (AC-21, AC-46) are chosen from what each timeline shows against the register's confirmed
// findings; the SUMMARY of plan 23-22 lists, per scenario, the timeline lines behind each cited ID,
// which confirmed findings shape each recorded number, and the findings checked and ruled out.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, Wallet, ethers, getAddress, parseEther } from 'ethers';
import type { Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs, type TimelineEntry } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { serializeTimeline } from '../harness/serializer.ts';
import type { Scenario } from '../harness/world.ts';
import { stepFor, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { V2_ROUTER, buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from '../triage/fixtures/AUD-TX-002-lock.ts';
import { driveSlots, runScenario } from './driver.ts';
import { must } from '../../helpers/must.ts';

const APPROVE_SELECTOR = must(
    new Interface(['function approve(address spender, uint256 amount) returns (bool)']).getFunction('approve'),
    "new Interface(['function approve(address spender, uint256 amount) r...",
).selector;

const GWEI = 1_000_000_000n;
/** The block base fee of every EIP-1559 scenario here. */
const BASE_FEE = 30n * GWEI;
/** The node's eth_maxPriorityFeePerGas answer. */
const PRIORITY_FEE = 2n * GWEI;
/** The legacy node's eth_gasPrice answer. */
const LEGACY_GAS_PRICE = 25n * GWEI;
/** The node's eth_estimateGas answer in the reserve scenarios: an ordinary swap, under the ETH maxGasLimit (see the header). */
const RESERVE_ESTIMATE = 250_000n;
/** The reserve scenarios' base fee at the entry gate's read, and after the rise the strategy reads (see the header). */
const GATE_BASE_FEE = 10n * GWEI;
const RISEN_BASE_FEE = 40n * GWEI;
/** Open positions the risk-gate scenario allows, and seeds. */
const MAX_OPEN = 2;

const CHECKER = new Interface(['function checkV2(address router, address token, uint256 amountIn)']);

type Reconciliation = typeof import('../../../src/submission/mev/reconciliation.ts');
type Preflight = typeof import('../../../src/ops/preflight/index.ts');

function msgEntry(msg: string): Record<string, unknown> | undefined {
    return recordedLogs().find((l) => l.msg === msg)?.obj;
}

/** The HoneypotChecker reads of this scenario (the safety bank's on-chain gate). */
function checkerReads(sc: Scenario): number {
    const selector = must(CHECKER.getFunction('checkV2'), "CHECKER.getFunction('checkV2')").selector;
    return sc.node.callLog.filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase() && c.selector === selector).length;
}

/** The bot's own submissions (any route). */
function botSubmits(sc: Scenario): TimelineEntry[] {
    return sc.timeline.entries.filter((e: TimelineEntry) => e.kind === 'submit');
}

/** EXIT_GATE_SELL_GAS_BUFFER as src/preflight.ts parses it (default 2.0). */
function exitGateBuffer(): number {
    const raw = process.env.EXIT_GATE_SELL_GAS_BUFFER;
    const n = raw === undefined || raw === '' ? NaN : Number.parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : 2.0;
}

interface FeeFacts {
    /** What real ethers getFeeData answers on the node (the strategy reads its priority fee). */
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    /**
     * The base fee the strategy prices its affordability and reserve with: since AUD-TX-007's fix
     * (plan 24-12) the latest block's real baseFeePerGas (latestFeeMarket), read back here the same way.
     */
    strategyBaseFeeWei: bigint;
}

/**
 * Mine one block with the scenario base fee and set the priority-fee answer, then read the fee data
 * back through real ethers getFeeData on the bot's provider, as the strategy does. One second of
 * fake time then passes, so this read is out of ethers' 250 ms request cache before the bot reads.
 */
async function setEip1559Fees(sc: Scenario): Promise<FeeFacts> {
    sc.node.setFees({ maxPriorityFeePerGas: PRIORITY_FEE });
    sc.node.mine({ include: [], baseFeePerGas: BASE_FEE });
    const fee = await stepUntil(sc.ctx.httpProvider.getFeeData());
    const block = await stepUntil(sc.ctx.httpProvider.getBlock('latest'));
    await stepFor(1_000);
    expect(fee.maxPriorityFeePerGas).toBe(PRIORITY_FEE);
    // ethers' EIP-1559 heuristic on the node's real block: 2 x base + priority.
    expect(fee.maxFeePerGas).toBe(2n * BASE_FEE + PRIORITY_FEE);
    // The strategy's base fee (AUD-TX-007 fixed): the block's real base fee, not maxFee - priority.
    expect(block?.baseFeePerGas).toBe(BASE_FEE);
    return {
        maxFeePerGas: must(fee.maxFeePerGas, 'fee.maxFeePerGas'),
        maxPriorityFeePerGas: must(fee.maxPriorityFeePerGas, 'fee.maxPriorityFeePerGas'),
        strategyBaseFeeWei: must(must(block, 'block').baseFeePerGas, 'block.baseFeePerGas'),
    };
}

interface Bought {
    buy: TimelineEntry & { kind: 'submit' };
    tx: Transaction;
    tradeId: number;
}

const V2_LAUNCH = new Interface([
    'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)',
    'event PairCreated(address indexed token0, address indexed token1, address pair, uint256)',
]);

/**
 * The scenario's V2 launch on a legacy-fee node. The harness fireNewPair signs the deployer's
 * addLiquidityETH by the chain's profile (type 2 on ETH), which a legacy node refuses as not
 * supported, so this sends the same launch as a type-0 transaction at the node's gasPrice: the
 * deployer the harness funds (key realpath.deployer.<chain>), the same router call, reserves and
 * PairCreated log, through the public FakeNode API (addForeignTransaction, mine with logs). The
 * pair's reads are the scenario's own, set by createScenario.
 */
async function fireLegacyPair(sc: Scenario<'v2'>): Promise<number> {
    const { node, token, weth, pair, reserves } = sc;
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    const [token0, token1] = token.toLowerCase() < weth.toLowerCase() ? [token, weth] : [weth, token];
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const data = V2_LAUNCH.encodeFunctionData('addLiquidityETH', [token, reserves.token, reserves.token, reserves.weth, deployer.address, deadline]);
    const raw = await deployer.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(deployer.address),
        to: sc.dex.routerAddress,
        value: reserves.weth,
        gasLimit: 4_000_000n,
        type: 0,
        gasPrice: LEGACY_GAS_PRICE,
        data,
    });
    const hash = node.addForeignTransaction(raw);
    const created = V2_LAUNCH.encodeEventLog('PairCreated', [token0, token1, pair, 1n]);
    return node.mine({ include: [hash], logs: [{ address: sc.dex.factoryAddress, topics: created.topics, data: created.data, transactionHash: hash }] });
}

/**
 * The real snipe through its Flashbots bundle, mined one slot later, then armed and settled. With
 * `launch`, the pair is launched by that function instead of the harness fireNewPair, and the bundle
 * lands the same way (one 12 s slot after it is sent, at its first target block).
 */
async function buyArmed(sc: Scenario<'v2'>, launch?: (sc: Scenario<'v2'>) => Promise<number>): Promise<Bought> {
    await listen(sc);
    let buy: Submitted;
    if (launch === undefined) {
        ({ buy } = await buyAndMine(sc));
    } else {
        await launch(sc);
        await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the bot submitting its buy' });
        buy = must(sc.node.submitted[0], 'sc.node.submitted[0]');
        await stepFor(12_000);
        sc.node.mine({ include: [buy.hash] });
    }
    await waitAntiRugArmed(sc);
    await settleAntiRugArming(sc, 1);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const entry = botSubmits(sc).find((e) => (e as { hash?: string }).hash === buy.hash) as (TimelineEntry & { kind: 'submit' }) | undefined;
    expect(entry, 'the buy is a submit entry of the timeline').toBeDefined();
    return { buy: must(entry, 'entry'), tx: Transaction.from(buy.raw), tradeId: must(buyRow(sc), 'buyRow(sc)').id };
}

/** The bot's buy is the scenario's V2 swap, mined, with its row; returns the node's receipt fields. */
async function assertBuyLanded(sc: Scenario<'v2'>, held: Bought): Promise<{ effectiveGasPrice: bigint; gasUsed: bigint }> {
    const { tx } = held;
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): after the armed buy the bot sends one approval of
    // the token to its sell router, privately (a bundle too); the buy is the only other transaction
    // (was: the buy alone, before approve-at-buy).
    const isApprove = (s: Submitted): boolean => s.tx.data.slice(0, 10) === APPROVE_SELECTOR;
    expect(sc.node.submitted.filter((s) => !isApprove(s)).map((s) => s.route)).toEqual(['bundle']);
    expect(sc.node.submitted.filter(isApprove).map((s) => [s.route, getAddress(must(s.tx.to, 's.tx.to'))])).toEqual([['bundle', getAddress(sc.token)]]);
    expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(sc.dex.routerAddress));
    expect(tx.value).toBe(parseEther(sc.ctx.chain.snipeAmount));
    const call = must(V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value }), 'V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value })');
    expect(call.name).toBe('swapExactETHForTokens');
    expect(sc.node.history.filter((h) => h.event === 'mined' && h.hash === tx.hash)).toHaveLength(1);
    // The relay body carried this same signed transaction.
    const bundled = sc.timeline.entries
        .filter((e: TimelineEntry) => e.kind === 'relay' && (e as { method?: string }).method === 'eth_sendBundle')
        .flatMap((e) => ((e as { params?: Array<{ txs?: string[] }> }).params ?? []).flatMap((p) => p.txs ?? []));
    expect(bundled.map((r) => Transaction.from(r).hash)).toContain(tx.hash);
    const reply = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [tx.hash] })) as {
        result?: { status: string; effectiveGasPrice: string; gasUsed: string } | null;
    };
    expect(reply.result?.status).toBe('0x1');
    expect(opEntries('flashbots.bundle.included').map((e) => e.minedTxHash)).toContain(tx.hash);
    expect(buyRow(sc)).toEqual(expect.objectContaining({ id: held.tradeId, status: 'pending', pool_type: 'v2', dex_name: sc.dex.name }));
    return { effectiveGasPrice: BigInt(must(reply.result, 'reply.result').effectiveGasPrice), gasUsed: BigInt(must(reply.result, 'reply.result').gasUsed) };
}

// ---------------------------------------------------------------------------------------------
// The affordability boundary
// ---------------------------------------------------------------------------------------------

interface Boundary {
    /** snipe value + public-exit reserve + buy gas limit x the strategy's base fee: the clamp's headroom is balance minus this. */
    needed: bigint;
    snipeValue: bigint;
    reserve: bigint;
    gateFloor: bigint;
}

/**
 * The amount the strategy's clamp needs at the risen base fee, from the real exported functions
 * (the sell reserved at the chain maxGasLimit, AUD-TX-027; the buy at the node's estimate), and the
 * entry gate's floor at the base fee the gate reads (src/preflight.ts checkEntryExitAffordability,
 * snipe mode: the buy at maxGasLimit x 2 x base + priority). Checks with the real
 * computeAffordablePriorityFee that one wei below and exactly at the amount are refused and one wei
 * above is allowed at fee 0.
 */
async function affordabilityBoundary(sc: Scenario): Promise<Boundary> {
    const reconciliation: Reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
    const preflight: Preflight = await import('../../../src/ops/preflight/index.ts');
    const chain = sc.ctx.chain;
    const snipeValue = parseEther(chain.snipeAmount);
    const sellGasLimit = chain.gas.maxGasLimit;
    const cfg = reconciliation.buildReconcileConfig(process.env, sellGasLimit, 3, 'buy', chain);
    // AUD-TX-021 fixed (plan 24-12 Task 3): the reserve also counts the sell tip ceiling (no L1 fee on eth).
    const reserve = reconciliation.computePublicExitReserveWei({
        baseFeeWei: RISEN_BASE_FEE,
        sellGasLimit,
        sellPriorityFeeWei: cfg.sellPriorityReserveWei,
        l1FeeWei: 0n,
    });
    const needed = snipeValue + reserve + RESERVE_ESTIMATE * RISEN_BASE_FEE;
    const clamp = (balance: bigint): { affordable: boolean; priorityFeeWei: bigint } =>
        reconciliation.computeAffordablePriorityFee({
            desiredPriorityFeeWei: PRIORITY_FEE > cfg.priorityFeeFloorWei ? PRIORITY_FEE : cfg.priorityFeeFloorWei,
            ceilingWei: cfg.maxPriorityFeeCeilingWei,
            walletBalanceWei: balance,
            snipeValueWei: snipeValue,
            baseFeeWei: RISEN_BASE_FEE,
            buyGasLimit: RESERVE_ESTIMATE,
            sellGasLimit: cfg.sellGasLimit,
            reserveSellGas: cfg.reserveSellGas,
            sellPriorityReserveWei: cfg.sellPriorityReserveWei,
            l1ExitFeeWei: 0n,
        });
    expect(clamp(needed - 1n).affordable).toBe(false);
    expect(clamp(needed).affordable).toBe(false);
    expect(clamp(needed + 1n)).toEqual({ affordable: true, priorityFeeWei: 0n, affordabilityBoundWei: 0n });
    const gateFloor =
        snipeValue +
        chain.gas.maxGasLimit * (2n * GATE_BASE_FEE + PRIORITY_FEE) +
        preflight.computeWorstCasePublicExitGas({ baseFeeWei: GATE_BASE_FEE, sellGasLimit: chain.gas.maxGasLimit, sellGasBuffer: exitGateBuffer() }) +
        parseEther(chain.gasBuffer);
    // Every balance of the three scenarios clears the entry gate at its read, so the clamp decides.
    expect(gateFloor).toBeLessThan(needed - 1n);
    return { needed, snipeValue, reserve, gateFloor };
}

type Side = 'below' | 'at' | 'above';
const OFFSET: Record<Side, bigint> = { below: -1n, at: 0n, above: 1n };

/** One of the three reserve scenarios (see the file header). */
async function reserveScenario(side: Side, tag: string): Promise<void> {
    let boundary!: Boundary;
    let balance = 0n;
    let held: Bought | undefined;
    await runScenario({
        name: `fee-gas-eth-v2-reserve-${side}`,
        tag,
        chain: 'eth',
        dexType: 'v2',
        async steps(sc) {
            sc.node.setFees({ maxPriorityFeePerGas: PRIORITY_FEE, estimateGas: RESERVE_ESTIMATE });
            sc.node.mine({ include: [], baseFeePerGas: GATE_BASE_FEE });
            await stepFor(1_000);
            boundary = await affordabilityBoundary(sc);
            balance = boundary.needed + OFFSET[side];
            sc.node.setBalance(sc.wallet.address, balance);
            // The base-fee rise between the entry gate and the strategy: the buy builder's gas estimate
            // (the bot's swap on the router, after the gate passed) is held while one block at the
            // risen base fee is mined; then one second of fake time passes, out of ethers' 250 ms
            // request cache, before it is answered with the node's estimate.
            const swapEstimate = sc.node.hold('eth_estimateGas', {
                to: sc.dex.routerAddress,
                selector: 'swapExactETHForTokens(uint256,address[],address,uint256)',
            });
            // Launch, and wait for the strategy's decision. The boundary above is today's computation;
            // a fix that moves it is named by this check instead of failing later on an unrelated
            // assertion.
            const decide = async (s: Scenario<'v2'>): Promise<number> => {
                const { block } = await s.fireNewPair();
                await stepUntilTrue(() => swapEstimate.parkedNow > 0 || opLogged('entry.exit-affordability.refused'), {
                    what: 'the buy builder estimating its gas (the entry gate passed)',
                    maxSteps: 20_000,
                });
                if (opLogged('entry.exit-affordability.refused'))
                    throw new Error(
                        'The entry gate refused the buy at its 10 gwei read: the gate boundary moved above the strategy boundary; re-derive the reserve scenarios.',
                    );
                s.node.mine({ include: [], baseFeePerGas: RISEN_BASE_FEE });
                await stepFor(1_000);
                swapEstimate.release();
                await stepUntilTrue(() => opLogged('mev.escalation.unaffordable') || s.node.submitted.length > 0, {
                    what: 'the strategy deciding (unaffordable, or the bundle submitted)',
                    maxSteps: 20_000,
                });
                const refused = opLogged('mev.escalation.unaffordable');
                if (refused !== (side !== 'above')) {
                    throw new Error(
                        `The affordability boundary moved: ${{ below: 'one wei below', at: 'exactly at', above: 'one wei above' }[side]} today's boundary the buy was ${refused ? 'refused' : 'submitted'}. ` +
                            'Re-derive the boundary and re-record the three fee-gas-eth-v2-reserve recordings in a behavior: commit citing the finding whose fix moved it.',
                    );
                }
                return block;
            };
            if (side === 'above') {
                held = await buyArmed(sc, decide);
                return;
            }
            await listen(sc);
            await decide(sc);
            // A bounded window at the network's cadence: two 12 s slots pass and nothing is sent.
            const until = Date.now() + 24_000;
            await driveSlots(sc, { what: 'the 24 s window after the refusal', until: () => Date.now() >= until });
        },
        async assertComplete(sc) {
            // The safety bank ran and the entry gate passed: the clamp decided.
            expect(checkerReads(sc)).toBeGreaterThan(0);
            expect(opLogged('entry.exit-affordability.refused')).toBe(false);
            expect(sc.node.callLog.some((c) => c.method === 'eth_estimateGas')).toBe(true);
            if (side !== 'above') {
                const refused = opEntries('mev.escalation.unaffordable');
                // AUD-TX-027 fixed (plan 24-12): the buy at its estimate, the sell reserved at maxGasLimit
                // (was the estimate, 1 000 000, for both).
                expect(refused.map((e) => [e.attempt, e.walletBalanceWei, e.snipeValueWei, e.buyGasLimit, e.sellGasLimit])).toEqual([
                    [0, balance.toString(), boundary.snipeValue.toString(), RESERVE_ESTIMATE.toString(), sc.ctx.chain.gas.maxGasLimit.toString()],
                ]);
                expect(String(opEntries('buy.snipe.fail-clean')[0]?.reason)).toContain('MEV submit unaffordable');
                // AUD-BUY-037 (registered by plan 23-22): the fail-clean line is the fixed text of an
                // exhausted private inclusion whatever ended the snipe, so this refusal before any
                // submission reads "hardened private inclusion exhausted" with a pointer to Flashbots
                // stats lines that were never logged. Its attempts field was the 4-attempt budget until
                // plan 24-25 fixed AUD-BUY-057: it is now the attempts the escalation signed, 0 here
                // (refused before any submission), pinned below.
                const failClean = recordedLogs().filter((l) => l.obj?.op === 'buy.snipe.fail-clean');
                expect(failClean).toHaveLength(1);
                const fc = must(failClean[0], 'failClean[0]');
                expect(must(fc.obj, 'fc.obj').attempts).toBe(0);
                const stillFixedText =
                    fc.msg === 'Snipe FAILED CLEAN: hardened private inclusion exhausted — zero ETH spent, no trades row; snipes never auto-go-public' &&
                    must(fc.obj, 'fc.obj').statsRef === 'op:flashbots.bundle.stats';
                if (!stillFixedText) {
                    throw new Error(
                        `AUD-BUY-037 looks fixed: the fail-clean line of an affordability refusal now reads ${JSON.stringify({ msg: fc.msg, attempts: must(fc.obj, 'fc.obj').attempts, statsRef: must(fc.obj, 'fc.obj').statsRef })}. ` +
                            'Re-record fee-gas-eth-v2-reserve-below and -at in a behavior: commit citing AUD-BUY-037.',
                    );
                }
                expect(opLogged('flashbots.bundle.stats')).toBe(false);
                // Refused before submit: no simulation, no bundle, no submission, no trades row.
                expect(sc.node.submitted).toHaveLength(0);
                expect(sc.node.relay).toHaveLength(0);
                expect(botSubmits(sc)).toHaveLength(0);
                expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
                return;
            }
            // Above: submitted with the fee the clamp leaves (0), at the strategy's own fee terms.
            const landed = await assertBuyLanded(sc, must(held, 'held'));
            const { tx } = must(held, 'held');
            expect(tx.type).toBe(2);
            // One wei of headroom leaves a 0 priority fee today; any other fee means the boundary moved.
            if (tx.maxPriorityFeePerGas !== 0n) {
                throw new Error(
                    `The affordability boundary moved: one wei above today's boundary the buy was sent with priority fee ${String(tx.maxPriorityFeePerGas)}, not 0. ` +
                        'Re-derive the boundary and re-record the three fee-gas-eth-v2-reserve recordings in a behavior: commit citing the finding whose fix moved it.',
                );
            }
            // The submitted cap is 2 x the base fee the strategy read + the clamped priority fee (0).
            expect(tx.maxFeePerGas).toBe(2n * RISEN_BASE_FEE);
            expect(tx.gasLimit).toBe(RESERVE_ESTIMATE);
            expect(landed.effectiveGasPrice).toBe(RISEN_BASE_FEE);
            expect(opLogged('mev.escalation.unaffordable')).toBe(false);
        },
    });
}

describe('golden master: the risk gate and the fee and gas computation (CHAR-02)', () => {
    it('risk-gate-refused: with MAX_OPEN_POSITIONS open buys already recorded, a new ETH V2 pair is refused by the risk gate and nothing is sent', async () => {
        let seeded: string[] = [];
        await runScenario({
            name: 'risk-gate-refused',
            tag: 'KEEP',
            chain: 'eth',
            dexType: 'v2',
            overrides: { MAX_OPEN_POSITIONS: String(MAX_OPEN) },
            async steps(sc) {
                // Two open positions, recorded through the real insert statement before the pair arrives.
                seeded = Array.from({ length: MAX_OPEN }, (_, i) => getAddress(ethers.dataSlice(ethers.id(`realpath.plan-23-22.open-position-${i}`), 12)));
                for (const [i, token] of seeded.entries()) {
                    sc.graph.dbModule.insertTrade.run({
                        token: token.toLowerCase(),
                        chain: 'eth',
                        action: 'buy',
                        txHash: ethers.id(`realpath.plan-23-22.open-position-buy-${i}`),
                        block: null,
                        timestamp: Math.floor(Date.now() / 1000),
                        amountIn: sc.ctx.chain.snipeAmount,
                        amountOut: null,
                        gasCost: null,
                        priceAtAction: null,
                        status: 'pending',
                        poolType: 'v2',
                        feeTier: null,
                        dexName: sc.dex.name,
                    });
                }
                await listen(sc);
                await sc.fireNewPair();
                await stepUntilTrue(() => msgEntry('Risk check failed, skipping snipe') !== undefined || sc.node.submitted.length > 0, {
                    what: 'the risk gate deciding',
                    maxSteps: 20_000,
                });
                const until = Date.now() + 24_000;
                await driveSlots(sc, { what: 'the 24 s window after the refusal', until: () => Date.now() >= until });
            },
            assertComplete(sc) {
                const refusal = msgEntry('Risk check failed, skipping snipe') as { token?: string; reason?: string; details?: string };
                expect(getAddress(String(refusal.token))).toBe(getAddress(sc.token));
                expect(refusal.reason).toBe('max_positions');
                expect(refusal.details).toBe(`Open positions (${MAX_OPEN}) at limit (${MAX_OPEN})`);
                expect(
                    recordedAlerts().some(
                        (a) => a.via === 'ctx' && a.chain === 'eth' && a.message.startsWith(`*Risk: Open positions (${MAX_OPEN}) at limit (${MAX_OPEN})*`),
                    ),
                ).toBe(true);
                // Refused before the safety bank: no checker read, no quote, nothing sent.
                expect(checkerReads(sc)).toBe(0);
                expect(sc.node.submitted).toHaveLength(0);
                expect(sc.node.relay).toHaveLength(0);
                // The timeline: the seeded rows as db entries, no submit entry.
                const entries = sc.timeline.entries;
                expect(entries.some((e: TimelineEntry) => e.kind === 'submit')).toBe(false);
                const inserts = entries
                    .filter((e: TimelineEntry) => e.kind === 'db' && e.table === 'trades' && e.op === 'insert')
                    .map((e) => String((e as { row: Record<string, unknown> }).row.token));
                expect(inserts).toEqual(seeded.map((t) => t.toLowerCase()));
                const open = sc.graph.db.prepare("SELECT token FROM trades WHERE status = 'pending' AND action = 'buy' ORDER BY id").all() as Array<{
                    token: string;
                }>;
                expect(open.map((r) => r.token)).toEqual(seeded.map((t) => t.toLowerCase()));
            },
        });
    });

    it('fee-gas-eth-v2: an ETH V2 Flashbots buy at a 30 gwei base fee and a 2 gwei priority fee is sent with the fee and gas fields the strategy computes', async () => {
        let fees!: FeeFacts;
        let held!: Bought;
        await runScenario({
            name: 'fee-gas-eth-v2',
            tag: 'SUSPECT(AUD-ANTIRUG-024)',
            chain: 'eth',
            dexType: 'v2',
            async steps(sc) {
                fees = await setEip1559Fees(sc);
                held = await buyArmed(sc);
            },
            async assertComplete(sc) {
                const reconciliation: Reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
                const landed = await assertBuyLanded(sc, held);
                const { tx } = held;
                const estimate = BigInt(
                    (
                        (await sc.node.handle({
                            jsonrpc: '2.0',
                            id: 1,
                            method: 'eth_estimateGas',
                            params: [{ from: sc.wallet.address, to: tx.to, data: tx.data, value: ethers.toQuantity(tx.value) }],
                        })) as { result: string }
                    ).result,
                );
                // The strategy's fee: the chain priority fee over the 1 gwei step, through the real
                // clamp with the inputs the strategy reads (10 ETH wallet: the clamp does not bind).
                const cfg = reconciliation.buildReconcileConfig(process.env, estimate, 3, 'buy', sc.ctx.chain);
                const chosen = reconciliation.computeAffordablePriorityFee({
                    desiredPriorityFeeWei: fees.maxPriorityFeePerGas > cfg.priorityFeeFloorWei ? fees.maxPriorityFeePerGas : cfg.priorityFeeFloorWei,
                    ceilingWei: cfg.maxPriorityFeeCeilingWei,
                    walletBalanceWei: parseEther('10'),
                    snipeValueWei: tx.value,
                    baseFeeWei: fees.strategyBaseFeeWei,
                    buyGasLimit: estimate,
                    sellGasLimit: cfg.sellGasLimit,
                    reserveSellGas: cfg.reserveSellGas,
                    sellPriorityReserveWei: cfg.sellPriorityReserveWei,
                    l1ExitFeeWei: 0n,
                });
                expect(chosen.priorityFeeWei).toBe(PRIORITY_FEE);
                expect(tx.type).toBe(2);
                expect(tx.maxPriorityFeePerGas).toBe(chosen.priorityFeeWei);
                // AUD-TX-007 fixed (plan 24-12): the strategy prices with the block's real base fee, and
                // submits maxFeePerGas = 2 x that base fee (ethers' headroom against a rising base fee,
                // the cap) + the clamped priority. Before the fix the strategy's "base fee" was twice the
                // block's (asserted here as 2n * BASE_FEE) and the submitted number was the same.
                expect(fees.strategyBaseFeeWei).toBe(BASE_FEE);
                expect(tx.maxFeePerGas).toBe(2n * fees.strategyBaseFeeWei + chosen.priorityFeeWei);
                expect(tx.gasLimit).toBe(estimate);
                expect(tx.gasPrice).toBeNull();
                // EIP-1559 charges the block's base fee plus the priority fee.
                expect(landed.effectiveGasPrice).toBe(BASE_FEE + PRIORITY_FEE);
            },
        });
    });

    it('fee-gas-eth-v2-reserve-below: one wei below what the affordability clamp needs, the Flashbots strategy refuses the buy before submitting', async () => {
        await reserveScenario('below', 'SUSPECT(AUD-BUY-037)');
    });

    it('fee-gas-eth-v2-reserve-at: exactly at what the affordability clamp needs (zero headroom), the Flashbots strategy refuses the buy before submitting', async () => {
        await reserveScenario('at', 'SUSPECT(AUD-BUY-037)');
    });

    it('fee-gas-eth-v2-reserve-above: one wei above what the affordability clamp needs, the buy is sent with the priority fee the clamp leaves (zero)', async () => {
        await reserveScenario('above', 'SUSPECT(AUD-ANTIRUG-024)');
    });

    it('fee-gas-eth-v2-legacy: on a legacy-fee node the ETH V2 Flashbots buy is a type-0 transaction priced by gasPrice, with no EIP-1559 fee field', async (ctx) => {
        let held!: Bought;
        await runScenario({
            name: 'fee-gas-eth-v2-legacy',
            tag: 'SUSPECT(AUD-ANTIRUG-024)',
            chain: 'eth',
            dexType: 'v2',
            async steps(sc) {
                // AUD-TX-007 (plan 24-12, review L288@0b6e6a0): the fee market is the chain's configured
                // gas type; this scenario's chain is configured legacy (see the header).
                sc.ctx.chain.gas = { ...sc.ctx.chain.gas, type: 'legacy' };
                sc.node.setFees({ legacy: true, gasPrice: LEGACY_GAS_PRICE });
                // Real ethers reads the node as a legacy chain: no maxFeePerGas, the set gasPrice.
                const fee = await stepUntil(sc.ctx.httpProvider.getFeeData());
                await stepFor(1_000);
                expect(fee.maxFeePerGas).toBeNull();
                expect(fee.maxPriorityFeePerGas).toBeNull();
                expect(fee.gasPrice).toBe(LEGACY_GAS_PRICE);
                held = await buyArmed(sc, fireLegacyPair);
            },
            async assertComplete(sc) {
                const reconciliation: Reconciliation = await import('../../../src/submission/mev/reconciliation.ts');
                const landed = await assertBuyLanded(sc, held);
                const { tx } = held;
                expect(tx.type).toBe(0);
                // The helper's clamped fee for this buy: no priority field on a legacy node, so the
                // 1 gwei escalation step, through the real clamp (10 ETH wallet: it does not bind).
                const cfg = reconciliation.buildReconcileConfig(process.env, tx.gasLimit, 3, 'buy', sc.ctx.chain);
                const clamped = reconciliation.computeAffordablePriorityFee({
                    desiredPriorityFeeWei: cfg.priorityFeeFloorWei,
                    ceilingWei: cfg.maxPriorityFeeCeilingWei,
                    walletBalanceWei: parseEther('10'),
                    snipeValueWei: tx.value,
                    baseFeeWei: LEGACY_GAS_PRICE,
                    buyGasLimit: tx.gasLimit,
                    sellGasLimit: cfg.sellGasLimit,
                    reserveSellGas: cfg.reserveSellGas,
                    sellPriorityReserveWei: cfg.sellPriorityReserveWei,
                    l1ExitFeeWei: 0n,
                });
                expect(clamped.priorityFeeWei).toBe(GWEI);
                // AUD-TX-030 (registered by plan 23-22; fixed by plan 24-12 Task 8, D-52): the Flashbots
                // legacy branch sent the node's gasPrice (times the gas multiplier, none on a buy) and
                // dropped that clamped fee; it now sends base + the clamped fee (26 gwei here), as the
                // bloXroute and passthrough legacy branches do. The claim runs before the recording
                // comparison (runScenario compares after assertComplete), so a reversed fix fails on it.
                // Old -> new: the scenario's throw-if-fixed pin (the bid is the raw gasPrice) -> this claim.
                // closes-finding: AUD-TX-030
                fixedBug(ctx, 'AUD-TX-030', {
                    claim: 'legacy-branch-raw-gasprice',
                    correct: { gasPriceWei: (LEGACY_GAS_PRICE + clamped.priorityFeeWei).toString() },
                    actual: { gasPriceWei: tx.gasPrice === null ? null : String(tx.gasPrice) },
                });
                expect(tx.maxFeePerGas).toBeNull();
                expect(tx.maxPriorityFeePerGas).toBeNull();
                // Counterparts (old -> new): the receipt's effective gas price and the recorded request
                // carry the clamped bid, 26 gwei (was the raw 25 gwei).
                expect(landed.effectiveGasPrice).toBe(LEGACY_GAS_PRICE + clamped.priorityFeeWei);
                // No block and no recorded line carries an EIP-1559 fee field.
                const head = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['latest', false] })) as {
                    result: Record<string, unknown>;
                };
                expect('baseFeePerGas' in head.result).toBe(false);
                const text = serializeTimeline(sc.timeline.entries.slice(), { scenario: 'fee-gas-eth-v2-legacy', tag: 'KEEP' });
                expect(text).toContain('"gasPrice":"26000000000"');
                expect(text).not.toMatch(/maxFeePerGas|maxPriorityFeePerGas|baseFeePerGas/);
            },
        });
    });
});
