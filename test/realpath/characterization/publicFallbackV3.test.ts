// test/realpath/characterization/publicFallbackV3.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for executePublicFallbackSellV3
// (src/exit/publicFallbackV3.ts 33-271), the V3 public-mempool fallback sell, written before its break-up (27-30).
// Its only caller is fullSellLocked, so each test runs the real exit (exitEngine.executeFullSell) of a real V3
// position with no private attempt budget (MEV_SELL_FALLBACK_ATTEMPTS=0: the exit goes straight to the public
// fallback, as a routine exit whose private attempts all missed does) on the real-path harness, and asserts what
// today's fallback does: the approvals and the sell (SwapRouter02 multicall) it signs and sends public, its floor
// and requote, its refusals, its alerts and log ops.
//
// Branch lines pinned here (ids of src/exit/publicFallbackV3.ts at the 27-23 measurement): 59:12 (true arm), 89:8,
// 102:4, 106:24, 108:79, 112:16, 112:20, 112:42, 117:16, 119:20, 132:99, 135:84, 149:94, 165:8, 203:16, 205:12,
// 220:16 (both arms), 230:30, 246:76, 249:16; and, so the pin set stays this one file, every other arm and nested
// function of the span the rest of the suite reached. Not pinned: 59:12's implicit else (a not-reachable candidate
// for the operator: floorFromQuote and pctToBps throw FloorRefused only) and the approved 240:12.
//
// Two worlds. Most cases: an ETH uniswap-v3 position, the chain driven in 12 s ETH slots (driveSlots), the token's
// allowance answer staged (in place for the exit's own approval step, then what the test needs once the fallback
// starts, moved by every approval of the SwapRouter the wallet mines), a fee refusal by a block whose base fee is
// above the sell leg's ceiling, and an anti-rug exit of the same token (the real triggerAntiRugExit) upgrading the
// routine fallback while its approval, its reset or its sell settles. The takeover cases: the BSC world of
// fixtures/AUD-TX-036-takeover.ts (heldT, heldU, routineFallbackOfU): a routine public fallback sell of a second
// token U held unmined and settling (the lender), T's routine exit queued behind it and promoted by an anti-rug
// exit of T, so its V3 fallback body holds the lent nonce (the taker).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a failed estimate, a reverting or 1-wei quote, a reverting simulation) and the chain's own fee market.

import { describe, expect, it } from 'vitest';
import { Interface, MaxUint256, getAddress } from 'ethers';
import { encodeResult, REVERT_EMPTY, revertReason } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, sellsSubmitted } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU, TAKEOVER_WINDOW_MS } from '../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
const ROUTER02 = new Interface(['function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)']);

/** A real ETH V3 position, bought and armed, with no private attempt budget; its exit poll stopped so only the test sells. */
async function armed(overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v3'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v3', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0', ...overrides } });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    // The token's approve answers an eth_call as a real ERC-20 does (a takeover approval is simulated before it is sent).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    return { sc, pos };
}

/**
 * The staged allowance answer: MaxUint256 until the fallback starts (after `fromLog`), then `atFallback`, replaced by
 * the amount of each approval of the SwapRouter the wallet mines from `fromSubmit` on. Returns the current answer.
 */
function stagedAllowance(sc: Scenario<'v3'>, fromLog: number, fromSubmit: number, atFallback: bigint): () => bigint {
    const router = getAddress(sc.dex.swapRouterAddress);
    const current = (): bigint => {
        if (!opLogged('exit.fallback.public.submit', fromLog)) return MaxUint256;
        let a = atFallback;
        for (const s of sc.node.submitted.slice(fromSubmit)) {
            if (s.status !== 'mined' || !s.tx.to || getAddress(s.tx.to) !== getAddress(sc.token) || s.tx.data.slice(0, 10) !== APPROVE) continue;
            const d = ERC20.decodeFunctionData('approve', s.tx.data);
            if (getAddress(d[0] as string) === router) a = d[1] as bigint;
        }
        return a;
    };
    sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [current()]));
    return current;
}

/** The QuoterV2 sell quote on the scenario reserves, a revert while `dead()` holds, or 1 wei out while `dust()` holds. */
function sellQuote(sc: Scenario<'v3'>, dead: () => boolean, dust: () => boolean = () => false): void {
    sc.node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        if (dead()) return REVERT_EMPTY;
        const amountIn = (args[0] as unknown as [string, string, bigint])[2];
        const out = dust() ? 1n : v3AmountOut(amountIn, sc.reserves.token, sc.reserves.weth, sc.feeTier ?? 3000);
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 1n << 96n, 1, 80_000n]);
    });
}

function pendingPublic(sc: Scenario): number {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.status === 'accepted' && s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w).length;
}

/** Start the real executeFullSell (stop-loss); `result()` is its answer once settled. */
function startSell(sc: Scenario, tradeId: number): { done: () => boolean; result: () => boolean | 'threw'; promise: Promise<boolean> } {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    const promise = sc.graph.exitEngine.executeFullSell(
        sc.ctx,
        sc.dex,
        sc.token,
        sc.feeTier,
        'stop-loss',
        { kind: 'trade', tradeId },
        'characterization stop-loss',
    );
    promise.then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
        },
    );
    return { done: () => settled, result: () => value, promise };
}

/** Drive the chain as ETH runs: each 12 s slot, one block of the wallet's waiting public transactions, the newest per nonce. */
async function driveSlots(sc: Scenario, until: () => boolean, what: string, maxSlots = 40): Promise<void> {
    const wallet = sc.wallet.address.toLowerCase();
    for (let i = 0; i < maxSlots && !until(); i++) {
        await stepFor(12_000, 50);
        const byNonce = new Map<number, string>();
        for (const s of sc.node.submitted)
            if (s.status === 'accepted' && s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet) byNonce.set(s.tx.nonce, s.hash);
        sc.node.mine({ include: [...byNonce.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]) });
    }
    if (!until()) throw new Error(`driveSlots: ${what} did not happen within ${maxSlots} slots`);
}

/** A block whose base fee (10 000 gwei) is above every leg's total gas-price ceiling. */
function feeSpike(sc: Scenario): void {
    sc.node.mine({ include: [], baseFeePerGas: 10_000_000_000_000n });
}

function ceilingAlerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes('NOT SENT*') && m.includes('total gas-price ceiling'));
}

/** How many `op` log lines came after the first `anchor` line since `fromLog`. */
function opsAfter(op: string, anchor: string, fromLog: number): number {
    const logs = recordedLogs().slice(fromLog);
    const at = logs.findIndex((l) => l.obj?.op === anchor);
    return at < 0 ? 0 : logs.slice(at + 1).filter((l) => l.obj?.op === op).length;
}

function after<T extends { hash: string }>(sc: Scenario, list: T[], fromSubmit: number): T[] {
    return list.filter((x) => sc.node.submitted.findIndex((s) => s.hash === x.hash) >= fromSubmit);
}

function fallbackAlerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes('[EXIT FALLBACK → PUBLIC]'));
}

/**
 * The BSC takeover world: T (the scenario's V3 token) held and armed, a second token U held, and U's routine public
 * fallback sell held unmined and settling (the wallet's next nonce, the lender). The SwapRouter refuses T's private
 * sell at its simulation (the private builder signs a 60 s multicall deadline, the public fallback 600 s), so a
 * promoted exit of T signs no private sell and goes to its public fallback.
 */
async function takerWorld(): Promise<{
    sc: Scenario<'v3'>;
    tTradeId: number;
    r: Awaited<ReturnType<typeof routineFallbackOfU>>;
}> {
    const { sc, tradeId: tTradeId } = await heldT('bsc');
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const { u, tradeId: uTradeId } = await heldU(sc);
    const r = await routineFallbackOfU(sc, u, uTradeId);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    sc.node.setRead(sc.dex.swapRouterAddress, 'multicall(uint256,bytes[])', ({ args }) =>
        (args[0] as bigint) <= BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('Too little received') : '0x',
    );
    return { sc, tTradeId, r };
}

/** The deadline of a SwapRouter02 multicall sell. */
function deadlineOf(sc: Scenario, hash: string): bigint {
    const s = must(
        sc.node.submitted.find((x) => x.hash === hash),
        'sc.node.submitted.find((x) => x.hash === hash)',
    );
    return ROUTER02.decodeFunctionData('multicall', s.tx.data)[0] as bigint;
}

describe('executePublicFallbackSellV3 characterization (src/exit/publicFallbackV3.ts 33-271)', () => {
    it(
        'pins 102:4 (true arm), 106:24, 117:16 (implicit else), 89:8 (true arm) and 164-178: a zero allowance at the fallback is approved directly (public), the floor is taken again, the multicall sell is sent public and mined; one fallback alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(true);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit).map((a) => [a.spender, a.amount, a.route])).toEqual([
                [getAddress(sc.dex.swapRouterAddress), pos.bought, 'public'],
            ]);
            expect(opEntries('exit.fallback.public.requoted', fromLog)).toHaveLength(1);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit);
            expect(sells.map((s) => [s.route, s.call, s.amountIn])).toEqual([['public', 'multicall/exactInputSingle', pos.bought]]);
            expect(deadlineOf(sc, must(sells[0], 'sells[0]').hash) > BigInt(Math.floor(Date.now() / 1000))).toBe(true);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(fallbackAlerts(fromAlert)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 117:16 (true arm) and 119:20 (implicit else): a short non-zero allowance whose direct approval estimates is approved alone (no reset)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(true);
            expect(opEntries('approval.reset-first', fromLog)).toEqual([]);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit).map((a) => a.amount)).toEqual([pos.bought]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 119:20 (true arm): a short non-zero allowance whose direct approval cannot be estimated is reset to 0 first (sent and settled), then approved; then the sell',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            const estimate = sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(estimate.fired).toBe(1);
            expect(sell.result()).toBe(true);
            expect(opEntries('approval.reset-first', fromLog).map((e) => [e.estimate, e.caller])).toEqual([['revert', 'exitEngine.publicFallbackV3']]);
            const approvals = after(sc, approvalsSubmitted(sc), fromSubmit);
            expect(approvals.map((a) => [a.amount, a.route])).toEqual([
                [0n, 'public'],
                [pos.bought, 'public'],
            ]);
            expect(approvals.every((a) => sc.node.isMined(a.hash))).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 165:8 (true arm): the floor taken again after the approval settled has no quote: the sell is not sent (no floor), the position stays held',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const allowance = stagedAllowance(sc, fromLog, fromSubmit, 0n);
            sellQuote(sc, () => opLogged('exit.fallback.public.submit', fromLog) && allowance() > 0n);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            expect(opEntries('exit.sell.no-floor', fromLog).map((e) => e.stage)).toEqual(['v3-public-fallback-requote']);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toHaveLength(1);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it('pins 59:12 (true arm): a fallback quote of 1 wei gives a floor that rounds to 0 (FloorRefused): nothing is signed', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        stagedAllowance(sc, fromLog, fromSubmit, 0n);
        sellQuote(
            sc,
            () => false,
            () => opLogged('exit.full.submitted', fromLog),
        );
        const sell = startSell(sc, pos.tradeId);
        expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
        expect(opEntries('exit.sell.no-floor', fromLog).map((e) => [e.stage, e.cause])).toEqual([
            ['v3-public-fallback', 'no floor: quote 1 less 500 bps rounds down to 0'],
        ]);
        expect(sc.node.submitted.length).toBe(fromSubmit);
    });

    it(
        "pins 132:99 (the zero approval fee read's alert): over the leg's gas-price ceiling the reset to 0 is not sent (alerted); nothing is sent",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            feeSpike(sc);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            expect(opLogged('approval.reset-first', fromLog)).toBe(true);
            // The private leg's own fee read refused first (no private attempt); then the fallback's, here.
            expect(opsAfter('mev.fee.total-ceiling', 'exit.fallback.public.submit', fromLog)).toBe(1);
            expect(ceilingAlerts(fromAlert).length).toBeGreaterThanOrEqual(2);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
        },
    );

    it(
        "pins 149:94 (the approval fee read's alert): over the leg's gas-price ceiling the approval is not sent (alerted); nothing is sent",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            feeSpike(sc);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            expect(opsAfter('mev.fee.total-ceiling', 'exit.fallback.public.submit', fromLog)).toBe(1);
            expect(ceilingAlerts(fromAlert).length).toBeGreaterThanOrEqual(2);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
        },
    );

    it(
        "pins 230:30 (the sell fee read's alert): with the allowance in place, over the leg's gas-price ceiling the fallback sell is not sent (alerted)",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            feeSpike(sc);
            const sell = startSell(sc, pos.tradeId);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            expect(opsAfter('mev.fee.total-ceiling', 'exit.fallback.public.submit', fromLog)).toBe(1);
            expect(ceilingAlerts(fromAlert).length).toBeGreaterThanOrEqual(2);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
        },
    );

    it(
        'pins 108:79 (buildApprove, as the rebuild), 203:16 and 205:12 (true arm): an anti-rug exit of the same token upgrades the routine fallback while its approval settles: the approval is taken over by its rebuild, and the sell is floored at the anti-rug slippage',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, pos.tradeId);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback approval sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, pos.tradeId);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 2, {
                what: 'the upgraded approval taking its own over',
                stepMs: 50,
            });
            await driveSlots(sc, () => sell.done() && d.settled(), 'the upgraded exit and the anti-rug dispatch ending');
            const approvals = after(sc, approvalsSubmitted(sc), fromSubmit);
            expect(must(approvals[0], 'approvals[0]').nonce).toBe(must(approvals[1], 'approvals[1]').nonce);
            expect(approvals.map((a) => a.amount)).toEqual([pos.bought, pos.bought]);
            expect(approvals.map((a) => sc.node.isMined(a.hash))).toEqual([false, true]);
            expect(opEntries('tx.takeover.upgraded-exit', fromLog).map((e) => e.what)).toEqual(['approval']);
            expect(opEntries('exit.fallback.public.upgraded', fromLog)).toHaveLength(1);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 135:84 (buildZero, as the rebuild): an anti-rug exit of the same token upgrades the routine fallback while its reset to 0 settles: the reset is taken over by its rebuild',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            const sell = startSell(sc, pos.tradeId);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 1, { what: 'the reset to 0 sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, pos.tradeId);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 2, {
                what: 'the upgraded reset taking its own over',
                stepMs: 50,
            });
            await driveSlots(sc, () => sell.done() && d.settled(), 'the upgraded exit and the anti-rug dispatch ending');
            const approvals = after(sc, approvalsSubmitted(sc), fromSubmit);
            expect(approvals.slice(0, 2).map((a) => a.amount)).toEqual([0n, 0n]);
            expect(must(approvals[0], 'approvals[0]').nonce).toBe(must(approvals[1], 'approvals[1]').nonce);
            expect(opEntries('tx.takeover.upgraded-exit', fromLog).map((e) => e.what)).toEqual(['approval']);
            expect(sell.result()).toBe(true);
        },
    );

    it(
        'pins 246:76 (rebuildAntiRug) and 249:16 (false arm): an anti-rug exit of the same token upgrades the routine fallback while its sell settles: the sell is taken over by a rebuild at the anti-rug floor of the balance still held',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            const sell = startSell(sc, pos.tradeId);
            await stepUntilTrue(() => after(sc, sellsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback sell sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, pos.tradeId);
            await stepUntilTrue(() => after(sc, sellsSubmitted(sc), fromSubmit).length === 2, { what: 'the upgraded sell taking its own over', stepMs: 50 });
            await driveSlots(sc, () => sell.done() && d.settled(), 'the upgraded exit and the anti-rug dispatch ending');
            const sells = after(sc, sellsSubmitted(sc), fromSubmit);
            expect(must(sells[0], 'sells[0]').nonce).toBe(must(sells[1], 'sells[1]').nonce);
            expect(sells.map((x) => x.amountIn)).toEqual([pos.bought, pos.bought]);
            expect(must(sells[1], 'sells[1]').minOut < must(sells[0], 'sells[0]').minOut).toBe(true);
            expect(sells.map((x) => sc.node.isMined(x.hash))).toEqual([false, true]);
            expect(opEntries('tx.takeover.upgraded-exit', fromLog).map((e) => e.what)).toEqual(['sell']);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 249:16 (true arm): the upgraded rebuild has no quote for its floor: it throws, no takeover is sent and the exit fails; its stuck sell still mines and the per-block attempt re-check records it',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            let dead = false;
            sellQuote(sc, () => dead);
            const sell = startSell(sc, pos.tradeId);
            await stepUntilTrue(() => after(sc, sellsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback sell sent', stepMs: 50 });
            dead = true;
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, pos.tradeId);
            await driveSlots(sc, () => sell.done() && d.settled() && buyRow(sc)?.status === 'sold', 'the exits ending and the stuck sale recorded');
            const publicSells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(publicSells).toHaveLength(1);
            expect(sc.node.isMined(must(publicSells[0], 'publicSells[0]').hash)).toBe(true);
            expect(opEntries('tx.takeover.upgraded-exit', fromLog).map((e) => e.what)).toEqual(['sell']);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.obj?.op === 'exit.full.failed')
                    .map((l) => (l.obj?.err as Error | undefined)?.message),
            ).toEqual(['the V3 fallback rebuild has no usable quote for its floor']);
            expect(sell.result()).toBe(false);
            expect(opLogged('exit.attempt.recovered-sell', fromLog)).toBe(true);
            expect(pendingPublic(sc)).toBe(0);
        },
    );

    it(
        'pins 112:16, 112:20 and 112:42 (true arms) and 108:79 (as the takeover build): a promoted routine V3 fallback whose approval body holds the grant of a settling routine fallback sell of another token takes that nonce over with its approval (the taker), then sells on the next nonce',
        { timeout: 300_000 },
        async () => {
            const { sc, tTradeId, r } = await takerWorld();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, tTradeId);
            await driveWallet(sc, { forMs: 3_000, held: r.held });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => sell.done() && d.settled() && r.result() !== undefined });
            expect(opLogged('nonce.lock.promoted', fromLog)).toBe(true);
            const approvals = after(sc, approvalsSubmitted(sc), fromSubmit);
            expect(approvals.map((a) => [a.nonce, a.route, a.spender])).toEqual([[r.stuckNonce, 'public', getAddress(sc.dex.swapRouterAddress)]]);
            expect(sc.node.isMined(must(approvals[0], 'approvals[0]').hash)).toBe(true);
            expect(sc.node.isMined(r.fallback.hash)).toBe(false);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([r.stuckNonce + 1]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        "pins 220:16 (true arm): with the allowance in place, the promoted routine V3 fallback's sell body holds the grant and takes the settling sell's nonce over with its own sell (mined on the lent nonce)",
        { timeout: 300_000 },
        async () => {
            const { sc, tTradeId, r } = await takerWorld();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            const sell = startSell(sc, tTradeId);
            await driveWallet(sc, { forMs: 3_000, held: r.held });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => sell.done() && d.settled() && r.result() !== undefined });
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([r.stuckNonce]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sc.node.isMined(r.fallback.hash)).toBe(false);
            expect(opEntries('exit.fallback.public.mined', fromLog).map((e) => e.txHash)).toContain(must(sells[0], 'sells[0]').hash);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
    it(
        "pins 220:16 (implicit else): the settling sell mines after the lend and before the promoted V3 fallback's sell signs as its taker: the lost race is settled and the sell is signed on the next nonce at the normal bid",
        { timeout: 300_000 },
        async () => {
            const { sc, tTradeId, r } = await takerWorld();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            // The taker's own read of the wallet nonce (sendAsTakeover, after the sell body's grant was lent) is held
            // while the lender's sell mines.
            const lentToSell = (): boolean => opsAfter('tx.takeover.lend', 'exit.fallback.public.submit', fromLog) > 0;
            const nonceRead = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: lentToSell });
            const sell = startSell(sc, tTradeId);
            await driveWallet(sc, { forMs: 3_000, held: r.held });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            let mined = false;
            await driveWallet(sc, {
                forMs: TAKEOVER_WINDOW_MS,
                held: r.held,
                until: () => {
                    if (!mined && nonceRead.parkedNow > 0) {
                        sc.node.mine({ include: [r.fallback.hash] });
                        mined = true;
                        nonceRead.release();
                    }
                    return sell.done() && d.settled() && r.result() !== undefined;
                },
            });
            expect(mined).toBe(true);
            expect(opEntries('tx.takeover.lost-race', fromLog).map((e) => [e.what, e.nonce])).toEqual([['sell', r.stuckNonce]]);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([r.stuckNonce + 1]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
