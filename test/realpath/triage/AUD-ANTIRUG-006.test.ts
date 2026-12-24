// test/realpath/triage/AUD-ANTIRUG-006.test.ts
// Phase 24 plan 24-03 Task 5 (R3, AC-16; card OD-49 / D-42): AUD-ANTIRUG-006, on V3 pools signal 3
// compares raw WETH out with raw tokens in (a price, not a sell impact), and signal 2 checks lockers
// against the pool event's owner field.
//
// The sites (re-read at HEAD): src/anti-rug/detector.ts evaluateV3Signals quotes the wallet's whole
// token balance through QuoterV2 (probeAmount, token base units) and computes quotedRatioBps =
// quotedOut * 10000 / probeAmount, where quotedOut is WETH base units; sellSimSlippagePct = 100 -
// ratio, and signal 3 trips when the ratio is below 50 percent. So signal 3 reads the token's price
// in raw units, not the sell's impact: for a token worth less than 0.5 wei of WETH per base unit it
// trips with no impact at all, and for one worth more than 2 wei per base unit it never trips,
// whatever the impact. A 9-decimal token at an ordinary price (1e-6 WETH per whole token, 1000 wei
// per base unit) is in the second case: a real rug never trips V3 signal 3.
//
// Claim proven here, v3-signal3-compares-raw-units, on one real V3 position of a 9-decimal token
// (WETH 18): a real ETH V3 launch through the real listener, the real snipe, the position armed
// (anti-rug registered with its lp_baseline). Two pool states, each followed by a real encoded
// Collect log mined in a block, read back through the bot's own provider (eth_getLogs) and given
// to the real detector evaluation (src/anti-rug/detector.ts evaluateRugSignals, the function the
// subscription dispatch calls) on the position the bot registered; every read it makes (pool
// liquidity, the wallet's token balance, the QuoterV2 quote with its real return encoding) comes
// from the fake chain. The sell impact in one unit is computed beside it from the same quote:
// 1 - quotedOut / (probeAmount x reserveWeth / reserveToken), WETH against WETH.
//   - state A, the price crashed (a large token dump) but the pool is deep in tokens: the sale of
//     the held amount moves the price by well under 5 percent. Correct: signal 3 not tripped.
//     Today: tripped (it reads about 90 percent: the raw price, 0.1 wei of WETH per base unit).
//   - state B, a rug (99.9 percent of the liquidity pulled pro rata, the price unchanged): the sale
//     of the held amount loses about two thirds of its value. Correct: signal 3 tripped. Today: not
//     tripped (it reads a large negative "slippage").
// The pool's active liquidity read stays at the baseline in both states, so signal 1 never trips
// and no verdict is unsafe: only signal 3's computed value is judged.
//
// Claim NOT kept, v3-signal2-checks-owner-not-locker (the plan's wording: a Burn by the position
// manager for a locker-held NFT and a Burn by a non-locker must be told apart). Re-read against the
// ruling: D-42 (card OD-49) drops V3 signal 2, "documented as V3 has no lock suppression", so the
// ruled correct behavior is that the two are NOT told apart. On every reachable path the owner
// field of a position managed through the NonfungiblePositionManager (how the V3 lockers hold
// positions, src/chainRegistry.ts V3 allowlist comment) is the position manager, never on the
// allowlist, so signal 2 always trips today, which is already the ruled outcome. No reachable input
// tells the current check from the ruled one, so no RED test can be written for it; its removal is
// D-42's cleanup in 24-19. The mechanism itself (sub-claim 2) is recorded in the triage note.
//
// Plan 24-19 Task 7 (D-42): fixed. Signal 3 compares the WETH out for selling the whole held amount
// with the held amount's value at the pool's current price (the quote of one-thousandth of it,
// scaled), both WETH, and trips below half. The claim is fixedBug; its correct and actual are
// unchanged. Two plain cases guard the mechanism: the threshold sits at half the held value (a pull
// that leaves 60 percent does not trip, one that leaves 44 percent does, a full drain does), and V3
// has no lock suppression (a Collect whose owner is a V3 allowlisted locker is not suppressed, and
// the once-per-pool log line says so).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, type Log } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, v3AmountOut, type Scenario } from '../harness/world.ts';
import { buyAndMine, listen, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const V3_POOL = new Interface([
    'event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)',
]);
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const ACTOR = new Wallet(ethers.id('realpath.AUD-ANTIRUG-006.lp-actor'));

function isqrt(n: bigint): bigint {
    if (n < 2n) return n;
    let x = n;
    let y = (x + 1n) / 2n;
    while (y < x) {
        x = y;
        y = (x + n / x) / 2n;
    }
    return x;
}

/** The V3 pool reads at the scenario reserves: slot0 (price) and, unless given, liquidity. */
function setPool(sc: Scenario<'v3'>, reserves: { weth: bigint; token: bigint }, liquidity?: bigint): void {
    sc.reserves.weth = reserves.weth;
    sc.reserves.token = reserves.token;
    const wethIs0 = sc.weth.toLowerCase() < sc.token.toLowerCase();
    const [r0, r1] = wethIs0 ? [reserves.weth, reserves.token] : [reserves.token, reserves.weth];
    sc.node.setRead(
        sc.pair,
        'slot0()',
        encodeResult(['uint160', 'int24', 'uint16', 'uint16', 'uint16', 'uint8', 'bool'], [isqrt((r1 << 192n) / r0), 0, 0, 1, 1, 0, true]),
    );
    sc.node.setRead(sc.pair, 'liquidity()', encodeResult(['uint128'], [liquidity ?? isqrt(r0 * r1)]));
}

/** A real Collect on the pool, from another actor's transaction mined in a block, read back as the bot reads logs. */
async function collectLog(sc: Scenario<'v3'>, owner: string = ACTOR.address): Promise<Log> {
    const { node } = sc;
    node.setBalance(ACTOR.address, ethers.parseEther('1'));
    const raw = await ACTOR.signTransaction({
        chainId: 1,
        nonce: node.minedCount(ACTOR.address),
        to: labelAddress('AUD-ANTIRUG-006.position-holder'),
        value: 0n,
        gasLimit: 100_000n,
        type: 2,
        maxFeePerGas: 100_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
    });
    const hash = node.addForeignTransaction(raw);
    const ev = V3_POOL.encodeEventLog('Collect', [owner, ACTOR.address, -887220, 887220, 1_000n, 1_000n]);
    const block = node.mine({ include: [hash], logs: [{ address: sc.pair, topics: ev.topics, data: ev.data, transactionHash: hash }] });
    const logs = await stepUntil(sc.ctx.httpProvider.getLogs({ address: sc.pair, fromBlock: block, toBlock: block }));
    expect(logs).toHaveLength(1);
    return must(logs[0], 'the Collect log');
}

interface Signal3 {
    /** The detector's own value: 100 - quotedOut / probeAmount, in percent. */
    detectorSlippagePct: number;
    /** The sale's real impact in one unit (WETH against WETH), in percent. */
    realImpactPct: number;
}

interface Evaluation {
    verdict: string;
    signals?: { sellSimSlippagePct: number | null; allowlistHit: string; lpRemovedPct: number };
}

/** The real detector evaluation of a real Collect (owner `owner`) on the bot's registered position. */
async function evaluate(sc: Scenario<'v3'>, owner?: string): Promise<Evaluation> {
    const position = sc.graph.registry.getRegisteredPositions('eth').find((p) => p.tokenAddress.toLowerCase() === sc.token.toLowerCase());
    expect(position, 'the bot registered the position with anti-rug').toBeDefined();
    const log = await collectLog(sc, owner);
    const evaluation = (await stepUntil(sc.graph.detector.evaluateRugSignals(sc.ctx, must(position, 'position'), log))) as Evaluation;
    expect(evaluation.signals?.sellSimSlippagePct, `the evaluation reports signal 3 (verdict ${evaluation.verdict})`).not.toBeNull();
    return evaluation;
}

/** The wallet's token balance, read as the detector reads it. */
async function heldRaw(sc: Scenario<'v3'>): Promise<bigint> {
    return ERC20.decodeFunctionResult(
        'balanceOf',
        await stepUntil(sc.ctx.httpProvider.call({ to: sc.token, data: ERC20.encodeFunctionData('balanceOf', [sc.wallet.address]) })),
    )[0] as bigint;
}

async function signal3(sc: Scenario<'v3'>): Promise<Signal3> {
    const evaluation = await evaluate(sc);
    // The same inputs the detector used: the wallet's balance, the quote for it, the pool's reserves.
    const probe = await heldRaw(sc);
    const out = v3AmountOut(probe, sc.reserves.token, sc.reserves.weth, must(sc.feeTier, 'sc.feeTier'));
    const spotValue = (probe * sc.reserves.weth) / sc.reserves.token;
    return {
        detectorSlippagePct: must(must(evaluation.signals, 'evaluation.signals').sellSimSlippagePct, 'evaluation.signals.sellSimSlippagePct'),
        realImpactPct: 100 - Number((out * 10_000n) / spotValue) / 100,
    };
}

/** Arm a bought V3 position on eth at the launch reserves; returns the baseline active liquidity. */
async function armedPosition(sc: Scenario<'v3'>, launch: { weth: bigint; token: bigint }): Promise<bigint> {
    setPool(sc, launch);
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    return isqrt(launch.weth * launch.token);
}

describe('AUD-ANTIRUG-006: V3 anti-rug signal 3 compares raw units', () => {
    it('v3-signal3-compares-raw-units: on a 9-decimal token, a small real sell impact reads as a large one and a large real impact (a rug) reads as none', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node } = sc;
        // A 9-decimal token at 1e-6 WETH per whole token (1000 wei of WETH per base unit).
        node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [9]));
        const launch = { weth: sc.reserves.weth, token: sc.reserves.weth / 1_000n };
        setPool(sc, launch);
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        const baselineLiquidity = isqrt(launch.weth * launch.token);

        // State A: the price crashed 10,000 times (a large token dump; constant product), the pool
        // deep in tokens, its active liquidity unchanged.
        setPool(sc, { weth: launch.weth / 100n, token: launch.token * 100n }, baselineLiquidity);
        const a = await signal3(sc);
        // State B: a rug, 99.9 percent of the liquidity pulled pro rata at the same price; the active
        // liquidity read is kept at the baseline so only signal 3 is judged.
        setPool(sc, { weth: launch.weth / 1_000n, token: launch.token / 1_000n }, baselineLiquidity);
        const b = await signal3(sc);
        // The setup's facts, in one unit: A's sale barely moves the price, B's loses most of its value.
        expect(a.realImpactPct).toBeLessThan(5);
        expect(b.realImpactPct).toBeGreaterThan(50);

        // closes-finding: AUD-ANTIRUG-006
        fixedBug(ctx, 'AUD-ANTIRUG-006', {
            claim: 'v3-signal3-compares-raw-units',
            correct: { smallImpactTripsSignal3: false, largeImpactTripsSignal3: true },
            actual: { smallImpactTripsSignal3: a.detectorSlippagePct > 50, largeImpactTripsSignal3: b.detectorSlippagePct > 50 },
        });
        // Details: the detector's value is the sale's impact in one unit. It leaves out the pool fee
        // (both of its quotes pay it) and the reference amount's own impact, which the impact
        // computed beside it counts, so the two agree within one percentage point.
        expect(Math.abs(a.detectorSlippagePct - a.realImpactPct)).toBeLessThan(1);
        expect(Math.abs(b.detectorSlippagePct - b.realImpactPct)).toBeLessThan(1);
    });

    it('signal 3 trips below half of the held value at the pool price: a pull leaving 60 percent does not trip it, one leaving 44 percent does, a full drain does', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        // An 18-decimal token (the scenario default) at 1e-3 WETH per whole token.
        const launch = { weth: sc.reserves.weth, token: sc.reserves.weth * 1_000n };
        const baselineLiquidity = await armedPosition(sc, launch);
        const held = await heldRaw(sc);
        expect(held > 0n, 'the bot holds the bought tokens').toBe(true);
        // Pool states at the launch price with token reserve R: a sale of h tokens returns about
        // R / (R + h) of its value at the pool price (constant product). The active liquidity read
        // stays at the baseline, so only signal 3 is judged.
        const atLaunchPrice = (tokenReserve: bigint) => ({ weth: (tokenReserve * launch.weth) / launch.token, token: tokenReserve });

        setPool(sc, atLaunchPrice((held * 3n) / 2n), baselineLiquidity);
        const keeps60 = await evaluate(sc);
        setPool(sc, atLaunchPrice((held * 4n) / 5n), baselineLiquidity);
        const keeps44 = await evaluate(sc);
        // A full drain: the pool holds no WETH (the quoter's pool model returns nothing for any sale).
        sc.reserves.weth = 0n;
        const drained = await evaluate(sc);

        expect(must(keeps60.signals, 'keeps60.signals').sellSimSlippagePct).toBeGreaterThan(39);
        expect(must(keeps60.signals, 'keeps60.signals').sellSimSlippagePct).toBeLessThan(41);
        expect(must(keeps44.signals, 'keeps44.signals').sellSimSlippagePct).toBeGreaterThan(55);
        expect(must(keeps44.signals, 'keeps44.signals').sellSimSlippagePct).toBeLessThan(57);
        expect(must(drained.signals, 'drained.signals').sellSimSlippagePct).toBe(100);
        // Signal 1 never trips here, so every verdict is the partial-signal safe one.
        expect([keeps60.verdict, keeps44.verdict, drained.verdict]).toEqual(['safe', 'safe', 'safe']);
    });

    it('V3 has no lock suppression: a Collect whose owner is a V3 allowlisted locker is evaluated, not suppressed, and the pool says so once', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const launch = { weth: sc.reserves.weth, token: sc.reserves.weth * 1_000n };
        await armedPosition(sc, launch);
        const locker = sc.ctx.chain.antiRug.allowlistV3.find((e) => e.address.toLowerCase() !== '0x000000000000000000000000000000000000dead');
        expect(locker, 'the eth V3 allowlist names a locker').toBeDefined();
        const fromLog = recordedLogs().length;

        const first = await evaluate(sc, must(locker, 'locker').address);
        const second = await evaluate(sc, must(locker, 'locker').address);

        expect([first.verdict, second.verdict]).toEqual(['safe', 'safe']);
        expect([must(first.signals, 'first.signals').allowlistHit, must(second.signals, 'second.signals').allowlistHit]).toEqual(['unsafe', 'unsafe']);
        expect(opEntries('antirug.allowlist-hit', fromLog)).toEqual([]);
        const notes = opEntries('antirug.v3.no-lock-suppression', fromLog);
        expect(notes).toHaveLength(1);
        expect(String(must(notes[0], 'notes[0]').pool).toLowerCase()).toBe(sc.pair.toLowerCase());
    });
});
