// test/realpath/triage/AUD-ANTIRUG-019.test.ts
// Phase 24 plan 24-03 Task 6 (R3, AC-16, AC-05; card OD-49 / D-42): one root cause, the V3
// pending-Burn bookkeeping, two entries, one knownBug each:
//   - AUD-ANTIRUG-019, an unrelated Collect consumes the pending V3 Burn, because the Collect is not
//     matched to the Burn's owner or range;
//   - AUD-ANTIRUG-020, repeated V3 Burns restart the grace window with no bound from the first Burn.
//
// The sites (re-read at HEAD), src/anti-rug/detector.ts: pendingV3Burn holds ONE entry per pool.
// handleV3BurnArrival sets it from the newest Burn, removes the previous Burn's block watcher and
// arms a new one at <that Burn's block> + V3_BURN_GRACE_BLOCKS (5) (LAST-WINS); handleV3Collect-
// Arrival deletes the pool's entry for ANY Collect on the pool, then evaluates the Collect itself.
// Only when the grace watcher fires on an entry still present is the held Burn evaluated
// (evaluateV3MultiSignal with the Burn's own log, whose owner is the evaluation's destination).
//
// Proof on the real path: a real ETH V3 snipe, bought and armed (anti-rug registered on the pool,
// dry run, the default ETH settings: confirm 1 block). Every pool event below is a real encoded V3
// Burn or Collect in a mined block (from another actor's transaction), delivered through the bot's
// own WebSocket subscription; blocks are mined one per 12 s of fake time, and the bot's HTTP
// provider sees them through its own block polling. The rug: at owner A's Burn the pool loses 99.9
// percent of its liquidity pro rata (the active-liquidity read and the reserves behind the QuoterV2
// answers both drop), so an evaluation then is unsafe on all three signals, under today's signal 3
// and under a one-unit sell impact alike (AUD-ANTIRUG-006's fix keeps this setup valid). Owner A is
// a contract that holds its position directly on the pool (as a vault-style LP manager does), so
// the Burn's owner field is A; owner B is the NonfungiblePositionManager, a different position
// (another tick range) whose fees are collected. STOP_LOSS_PCT=99 keeps the routine stop-loss of
// the exit monitor out of the drained pool, so only anti-rug acts. An evaluation of A's Burn is
// seen as the dry-run dispatch whose signals name A as the destination
// (antirug.dry-run.would-have-sold, src/anti-rug/exitTrigger.ts).
//
//   - unrelated-collect-consumes-pending-burn (AUD-ANTIRUG-019): A's Burn is pending; one block later
//     B's Collect arrives. Correct: A's Burn stays pending until its own Collect or its grace
//     timeout, so it is evaluated (as A's) within the window. Today: B's Collect deletes A's entry
//     (logged as "paired"), only B's Collect is evaluated, and A's Burn is never evaluated within 10
//     blocks. In this rug B's own evaluation, made on the same drained pool, is unsafe too, so the
//     dry run still dispatches once (for B's event): what the bug loses here is A's own evaluation
//     and its attribution, not the dispatch. A case where B's evaluation differs from A's needs a
//     destination that signal 2 treats differently, which D-42 removes on V3.
//     Fixed in plan 24-19 Task 8: pending Burns are keyed by (pool, owner, tickLower, tickUpper)
//     and a Collect consumes only the pending Burn with its own key (matching-collect-pairs-with-
//     its-burn guards the pairing that remains).
//   - repeated-burns-extend-grace (AUD-ANTIRUG-020): A burns every 3 blocks, no Collect. Correct:
//     the held Burn is evaluated no later than a bound from the FIRST Burn (here: within 10 blocks =
//     grace 5 + confirm 1 + 4 blocks of margin). Today: each Burn restarts the 5-block timer, so
//     nothing is evaluated while the Burns continue (bounded observation: 10 blocks); once they stop,
//     the last Burn's watcher fires 5 blocks later.
//     Fixed in plan 24-19 Task 8: a later Burn of the same position extends the window only up to
//     the first Burn + 15 blocks (3 x the grace, the plan's bound), so the observation runs to the
//     first Burn + 18 (bound 15 + confirm 1 + margin); single-burn-grace-unchanged guards the
//     ordinary 5-block grace.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { buyAndMine, listen, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const V3_POOL = new Interface([
    'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
    'event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)',
]);
const ACTOR = new Wallet(ethers.id('realpath.AUD-ANTIRUG-019.lp-actor'));
/** Owner A: a contract that holds its position directly on the pool. */
const OWNER_A = labelAddress('AUD-ANTIRUG-019.direct-lp');
/** Owner B: the NonfungiblePositionManager (ETH Uniswap V3). */
const OWNER_B = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const RANGE_A: [number, number] = [-887220, 887220];
const RANGE_B: [number, number] = [-600, 600];
const SLOT_MS = 12_000;
/** Plan 24-19 Task 8 (AUD-ANTIRUG-020): the grace bound from the first Burn, 3 x the 5-block grace. */
const BOUND_BLOCKS = 15;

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

/** A real Burn or Collect on the pool, from another actor's transaction, mined in its own block. */
async function poolEvent(sc: Scenario<'v3'>, kind: 'Burn' | 'Collect', owner: string, [lo, hi]: [number, number]): Promise<number> {
    const { node } = sc;
    const raw = await ACTOR.signTransaction({
        chainId: 1,
        nonce: node.minedCount(ACTOR.address),
        to: owner,
        value: 0n,
        gasLimit: 200_000n,
        type: 2,
        maxFeePerGas: 100_000_000_000n,
        maxPriorityFeePerGas: 1_000_000_000n,
    });
    const hash = node.addForeignTransaction(raw);
    const ev =
        kind === 'Burn'
            ? V3_POOL.encodeEventLog('Burn', [owner, lo, hi, 10n ** 18n, 10n ** 18n, 10n ** 15n])
            : V3_POOL.encodeEventLog('Collect', [owner, owner, lo, hi, 10n ** 15n, 10n ** 12n]);
    return node.mine({ include: [hash], logs: [{ address: sc.pair, topics: ev.topics, data: ev.data, transactionHash: hash }] });
}

/** One empty block after one 12 s slot (the bot's HTTP provider polls every 4 s). */
async function nextBlock(sc: Scenario): Promise<number> {
    await stepFor(SLOT_MS);
    return sc.node.mine();
}

/** The pool after a 99.9 percent pro-rata liquidity pull: reserves and active liquidity. */
function drain(sc: Scenario<'v3'>, baselineLiquidity: bigint): void {
    sc.reserves.weth /= 1_000n;
    sc.reserves.token /= 1_000n;
    sc.node.setRead(sc.pair, 'liquidity()', encodeResult(['uint128'], [baselineLiquidity / 1_000n]));
}

/** The destinations of every dry-run anti-rug dispatch since `from`, lower-case. */
function dispatchedFor(from: number): string[] {
    return opEntries('antirug.dry-run.would-have-sold', from).map((e) =>
        ((e.signals as { destination?: string } | undefined)?.destination ?? '').toLowerCase(),
    );
}

/** A V3 position bought and armed; returns the baseline liquidity the bot snapshotted. */
async function armedV3(): Promise<{ sc: Scenario<'v3'>; baselineLiquidity: bigint }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { STOP_LOSS_PCT: '99' } });
    sc.node.setBalance(ACTOR.address, ethers.parseEther('5'));
    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    const position = sc.graph.registry.getRegisteredPositions('eth').find((p) => p.tokenAddress.toLowerCase() === sc.token.toLowerCase());
    expect(position?.poolType).toBe('v3');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(false);
    expect(sc.ctx.chain.antiRug.confirmBlocks).toBe(1);
    const wethIs0 = sc.weth.toLowerCase() < sc.token.toLowerCase();
    const [r0, r1] = wethIs0 ? [sc.reserves.weth, sc.reserves.token] : [sc.reserves.token, sc.reserves.weth];
    return { sc, baselineLiquidity: isqrt(r0 * r1) };
}

describe('AUD-ANTIRUG-019 / AUD-ANTIRUG-020: V3 pending-Burn bookkeeping', () => {
    it(
        'unrelated-collect-consumes-pending-burn: a Collect of another position deletes the pending Burn of a 99.9 percent rug, which is then never evaluated as its own event',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, baselineLiquidity } = await armedV3();
            const fromLog = recordedLogs().length;
            drain(sc, baselineLiquidity);
            const burnBlock = await poolEvent(sc, 'Burn', OWNER_A, RANGE_A);
            await stepFor(SLOT_MS);
            const collectBlock = await poolEvent(sc, 'Collect', OWNER_B, RANGE_B);
            // Ten blocks from A's Burn: past its grace timeout (5) and its confirm block (1), with margin.
            while (sc.node.head < burnBlock + 10) await nextBlock(sc);
            await stepFor(SLOT_MS);
            const destinations = dispatchedFor(fromLog);
            // Reachability: the detector saw A's Burn and held it.
            expect(opEntries('antirug.v3-burn-grace-window', fromLog).map((e) => e.burnBlock)).toContain(burnBlock);

            // closes-finding: AUD-ANTIRUG-019
            fixedBug(ctx, 'AUD-ANTIRUG-019', {
                claim: 'unrelated-collect-consumes-pending-burn',
                correct: { burnOfOwnerAEvaluated: true },
                actual: { burnOfOwnerAEvaluated: destinations.includes(OWNER_A.toLowerCase()) },
            });
            // Details: B's Collect did not pair with A's Burn (it is logged as unpaired, naming A's
            // pending Burn block), and both events were evaluated, each as its own.
            expect(opEntries('antirug.v3-burn-collect-paired', fromLog)).toEqual([]);
            expect(opEntries('antirug.v3-collect-unpaired', fromLog)).toEqual([expect.objectContaining({ collectBlock, pendingBurnBlocks: [burnBlock] })]);
            expect([...destinations].sort()).toEqual([OWNER_A.toLowerCase(), OWNER_B.toLowerCase()].sort());
        },
    );

    it(
        'matching-collect-pairs-with-its-burn: a Collect of the SAME position (owner and tick range) consumes the pending Burn; a Collect of the same owner on another range does not',
        { timeout: 60_000 },
        async () => {
            const { sc, baselineLiquidity } = await armedV3();
            const fromLog = recordedLogs().length;
            drain(sc, baselineLiquidity);
            const burnBlock = await poolEvent(sc, 'Burn', OWNER_A, RANGE_A);
            await stepFor(SLOT_MS);
            // Same owner, another range: another position, so it does not pair.
            const otherRangeBlock = await poolEvent(sc, 'Collect', OWNER_A, RANGE_B);
            await stepFor(SLOT_MS);
            const collectBlock = await poolEvent(sc, 'Collect', OWNER_A, RANGE_A);
            while (sc.node.head < burnBlock + 10) await nextBlock(sc);
            await stepFor(SLOT_MS);
            expect(opEntries('antirug.v3-collect-unpaired', fromLog)).toEqual([
                expect.objectContaining({ collectBlock: otherRangeBlock, pendingBurnBlocks: [burnBlock] }),
            ]);
            expect(opEntries('antirug.v3-burn-collect-paired', fromLog)).toEqual([expect.objectContaining({ burnBlock, collectBlock })]);
            // Nothing is left pending after the matching Collect, and every dispatch names owner A.
            expect(sc.graph.detector._getPendingV3BurnForTesting(sc.pair)).toBeUndefined();
            const destinations = dispatchedFor(fromLog);
            expect(destinations.length).toBeGreaterThan(0);
            expect(destinations.every((d) => d === OWNER_A.toLowerCase())).toBe(true);
        },
    );

    it(
        'repeated-burns-extend-grace: Burns of one owner every 3 blocks keep restarting the 5-block grace window, so nothing is evaluated while they continue',
        { timeout: 60_000 },
        async (ctx) => {
            const { sc, baselineLiquidity } = await armedV3();
            const fromLog = recordedLogs().length;
            drain(sc, baselineLiquidity);
            const firstBurn = await poolEvent(sc, 'Burn', OWNER_A, RANGE_A);
            // A Burn every 3 blocks, past the bound and beyond (to block firstBurn + 18): the bound is
            // 15 blocks from the first Burn (3 x the 5-block grace), then 1 confirm block, then margin.
            const burns = [firstBurn];
            while (sc.node.head < firstBurn + BOUND_BLOCKS + 3) {
                if (sc.node.head - must(burns[burns.length - 1], 'burns[burns.length - 1]') >= 2) {
                    await stepFor(SLOT_MS);
                    burns.push(await poolEvent(sc, 'Burn', OWNER_A, RANGE_A));
                } else await nextBlock(sc);
            }
            await stepFor(SLOT_MS);
            const withinBound = dispatchedFor(fromLog).filter((d) => d === OWNER_A.toLowerCase()).length;
            expect(burns.length).toBeGreaterThanOrEqual(6);
            const held = opEntries('antirug.v3-burn-grace-window', fromLog);
            expect(held.map((e) => e.burnBlock)).toEqual(burns);

            // closes-finding: AUD-ANTIRUG-020
            fixedBug(ctx, 'AUD-ANTIRUG-020', {
                claim: 'repeated-burns-extend-grace',
                correct: { evaluatedWithinBoundOfFirstBurn: true },
                actual: { evaluatedWithinBoundOfFirstBurn: withinBound > 0 },
            });
            // Details: every Burn held while the first was pending names the first Burn's block, and none
            // of their timeouts passes first Burn + 15; the last one before the bound is capped at it.
            const fromFirst = held.filter((e) => e.firstBurnBlock === firstBurn);
            expect(fromFirst.length).toBeGreaterThanOrEqual(5);
            expect(fromFirst.every((e) => Number(e.timeoutBlock) <= firstBurn + BOUND_BLOCKS && e.boundBlock === firstBurn + BOUND_BLOCKS)).toBe(true);
            expect(Math.max(...fromFirst.map((e) => Number(e.timeoutBlock)))).toBe(firstBurn + BOUND_BLOCKS);
        },
    );

    it(
        'single-burn-grace-unchanged: one Burn with no Collect is still evaluated at its own 5-block grace timeout, not held to the bound',
        { timeout: 60_000 },
        async () => {
            const { sc, baselineLiquidity } = await armedV3();
            const fromLog = recordedLogs().length;
            drain(sc, baselineLiquidity);
            const burnBlock = await poolEvent(sc, 'Burn', OWNER_A, RANGE_A);
            // Grace 5 + confirm 1, plus one block of margin: dispatched for A, well before the bound.
            while (sc.node.head < burnBlock + 7) await nextBlock(sc);
            await stepFor(SLOT_MS);
            expect(opEntries('antirug.v3-burn-grace-window', fromLog)).toEqual([
                expect.objectContaining({ burnBlock, firstBurnBlock: burnBlock, timeoutBlock: burnBlock + 5, boundBlock: burnBlock + BOUND_BLOCKS }),
            ]);
            expect(dispatchedFor(fromLog)).toEqual([OWNER_A.toLowerCase()]);
        },
    );
});
