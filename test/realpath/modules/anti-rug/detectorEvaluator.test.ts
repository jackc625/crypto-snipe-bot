// test/realpath/modules/anti-rug/detectorEvaluator.test.ts
// Phase 28 plan 28-21 (TEST-06, D-07, D-08; AUD-TESTU-013): the anti-rug evaluator, evaluateRugSignals
// (src/anti-rug/signals/evaluate.ts with rules.ts and the confirm gate, confirmGate.ts), on the real path.
//
// What is tested: the verdict the real evaluator returns for a rug log on the bot's own registered position of a real
// snipe, with every read it makes answered by the fake chain (sc.node.setRead): on V2 the pair's totalSupply and
// getReserves against the stored LP baseline and the chain's real allowlist (signals 1 to 3, the allowlist
// short-circuit, the RPC error that makes the verdict unknown); on V3 the pool's liquidity, the wallet's token
// balance and the QuoterV2 quotes (the sell-impact signal 3, a quoter revert, no lock suppression), the Burn grace
// window that waits for a Collect or the grace-timeout block on the provider's real block events, and the confirm
// gate's dispatch on the anti-rug dry-run path. The logs are real ethers Log objects of the pair or pool's own
// encoded events; the evaluation is the direct call the subscription's dispatch makes (detector.ts exports it).
// Observed: the returned verdict and signals, log lines, the pending V3 Burn (read through
// _getPendingV3BurnForTesting, used unconditionally), the confirm gate scheduled and the dry-run dispatch.
//
// Rewritten from test/unit/anti-rug/detectorEvaluator.test.ts, which replaced ethers' Contract, the LP baseline, the
// database and the exit trigger with fakes. The routine exit poll of the held token is stopped in every case, so only
// the evaluator acts on the reads changed here. Merged and covered cases: 28-PRUNE-LIST.md.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Log, Wallet, ethers } from 'ethers';
import { encodeResult, revertReason } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const HELD_TIMEOUT_MS = 90_000;

const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)',
]);
const POOL = new Interface([
    'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
    'event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)',
]);
const QUOTE_EXACT_INPUT_SINGLE = 'quoteExactInputSingle((address,address,uint256,uint24,uint160))';
const DEAD = '0x000000000000000000000000000000000000dead';
const ATTACKER = new Wallet(ethers.id('realpath.28-21.detectorEvaluator.attacker')).address;

type Registered = ReturnType<Scenario['graph']['registry']['getRegisteredPositions']>[number];
type Evaluation = Awaited<ReturnType<Scenario['graph']['detector']['evaluateRugSignals']>>;

interface Armed {
    sc: Scenario;
    tradeId: number;
    bought: bigint;
    position: Registered;
}

/** A real snipe bought and armed; its routine exit poll stopped; the position the bot registered with anti-rug. */
async function armed(dexType: 'v2' | 'v3', overrides?: Record<string, string>): Promise<Armed> {
    const sc = await createScenario({ chain: 'eth', dexType, overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const position = must(
        sc.graph.registry.getRegisteredPositions('eth').find((p) => p.tradeId === pos.tradeId),
        'the position the bot registered with anti-rug',
    );
    return { sc, tradeId: pos.tradeId, bought: pos.bought, position };
}

/** The pair's LP supply and both reserves at the given percentages of the stored baseline. */
function setPair(a: Armed, pct: { supply: bigint; reserves: bigint }): void {
    const b = a.position.baseline;
    const supply = BigInt(must(b.v2LpTotalSupply, 'the baseline LP supply'));
    const r0 = BigInt(must(b.v2Token0Reserve, 'the baseline reserve0'));
    const r1 = BigInt(must(b.v2Token1Reserve, 'the baseline reserve1'));
    a.sc.node.setRead(a.sc.pair, 'totalSupply()', encodeResult(['uint256'], [(supply * pct.supply) / 100n]));
    a.sc.node.setRead(
        a.sc.pair,
        'getReserves()',
        encodeResult(['uint112', 'uint112', 'uint32'], [(r0 * pct.reserves) / 100n, (r1 * pct.reserves) / 100n, 1_700_000_000]),
    );
}

/** The pool's active liquidity at `pct` of the baseline, and a quoter whose sale of the held amount keeps `keepPct` of its value. */
function setPool(a: Armed, pct: bigint, keepPct: bigint): void {
    const liquidity = BigInt(must(a.position.baseline.v3ActiveLiquidity, 'the baseline liquidity'));
    a.sc.node.setRead(a.sc.pair, 'liquidity()', encodeResult(['uint128'], [(liquidity * pct) / 100n]));
    a.sc.node.setRead(quoterOf(a.sc), QUOTE_EXACT_INPUT_SINGLE, ({ args }) => {
        const amountIn = BigInt(String((args[0] as unknown[])[2]));
        const out = amountIn === a.bought ? (amountIn * keepPct) / 100n : amountIn;
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 0n, 0, 0n]);
    });
}

/** The QuoterV2 of a V3 scenario's DEX. */
function quoterOf(sc: Scenario): string {
    if (sc.dex.dexType !== 'v3') throw new Error('a V3 scenario is required');
    return sc.dex.quoterAddress;
}

/** A real ethers Log of the pair or pool's own encoded event at `blockNumber` (default: the head). */
function eventLog(sc: Scenario, ev: { topics: readonly string[]; data: string }, blockNumber = sc.node.head): Log {
    return new Log(
        {
            transactionHash: ethers.id(`realpath.28-21.log.${blockNumber}.${ev.data}`),
            blockHash: sc.node.blockHash(blockNumber),
            blockNumber,
            removed: false,
            address: sc.pair,
            data: ev.data,
            topics: ev.topics,
            index: 0,
            transactionIndex: 0,
        },
        sc.ctx.httpProvider,
    );
}

function v2Burn(sc: Scenario, to: string): Log {
    return eventLog(sc, PAIR.encodeEventLog('Burn', [ATTACKER, 10n ** 17n, 10n ** 20n, to]));
}

function v2Transfer(sc: Scenario, to: string): Log {
    return eventLog(sc, PAIR.encodeEventLog('Transfer', [ATTACKER, to, 10n ** 18n]));
}

const TICKS: [number, number] = [-887_220, 887_220];

function v3Event(sc: Scenario, name: 'Burn' | 'Collect', owner: string, blockNumber = sc.node.head): Log {
    const values = name === 'Burn' ? [owner, ...TICKS, 10n ** 18n, 10n ** 17n, 10n ** 17n] : [owner, ATTACKER, ...TICKS, 10n ** 17n, 10n ** 17n];
    return eventLog(sc, POOL.encodeEventLog(name, values), blockNumber);
}

async function evaluate(a: Armed, log: Log): Promise<Evaluation> {
    return stepUntil(a.sc.graph.detector.evaluateRugSignals(a.sc.ctx, a.position, log));
}

/** One empty block, then fake time for the provider's block poll and the handlers it runs. */
async function emptyBlock(sc: Scenario): Promise<void> {
    sc.node.mine({ include: [] });
    await stepFor(5_000, 50);
}

function signalsOf(e: Evaluation): Extract<Evaluation, { signals: unknown }>['signals'] {
    if (!('signals' in e)) throw new Error(`the evaluation carries no signals (verdict ${e.verdict})`);
    return e.signals;
}

function locker(sc: Scenario, list: 'allowlistV2' | 'allowlistV3'): { address: string; lockerName: string } {
    return must(
        sc.ctx.chain.antiRug[list].find((e) => e.address.toLowerCase() !== DEAD),
        `a locker on the eth ${list}`,
    );
}

describe('anti-rug evaluator (evaluateRugSignals) on the real path', () => {
    it(
        'V2: a Burn whose destination is an allowlisted locker is allowlisted with the locker name, whether signal 1 alone, signal 3 alone or all signals read tripped',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const lock = locker(a.sc, 'allowlistV2');
            const fromLog = recordedLogs().length;

            setPair(a, { supply: 40n, reserves: 90n });
            const signal1Only = await evaluate(a, v2Burn(a.sc, lock.address));
            setPair(a, { supply: 70n, reserves: 40n });
            const signal3Only = await evaluate(a, v2Burn(a.sc, lock.address));
            setPair(a, { supply: 10n, reserves: 10n });
            const allTripped = await evaluate(a, v2Burn(a.sc, lock.address));

            for (const e of [signal1Only, signal3Only, allTripped]) {
                expect(e).toMatchObject({ verdict: 'allowlisted', lockerName: lock.lockerName });
                expect(signalsOf(e).allowlistHit).toBe('safe');
            }
            expect(signalsOf(signal1Only).lpRemovedPct).toBeGreaterThan(50);
            expect(signalsOf(signal3Only).v2ReservePctBelow).toBeGreaterThan(50);
            expect(opEntries('antirug.allowlist-hit', fromLog)).toHaveLength(3);
            expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
        },
    );

    it('V2: a Burn and an LP Transfer to the dead address are allowlisted as the burn address', { timeout: HELD_TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        const dead = must(
            a.sc.ctx.chain.antiRug.allowlistV2.find((e) => e.address.toLowerCase() === DEAD),
            'the dead address on the eth allowlist',
        );
        setPair(a, { supply: 10n, reserves: 10n });

        const burn = await evaluate(a, v2Burn(a.sc, DEAD));
        const transfer = await evaluate(a, v2Transfer(a.sc, DEAD));

        expect(burn).toMatchObject({ verdict: 'allowlisted', lockerName: dead.lockerName });
        expect(transfer).toMatchObject({ verdict: 'allowlisted', lockerName: dead.lockerName });
    });

    it(
        'V2: a destination off the allowlist with fewer than three signals is safe (partial-signal): signal 2 alone, then signals 1 and 2',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            const fromLog = recordedLogs().length;

            setPair(a, { supply: 70n, reserves: 90n });
            const signal2Only = await evaluate(a, v2Burn(a.sc, ATTACKER));
            setPair(a, { supply: 40n, reserves: 90n });
            const signals12 = await evaluate(a, v2Burn(a.sc, ATTACKER));

            expect(signal2Only).toMatchObject({ verdict: 'safe', reason: 'partial-signal' });
            expect(signalsOf(signal2Only)).toMatchObject({ allowlistHit: 'unsafe' });
            expect(signalsOf(signal2Only).lpRemovedPct).toBeLessThan(50);
            expect(signals12).toMatchObject({ verdict: 'safe', reason: 'partial-signal' });
            expect(signalsOf(signals12).lpRemovedPct).toBeGreaterThan(50);
            expect(signalsOf(signals12).v2ReservePctBelow).toBeLessThan(50);
            expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
        },
    );

    it(
        'V2: all three signals tripped is unsafe (three-signal-trigger) with every signal field, and the confirm gate is scheduled',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v2');
            setPair(a, { supply: 20n, reserves: 30n });
            const fromLog = recordedLogs().length;

            const e = await evaluate(a, v2Burn(a.sc, ATTACKER));

            expect(e).toMatchObject({ verdict: 'unsafe', reason: 'three-signal-trigger' });
            const s = signalsOf(e);
            expect(s.lpRemovedPct).toBeCloseTo(80, 1);
            expect(s.v2ReservePctBelow).toBeCloseTo(70, 1);
            expect(s).toMatchObject({ allowlistHit: 'unsafe', destination: ATTACKER.toLowerCase(), sellSimSlippagePct: null });
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toEqual([expect.objectContaining({ tradeId: a.tradeId })]);
        },
    );

    it(
        'V2: with ETH_ANTIRUG_CONFIRM_BLOCKS=2 an unsafe verdict dispatches nothing at the next block and dispatches the exit at the confirm block when the re-read is still unsafe',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v2', { ETH_ANTIRUG_CONFIRM_BLOCKS: '2' });
            expect(a.sc.ctx.chain.antiRug.confirmBlocks).toBe(2);
            setPair(a, { supply: 10n, reserves: 10n });
            const fromLog = recordedLogs().length;
            const trigger = a.sc.node.head;

            expect((await evaluate(a, v2Burn(a.sc, ATTACKER))).verdict).toBe('unsafe');
            expect(opEntries('antirug.confirm-gate.scheduled', fromLog)).toEqual([
                expect.objectContaining({ tradeId: a.tradeId, triggerBlock: trigger, confirmBlock: trigger + 2 }),
            ]);

            await emptyBlock(a.sc);
            expect(opLogged('antirug.dry-run.would-have-sold', fromLog)).toBe(false);
            await emptyBlock(a.sc);
            await stepUntilTrue(() => opLogged('antirug.dry-run.would-have-sold', fromLog), { what: 'the dispatch at the confirm block', maxSteps: 2_000 });

            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([expect.objectContaining({ tradeId: a.tradeId, verdict: 'unsafe' })]);
            expect(opLogged('antirug.signal-detripped', fromLog)).toBe(false);
        },
    );

    it('V2: a getReserves read the node fails makes the verdict unknown with the read error, never safe', { timeout: HELD_TIMEOUT_MS }, async () => {
        const a = await armed('v2');
        setPair(a, { supply: 10n, reserves: 10n });
        const fault = a.sc.node.failNext('eth_call', { to: a.sc.pair, selector: 'getReserves()', error: { code: -32000, message: 'header not found' } });
        const fromLog = recordedLogs().length;

        const e = await evaluate(a, v2Burn(a.sc, ATTACKER));

        expect(fault.fired).toBe(1);
        expect(e.verdict).toBe('unknown');
        // ethers reports the failed eth_call as its CALL_EXCEPTION for the getReserves call (selector 0x0902f1ac).
        expect('reason' in e ? e.reason : '').toContain('CALL_EXCEPTION');
        expect('reason' in e ? e.reason : '').toContain(ethers.id('getReserves()').slice(0, 10));
        expect(opEntries('antirug.evaluator.v2-error', fromLog)).toEqual([expect.objectContaining({ tradeId: a.tradeId })]);
        expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
    });

    it(
        'V3: a Collect whose owner is an allowlisted V3 locker, with 80 percent of the liquidity gone and the held sale keeping 10 percent, is unsafe: not suppressed (no lock suppression on V3)',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const lock = locker(a.sc, 'allowlistV3');
            setPool(a, 20n, 10n);
            const fromLog = recordedLogs().length;

            const e = await evaluate(a, v3Event(a.sc, 'Collect', lock.address));

            expect(e).toMatchObject({ verdict: 'unsafe', reason: 'three-signal-trigger' });
            expect(signalsOf(e)).toMatchObject({ allowlistHit: 'unsafe', destination: lock.address.toLowerCase() });
            // 90 percent, to the basis point the evaluator's integer ratio rounds the held amount's quote to.
            expect(signalsOf(e).sellSimSlippagePct).toBeCloseTo(90, 1);
            expect(signalsOf(e).lpRemovedPct).toBeCloseTo(80, 1);
            expect(opEntries('antirug.v3.no-lock-suppression', fromLog)).toEqual([expect.objectContaining({ pool: a.sc.pair.toLowerCase() })]);
            expect(opEntries('antirug.allowlist-hit', fromLog)).toEqual([]);
        },
    );

    it('V3: a quoter that reverts trips signal 3 (fail-closed), so a Collect with the liquidity pulled is unsafe', { timeout: HELD_TIMEOUT_MS }, async () => {
        const a = await armed('v3');
        setPool(a, 20n, 100n);
        a.sc.node.setRead(quoterOf(a.sc), QUOTE_EXACT_INPUT_SINGLE, revertReason('insufficient liquidity'));
        const fromLog = recordedLogs().length;

        const e = await evaluate(a, v3Event(a.sc, 'Collect', ATTACKER));

        expect(e).toMatchObject({ verdict: 'unsafe', reason: 'three-signal-trigger' });
        expect(signalsOf(e).sellSimSlippagePct).toBe(100);
        expect(opEntries('antirug.v3-signal3.quoter-revert', fromLog)).toEqual([expect.objectContaining({ tradeId: a.tradeId })]);
    });

    it(
        'V3: a Burn by an allowlisted V3 locker with no Collect is held for the grace window; at the grace-timeout block the pool reads unsafe and the exit is dispatched',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const lock = locker(a.sc, 'allowlistV3');
            const fromLog = recordedLogs().length;
            const burnBlock = a.sc.node.head;

            const held = await evaluate(a, v3Event(a.sc, 'Burn', lock.address, burnBlock));
            expect(held).toMatchObject({ verdict: 'safe', reason: 'partial-signal' });
            expect(must(a.sc.graph.detector._getPendingV3BurnForTesting(a.sc.pair), 'the pending Burn').burnBlockNumber).toBe(burnBlock);
            expect(opEntries('antirug.v3-burn-grace-window', fromLog)).toEqual([expect.objectContaining({ burnBlock, timeoutBlock: burnBlock + 5 })]);

            setPool(a, 20n, 5n);
            for (let i = 0; i < 4; i++) await emptyBlock(a.sc);
            expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
            await emptyBlock(a.sc);
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the grace-timeout evaluation', maxSteps: 2_000 });
            expect(a.sc.graph.detector._getPendingV3BurnForTesting(a.sc.pair)).toBeUndefined();
            await emptyBlock(a.sc);
            await stepUntilTrue(() => opLogged('antirug.dry-run.would-have-sold', fromLog), { what: 'the dispatched exit', maxSteps: 2_000 });

            expect(opEntries('antirug.dry-run.would-have-sold', fromLog)).toEqual([expect.objectContaining({ tradeId: a.tradeId, verdict: 'unsafe' })]);
            expect(opEntries('antirug.allowlist-hit', fromLog)).toEqual([]);
        },
    );

    it(
        'V3: at the grace-timeout block of a Burn with no Collect, a held sale that still keeps 80 percent of its value is two signals of three: nothing is scheduled or dispatched',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const a = await armed('v3');
            const fromLog = recordedLogs().length;
            await evaluate(a, v3Event(a.sc, 'Burn', ATTACKER));
            setPool(a, 20n, 80n);
            const fromCall = a.sc.node.callLog.length;

            for (let i = 0; i < 5; i++) await emptyBlock(a.sc);
            await stepUntilTrue(() => a.sc.graph.detector._getPendingV3BurnForTesting(a.sc.pair) === undefined, { what: 'the grace timeout', maxSteps: 2_000 });
            await emptyBlock(a.sc);

            // The timeout re-read the pool, and the verdict was not unsafe.
            expect(a.sc.node.callLog.slice(fromCall).some((c) => c.method === 'eth_call' && c.to === a.sc.pair.toLowerCase())).toBe(true);
            expect(opLogged('antirug.confirm-gate.scheduled', fromLog)).toBe(false);
            expect(opLogged('antirug.dry-run.would-have-sold', fromLog)).toBe(false);
        },
    );

    it('V3: a second Burn of the same position within the grace window replaces the pending one (last wins)', { timeout: HELD_TIMEOUT_MS }, async () => {
        const a = await armed('v3');
        const burn1 = a.sc.node.head;
        const burn2 = burn1 + 1;

        await evaluate(a, v3Event(a.sc, 'Burn', ATTACKER, burn1));
        await evaluate(a, v3Event(a.sc, 'Burn', ATTACKER, burn2));

        const pending = must(a.sc.graph.detector._getPendingV3BurnForTesting(a.sc.pair), 'the pending Burn of the pool');
        expect(pending.burnBlockNumber).toBe(burn2);
        expect(pending.firstBurnBlockNumber).toBe(burn1);
    });
});
