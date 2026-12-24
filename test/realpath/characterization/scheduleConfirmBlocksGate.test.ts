// test/realpath/characterization/scheduleConfirmBlocksGate.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for scheduleConfirmBlocksGate
// (src/anti-rug/signals/confirmGate.ts 40-200), the anti-rug confirm-after-N-blocks gate, written before the
// break-up. Each test runs the real detector on a real held position of the real-path harness (a real ETH V2 snipe,
// bought and armed; the deployer pulls liquidity through the real router, fixtures/AUD-EXIT-014-rug.ts) and asserts
// today's logs, alerts, dispatches and sells at branch points the rest of the real-path suite never reached
// (27-MONEY-PATH.md, the scheduleConfirmBlocksGate table). The ids are `<line>:<column>` of
// src/anti-rug/signals/confirmGate.ts at the 27-23 measurement. Anti-rug stays dry-run (the test env), so a confirmed
// gate dispatches the dry-run escape; the gate itself is the same either way.
//
// Branch lines pinned here (27-23 gap ids): 88:12, 112:16, 116:56, 149:12, 154:67, 154:88, 177:8 (its true arm).
// Also the other arm of most, the gate's scheduling, a re-read that fails once and keeps the gate armed, a confirmed
// gate that dispatches, a V3 re-read (105:23, 108) and a failed listener install (171-181). scheduleConfirmBlocksGate's
// AC16 pins (27-MONEY-PATH.md) are this file plus the cited real-path tests AUD-ANTIRUG-003 (its latency case sets
// the loaded confirmBlocks to 0, the parser's minimum being 1: 51:4) and AUD-ANTIRUG-037 (a failed install with no
// rug event: 176:84's right operand and 177:8's false arm). The approved not-reachable ids
// 116:70 and 135:66 (a thrown non-Error) stay as approved. Not reachable here (left for the operator, see 27-24
// slice 6 notes): 82:8 (the same block number delivered twice: ethers' polling subscriber emits each block number
// once unless the endpoint's head goes back, and FakeNode's reorg keeps the head's number) and 172:8 (installFailed
// after the gate ended: the install's rejection would have to come after the listener already ran).
//
// Direct call: the bot's callers (src/anti-rug/signals/evaluate.ts) pass only an unsafe evaluation (it has signals);
// 154:88 (an evaluation without signals) is reached by calling the exported scheduleConfirmBlocksGate with an
// 'unknown' verdict, the rest of its arguments as the evaluator passes them. It still runs today's code.
//
// Faults: the node fails the pair's getReserves reads (FakeNode.failNext, a geth-shaped "header not found"), and for
// the failed install the context's provider is wrapped for the confirm gate's own on('block', blockHandler) call only
// (AUD-ANTIRUG-037's method: ethers' on('block') does no I/O, so FakeNode cannot make it reject); every other call
// goes to the real provider. Only the harness mocks are in use (harness/setup.ts); nothing here mocks a module.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ZeroAddress, ethers, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { afterExitPoll } from '../triage/fixtures/AUD-ANTIRUG-003-live.ts';
import { driveChain, heldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { lpTotalSupply, pullLiquidity, pullV3Liquidity, type LiquidityPull } from '../triage/fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const HEADER_NOT_FOUND = { code: -32000, message: 'header not found' };

const ROUTER = new Interface([
    'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)',
]);
const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Sync(uint112 reserve0, uint112 reserve1)',
    'event Mint(address indexed sender, uint256 amount0, uint256 amount1)',
]);

/**
 * The deployer adds back the liquidity `pull` removed (a real addLiquidityETH through the V2 router, with the pair's
 * own Transfer, Sync and Mint logs), so the pair's reserves and LP supply are back at the pre-pull values. The
 * deployer is credited the ETH the removal paid it (the node does not model the router's payout).
 */
async function refillLiquidity(sc: Scenario, pull: LiquidityPull, before: { weth: bigint; token: bigint; supply: bigint }): Promise<number> {
    const { node, reserves, pair, token, weth } = sc;
    const router = (sc as Scenario<'v2'>).dex.routerAddress;
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    const addWeth = before.weth - reserves.weth;
    const addToken = before.token - reserves.token;
    node.setBalance(deployer.address, addWeth + parseEther('1'));
    const raw = await deployer.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(deployer.address),
        to: router,
        value: addWeth,
        gasLimit: 4_000_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
        data: ROUTER.encodeFunctionData('addLiquidityETH', [token, addToken, 0n, 0n, deployer.address, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    });
    const hash = node.addForeignTransaction(raw);
    reserves.weth = before.weth;
    reserves.token = before.token;
    node.setRead(pair, 'totalSupply()', encodeResult(['uint256'], [before.supply]));
    const wethIs0 = weth.toLowerCase() < token.toLowerCase();
    const [r0, r1] = wethIs0 ? [reserves.weth, reserves.token] : [reserves.token, reserves.weth];
    const [a0, a1] = wethIs0 ? [addWeth, addToken] : [addToken, addWeth];
    const mintLp = PAIR.encodeEventLog('Transfer', [ZeroAddress, pull.deployer, pull.liquidity]);
    const sync = PAIR.encodeEventLog('Sync', [r0, r1]);
    const mint = PAIR.encodeEventLog('Mint', [router, a0, a1]);
    return node.mine({
        include: [hash],
        logs: [mintLp, sync, mint].map((e) => ({ address: pair, topics: e.topics, data: e.data, transactionHash: hash })),
    });
}

/** The graph's own confirm gate module (the graph loaded it; a dynamic import after it returns the same one). */
async function confirmGate(): Promise<typeof import('../../../src/anti-rug/signals/confirmGate.ts')> {
    return import('../../../src/anti-rug/signals/confirmGate.ts');
}

/** One empty block, then one fake second for the provider's block poll and the gate's handler. */
async function emptyBlock(sc: Scenario): Promise<void> {
    sc.node.mine({ include: [] });
    await stepFor(5_000, 50);
}

describe('scheduleConfirmBlocksGate characterization (27-24, AC-16)', () => {
    it(
        'pins 112:16, 116:56 — the re-read keeps failing: the gate re-reads on each block and ends after retryBlocks with one alert and no dispatch',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_RETRY_BLOCKS: '2' } });
            const { node } = sc;
            expect(sc.ctx.chain.antiRug.retryBlocks).toBe(2);
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fault = node.failNext('eth_call', {
                selector: 'getReserves()',
                to: sc.pair,
                after: () => opLogged('antirug.confirm-gate.scheduled', fromLog) && !opLogged('antirug.confirm-gate.confirm-failed', fromLog),
                times: 1_000,
                error: HEADER_NOT_FOUND,
            });
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the confirm gate being scheduled', maxSteps: 2_000 });
            for (let i = 0; i < 6 && !opLogged('antirug.confirm-gate.confirm-failed', fromLog); i++) await emptyBlock(sc);

            const reErrors = opEntries('antirug.confirm-gate.reeval-error', fromLog).filter((o) => o.tradeId === pos.tradeId);
            expect(reErrors.map((o) => [o.failedReads, o.retryBlocks])).toEqual([
                [1, 2],
                [2, 2],
            ]);
            const failed = opEntries('antirug.confirm-gate.confirm-failed', fromLog);
            expect(failed).toEqual([expect.objectContaining({ tradeId: pos.tradeId, failedReads: 3, retryBlocks: 2, token: sc.token })]);
            // ethers reports the node's -32000 answer to an eth_call as a CALL_EXCEPTION with no revert data.
            expect(String(must(failed[0], 'failed[0]').err)).toMatch(/^missing revert data \(action="call".*code=CALL_EXCEPTION/);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message)
                    .filter((m) => m.includes('[ANTI-RUG CONFIRM FAILED]')),
            ).toEqual([expect.stringContaining('the confirm re-read failed 3 time(s) (RPC errors), so no anti-rug exit was sent')]);
            expect(fault.fired).toBeGreaterThanOrEqual(3);
            // The gate ended: later blocks re-read nothing and nothing is dispatched.
            const firedAtEnd = fault.fired;
            await emptyBlock(sc);
            await emptyBlock(sc);
            expect(opEntries('antirug.confirm-gate.reeval-error', fromLog)).toHaveLength(2);
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([]);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([]);
            expect(fault.fired).toBe(firedAtEnd);
        },
    );

    it(
        'pins 149:12, 154:67 — the liquidity comes back before the confirm block: the re-read de-trips and nothing is dispatched',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_CONFIRM_BLOCKS: '2' } });
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const before = { weth: sc.reserves.weth, token: sc.reserves.token, supply: await lpTotalSupply(sc) };
            const fromLog = recordedLogs().length;
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the confirm gate being scheduled', maxSteps: 2_000 });
            const scheduled = opEntries('antirug.confirm-gate.scheduled', fromLog)[0];
            expect(scheduled).toMatchObject({ tradeId: pos.tradeId, triggerBlock: pull.block, confirmBlock: pull.block + 2, confirmBlocks: 2 });

            await refillLiquidity(sc, pull, before);
            await stepFor(5_000, 50);
            expect(opLogged('antirug.signal-detripped', fromLog)).toBe(false);
            await emptyBlock(sc);
            await stepUntilTrue(() => opLogged('antirug.signal-detripped', fromLog), { what: 'the gate de-tripping at the confirm block', maxSteps: 2_000 });

            const detripped = opEntries('antirug.signal-detripped', fromLog);
            expect(detripped).toHaveLength(1);
            expect(detripped[0]).toMatchObject({
                tradeId: pos.tradeId,
                originalSignals: { lpRemovedPct: 95, allowlistHit: 'unsafe', sellSimSlippagePct: null },
            });
            expect(must(detripped[0], 'detripped[0]').currentSignals).toMatchObject({ lpRemovedPct: 0, v2ReservePctBelow: 0 });
            await emptyBlock(sc);
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([]);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        "pins 88:12 — the position closes while the gate waits (a dump fires the routine stop-loss, which sells first): the gate's confirm block dispatches nothing",
        { timeout: 180_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_CONFIRM_BLOCKS: '3' } });
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the confirm gate being scheduled', maxSteps: 2_000 });
            // Another holder dumps 30 percent of the pool's tokens (a pull alone leaves the price where it was), so the
            // exit monitor's next poll fires the stop-loss, and its sale lands (private bundles land in their slot).
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the stop-loss sale closing the position' });
            expect(opEntries('exit.full.submitted', fromLog).map((o) => o.reason)).toEqual(['stop-loss']);
            expect(sc.node.head).toBeLessThan(pull.block + 3);
            await stepUntilTrue(() => sc.graph.registry.getRegisteredPositions('eth').every((p) => p.tradeId !== pos.tradeId), {
                what: 'the closed position unregistering from anti-rug',
                maxSteps: 2_000,
            });
            for (let i = 0; i < 4 && !opLogged('antirug.confirm-gate.position-gone', fromLog); i++) await emptyBlock(sc);

            expect(opEntries('antirug.confirm-gate.position-gone', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, chain: 'eth' })]);
            expect(opEntries('antirug.confirm-gate.reeval-error', fromLog)).toEqual([]);
            expect(opEntries('antirug.signal-detripped', fromLog)).toEqual([]);
            expect(opEntries('antirug.exit.dispatch', fromLog)).toEqual([]);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([]);
        },
    );

    it(
        "pins 177:8 — the gate's block listener install fails for a rug event: the claim is given back and the event's retry schedules a gate that confirms and dispatches",
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;

            // The context's provider, wrapped for the confirm gate's own install only (its handler is named
            // blockHandler); the first such install is refused, every other call goes to the real provider.
            const real = sc.ctx.httpProvider;
            let refused = 0;
            let realInstalls = 0;
            const wrapped = new Proxy(real, {
                get(target, prop) {
                    if (prop === 'on') {
                        return (event: unknown, listener: (...args: unknown[]) => void) => {
                            if (event === 'block' && listener.name === 'blockHandler') {
                                if (refused === 0) {
                                    refused += 1;
                                    return Promise.reject(new Error('characterization: block subscription refused'));
                                }
                                realInstalls += 1;
                            }
                            return target.on(event as string, listener);
                        };
                    }
                    const v: unknown = Reflect.get(target, prop, target);
                    return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
                },
            });
            const ctx = sc.ctx as { httpProvider: typeof real };
            ctx.httpProvider = wrapped;
            try {
                await pullLiquidity(sc, { removeBps: 9_500n });
                await stepUntilTrue(() => opLogged('antirug.confirm-gate.install-failed', fromLog), { what: 'the gate install failing', maxSteps: 2_000 });
                // The event's retry runs on the next block: a new gate is scheduled (its install is real this time).
                for (let i = 0; i < 4 && opEntries('antirug.confirm-gate.scheduled', fromLog).length < 2; i++) await emptyBlock(sc);
                for (let i = 0; i < 4 && !opLogged('antirug.dry-run.would-have-sold', fromLog); i++) await emptyBlock(sc);
            } finally {
                ctx.httpProvider = real;
            }

            expect(refused).toBe(1);
            expect(realInstalls).toBe(1);
            expect(opEntries('antirug.confirm-gate.install-failed', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId })]);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message)
                    .some((m) => m.includes('confirm gate')),
            ).toBe(true);
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toHaveLength(2);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, verdict: 'unsafe' })]);
        },
    );

    it(
        'pins 105:23, 108:32, 108:57, 108:82 — a V3 pool: the gate re-reads the V3 signals at the confirm block and dispatches',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const pos = await heldPosition(sc);
            await afterExitPoll(sc);
            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;
            // 99.9 percent, so each V3 signal trips on its own reason (see scenarios/flashbots-v3.test.ts).
            const pull = await pullV3Liquidity(sc, { removeBps: 9_990n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the confirm gate being scheduled', maxSteps: 2_000 });
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, triggerBlock: pull.block })]);
            const readsBefore = sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === sc.pair.toLowerCase()).length;
            await emptyBlock(sc);
            await stepUntilTrue(() => opLogged('antirug.dry-run.would-have-sold', fromLog), { what: 'the confirmed dispatch', maxSteps: 2_000 });
            // The confirm block's re-read is the V3 one (the pool's own reads again), and it confirms.
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === sc.pair.toLowerCase()).length).toBeGreaterThan(
                readsBefore,
            );
            expect(opEntries('antirug.signal-detripped', fromLog)).toEqual([]);
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, verdict: 'unsafe' })]);
        },
    );

    it(
        'pins 154:88 — an evaluation with no signals (direct call): at the confirm block the re-read of a healthy pool de-trips and logs no original signals',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const position = sc.graph.registry.getRegisteredPositions('eth').find((p) => p.tradeId === pos.tradeId);
            expect(position).toBeDefined();
            const { scheduleConfirmBlocksGate } = await confirmGate();
            const fromLog = recordedLogs().length;
            const destination = new Wallet(ethers.id('characterization.confirm-gate.destination')).address;
            await stepUntil(
                scheduleConfirmBlocksGate(
                    sc.ctx,
                    must(position, 'position'),
                    { verdict: 'unknown', reason: 'characterization: no signals' },
                    'v2',
                    destination,
                    'characterization-rug',
                    sc.node.head,
                ),
            );
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toEqual([expect.objectContaining({ tradeId: pos.tradeId, confirmBlocks: 1 })]);
            await emptyBlock(sc);
            await stepUntilTrue(() => opLogged('antirug.signal-detripped', fromLog), { what: 'the gate de-tripping', maxSteps: 2_000 });
            const detripped = opEntries('antirug.signal-detripped', fromLog);
            expect(detripped).toHaveLength(1);
            expect(must(detripped[0], 'detripped[0]').originalSignals).toBeUndefined();
            expect(must(detripped[0], 'detripped[0]').currentSignals).toMatchObject({
                lpRemovedPct: 0,
                destination: destination.toLowerCase(),
                allowlistHit: 'unsafe',
            });
            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([]);
        },
    );
});
