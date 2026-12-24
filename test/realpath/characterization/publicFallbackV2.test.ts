// test/realpath/characterization/publicFallbackV2.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for executePublicFallbackSell
// (src/exit/publicFallbackV2.ts 35-334), the V2 public-mempool fallback sell, written before its break-up (27-30).
// Its only caller is fullSellLocked, so each test runs the real exit (exitEngine.executeFullSell) of a real ETH
// V2 position with no private attempt budget (MEV_SELL_FALLBACK_ATTEMPTS=0: the exit goes straight to the public
// fallback, as a routine exit whose private attempts all missed does) on the real-path harness, and asserts what
// today's fallback does: the approvals and the sell it signs and sends (public, to the node), its floor and
// requote, its refusals, its alerts and log ops.
//
// Branch lines pinned here (ids of src/exit/publicFallbackV2.ts at the 27-23 measurement): 66:12 (true arm), 121:79,
// 125:16, 125:42, 137:16 (implicit else), 151:27, 164:99, 167:84, 181:94, 200:8, 270:30, 300:76, 303:16; and, so
// the pin set stays this one file, every other arm and nested function of the span the rest of the suite reached
// (79, 101, 113, 137, 139, 199-201, 230, 232, 236, 242, 257). Not pinned (not-reachable candidates for the
// operator, see the 27-24 notes): 44:4 and 44:31 (the `onSent` default: the only caller, fullSellLocked, always
// passes markSellSigned; the class of the approved U5) and 66:12's implicit else (floorFromQuote and pctToBps throw
// FloorRefused only); and the approved 289:12.
//
// The takeover cases run in the world of fixtures/AUD-TX-036-takeover.ts (heldTAndDeliberatePublic): a deliberate
// buy's public send held unmined and settling (the lender), T's routine exit queued behind it and promoted by an
// anti-rug exit of T (the real triggerAntiRugExit), so its fallback body holds the lent nonce (the taker).
//
// The token's allowance answer is staged per test: in place for the exit's own approval step (so the exit signs
// no approval of its own), then what the test needs once the fallback starts (op exit.fallback.public.submit),
// moved by every approval of the router the wallet mines from then on, as a real ERC-20's allowance is.
//
// The chain is driven as ETH runs: one block per 12 s slot, holding the wallet's waiting public transactions
// (driveSlots). A fee refusal is the chain's own: a block whose base fee is above the sell leg's total gas-price
// ceiling, mined before the exit starts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a failed estimate, a reverting quote) and the chain's own fee market.

import { describe, expect, it } from 'vitest';
import { Interface, MaxUint256, getAddress } from 'ethers';
import { encodeResult, REVERT_EMPTY, revertReason } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, sellsSubmitted } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { dispatchEthAntiRug, dispatchExit, driveEth, heldTAndDeliberatePublic, type DeliberateWorld } from '../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;

/** A real ETH V2 position, bought and armed, with no private attempt budget; its exit poll stopped so only the test sells. */
async function armed(overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_SELL_FALLBACK_ATTEMPTS: '0', ...overrides } });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    // The token's approve and the router's fee-on-transfer sell answer an eth_call as a real ERC-20 and router do
    // (a takeover transaction is simulated before it is sent).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    sc.node.setRead(sc.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', '0x');
    return { sc, pos };
}

/**
 * The staged allowance answer: MaxUint256 until the fallback starts (after `fromLog`), then `atFallback`, replaced by
 * the amount of each approval of the router the wallet mines from `fromSubmit` on. Returns the current answer.
 */
function stagedAllowance(sc: Scenario<'v2'>, fromLog: number, fromSubmit: number, atFallback: bigint): () => bigint {
    const router = getAddress(sc.dex.routerAddress);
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

/** The router's quote on the scenario reserves, a revert while `dead()` holds, or 1 wei out while `dust()` holds. */
function sellQuote(sc: Scenario<'v2'>, dead: () => boolean, dust: () => boolean = () => false): void {
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        if (dead()) return REVERT_EMPTY;
        const amountIn = args[0] as bigint;
        const path = (args[1] as string[]).map((a) => a.toLowerCase());
        const selling = path[0] === sc.token.toLowerCase();
        const out =
            selling && dust()
                ? 1n
                : selling
                  ? v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth)
                  : v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token);
        return encodeResult(['uint256[]'], [[amountIn, out]]);
    });
}

/** The wallet's public transactions the node holds as accepted (sent, not mined). */
function pendingPublic(sc: Scenario): number {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.status === 'accepted' && s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w).length;
}

/** Start the real executeFullSell; `result()` is its answer once settled. */
function startSell(
    sc: Scenario,
    pos: HeldPosition,
    reason: 'stop-loss' | 'anti-rug' = 'stop-loss',
): { done: () => boolean; result: () => boolean | 'threw'; promise: Promise<boolean> } {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    const promise = sc.graph.exitEngine.executeFullSell(
        sc.ctx,
        sc.dex,
        sc.token,
        null,
        reason,
        { kind: 'trade', tradeId: pos.tradeId },
        `characterization ${reason}`,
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

/**
 * Drive the chain as ETH runs: each 12 s slot, one block holding the wallet's waiting public transactions, the
 * newest per nonce (a same-nonce replacement at a higher fee replaces the one before it in the pool).
 */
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

/**
 * The takeover world (fixtures/AUD-TX-036-takeover.ts heldTAndDeliberatePublic): T (the scenario's ETH V2 token)
 * held and armed with no private attempt budget, and a deliberate buy of a second token B up to its public send,
 * held unmined and settling (the wallet's next nonce, the lender). T's approve and fee-on-transfer sell answer an
 * eth_call as a real ERC-20 and router do (a takeover transaction is simulated before it is sent).
 */
async function takerWorld(): Promise<DeliberateWorld> {
    const w = await heldTAndDeliberatePublic({ MEV_SELL_FALLBACK_ATTEMPTS: '0' });
    w.sc.graph.exitManager.clearAllTimersForToken(w.sc.chain, w.sc.token);
    w.sc.node.setRead(w.sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    // The router refuses the private sell at its simulation (the private builder signs a 60 s deadline, the public
    // fallback 600 s: fixtures/AUD-TX-036-takeover.ts routineFallbackOfU), so the exit's private attempt signs
    // nothing and the exit goes to its public fallback.
    w.sc.node.setRead(w.sc.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', ({ args }) =>
        (args[4] as bigint) <= BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x',
    );
    return w;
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

describe('executePublicFallbackSell characterization (src/exit/publicFallbackV2.ts 35-334)', () => {
    it(
        'pins 113:8 (true arm), 137:16 (implicit else), 101:8 (both arms) and 199-201: a zero allowance at the fallback is approved directly (public), the floor is taken again, the sell is sent public and mined; one fallback alert',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(true);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit).map((a) => [a.spender, a.amount, a.route])).toEqual([
                [getAddress(sc.dex.routerAddress), pos.bought, 'public'],
            ]);
            expect(opEntries('approval.direct', fromLog)).toEqual([]);
            expect(opEntries('exit.fallback.public.requoted', fromLog)).toHaveLength(1);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit);
            expect(sells.map((s) => [s.route, s.call, s.amountIn])).toEqual([['public', 'swapExactTokensForETHSupportingFeeOnTransferTokens', pos.bought]]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(fallbackAlerts(fromAlert)).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 137:16 and 139:24 (true arms): a short non-zero allowance whose direct approval estimates is approved alone (no reset)',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(true);
            expect(opEntries('approval.direct', fromLog).map((e) => e.current)).toEqual([(pos.bought / 3n).toString()]);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit).map((a) => a.amount)).toEqual([pos.bought]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        'pins 151:27 (the else: reset first): a short non-zero allowance whose direct approval cannot be estimated is reset to 0 first (sent and settled), then approved; then the sell',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            const estimate = sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(estimate.fired).toBe(1);
            expect(sell.result()).toBe(true);
            expect(opEntries('approval.reset-first', fromLog).map((e) => e.estimate)).toEqual(['revert']);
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
        'pins 200:8 (true arm): the floor taken again after the approval settled has no quote: the sell is not sent (no floor), the position stays held',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const allowance = stagedAllowance(sc, fromLog, fromSubmit, 0n);
            sellQuote(sc, () => opLogged('exit.fallback.public.submit', fromLog) && allowance() > 0n);
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            expect(opEntries('exit.sell.no-floor', fromLog).map((e) => e.stage)).toEqual(['v2-public-fallback-requote']);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toHaveLength(1);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(
                opEntries('exit.nonclosing.counted', fromLog)
                    .concat(opEntries('exit.failed.held', fromLog))
                    .map((e) => e.why),
            ).toContain('v2-fallback-no-floor');
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it('pins 79:8 (true arm): the fallback floor has no quote: nothing is signed (no floor)', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        stagedAllowance(sc, fromLog, fromSubmit, 0n);
        sellQuote(sc, () => opLogged('exit.full.submitted', fromLog));
        const sell = startSell(sc, pos);
        expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
        expect(opEntries('exit.sell.no-floor', fromLog).map((e) => e.stage)).toEqual(['v2-public-fallback']);
        expect(sc.node.submitted.length).toBe(fromSubmit);
    });

    it(
        "pins 164:99 (the zero approval fee read's alert): over the leg's gas-price ceiling the reset to 0 is not sent (alerted); nothing is sent and the exit fails",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            feeSpike(sc);
            const sell = startSell(sc, pos);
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
        "pins 181:94 (the approval fee read's alert): over the leg's gas-price ceiling the approval is not sent (alerted); nothing is sent",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            feeSpike(sc);
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            // The private leg's own fee read refused first (no private attempt); then the fallback's, here.
            expect(opsAfter('mev.fee.total-ceiling', 'exit.fallback.public.submit', fromLog)).toBe(1);
            expect(ceilingAlerts(fromAlert).length).toBeGreaterThanOrEqual(2);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
        },
    );

    it(
        "pins 270:30 (the sell fee read's alert): with the allowance in place, over the leg's gas-price ceiling the fallback sell is not sent (alerted)",
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const fromAlert = recordedAlerts().length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            feeSpike(sc);
            const sell = startSell(sc, pos);
            await driveSlots(sc, sell.done, 'the stop-loss exit ending');
            expect(sell.result()).toBe(false);
            // The private leg's own fee read refused first (no private attempt); then the fallback's, here.
            expect(opsAfter('mev.fee.total-ceiling', 'exit.fallback.public.submit', fromLog)).toBe(1);
            expect(ceilingAlerts(fromAlert).length).toBeGreaterThanOrEqual(2);
            expect(after(sc, sellsSubmitted(sc), fromSubmit)).toEqual([]);
        },
    );
    it('pins 66:12 (true arm): a fallback quote of 1 wei gives a floor that rounds to 0 (FloorRefused): nothing is signed', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        stagedAllowance(sc, fromLog, fromSubmit, 0n);
        sellQuote(
            sc,
            () => false,
            () => opLogged('exit.full.submitted', fromLog),
        );
        const sell = startSell(sc, pos);
        expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
        expect(opEntries('exit.sell.no-floor', fromLog).map((e) => [e.stage, e.cause])).toEqual([
            ['v2-public-fallback', 'no floor: quote 1 less 500 bps rounds down to 0'],
        ]);
        expect(sc.node.submitted.length).toBe(fromSubmit);
    });

    it(
        'pins 121:79 (buildApprove, as the rebuild), 230:16 and 232:12 (true arm): an anti-rug exit of the same token upgrades the routine fallback while its approval settles: the approval is taken over by its anti-rug rebuild, and the sell is floored at the anti-rug slippage',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, pos);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback approval sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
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
        'pins 167:84 (buildZero, as the rebuild): an anti-rug exit of the same token upgrades the routine fallback while its reset to 0 settles: the reset is taken over by its rebuild',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, pos.bought / 3n);
            sc.node.failNext('eth_estimateGas', { to: sc.token, after: () => opLogged('exit.fallback.public.submit', fromLog) });
            const sell = startSell(sc, pos);
            await stepUntilTrue(() => after(sc, approvalsSubmitted(sc), fromSubmit).length === 1, { what: 'the reset to 0 sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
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
        'pins 300:76 (rebuildAntiRug) and 303:16 (false arm): an anti-rug exit of the same token upgrades the routine fallback while its sell settles: the sell is taken over by a rebuild at the anti-rug floor of the balance still held',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            const sell = startSell(sc, pos);
            await stepUntilTrue(() => after(sc, sellsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback sell sent', stepMs: 50 });
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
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
        'pins 303:16 (true arm): the upgraded rebuild has no quote for its floor: it throws (no usable floor), no takeover is sent and the exit fails; its stuck sell still mines and the per-block attempt re-check records it (the position closed)',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await armed({ ETH_ANTIRUG_LIVE_EXECUTE: 'true' });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            let dead = false;
            sellQuote(sc, () => dead);
            const sell = startSell(sc, pos);
            await stepUntilTrue(() => after(sc, sellsSubmitted(sc), fromSubmit).length === 1, { what: 'the fallback sell sent', stepMs: 50 });
            dead = true;
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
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
            ).toEqual(['the V2 fallback rebuild has no usable floor: the V2 quote of the held amount failed or was 0']);
            expect(sell.result()).toBe(false);
            expect(opLogged('exit.attempt.recovered-sell', fromLog)).toBe(true);
            expect(pendingPublic(sc)).toBe(0);
        },
    );
    it(
        "pins 125:16 and 125:42 (true arms): a promoted routine fallback whose approval body holds the grant of a settling deliberate buy's nonce takes that nonce over with its approval (the taker), then sells on the next nonce",
        { timeout: 240_000 },
        async () => {
            const w = await takerWorld();
            const { sc } = w;
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, 0n);
            const sell = startSell(sc, { tradeId: w.tradeId, bought: 0n });
            await stepFor(1_000, 50);
            const d = await dispatchEthAntiRug(w);
            await driveEth(sc, { forMs: 300_000, held: w.held, mode: 'land', until: () => sell.done() && d.settled() });
            expect(opLogged('nonce.lock.promoted', fromLog)).toBe(true);
            const approvals = after(sc, approvalsSubmitted(sc), fromSubmit);
            expect(approvals.map((a) => [a.nonce, a.route, a.spender])).toEqual([[w.stuckNonce, 'public', getAddress(sc.dex.routerAddress)]]);
            expect(sc.node.isMined(must(approvals[0], 'approvals[0]').hash)).toBe(true);
            expect(sc.node.isMined(w.publicSend.hash)).toBe(false);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([w.stuckNonce + 1]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        "pins 236:12, 242:33 and 257:16 (true arms): with the allowance in place, the promoted routine fallback's sell body holds the grant and takes the settling deliberate buy's nonce over with its sell (mined on the lent nonce)",
        { timeout: 240_000 },
        async () => {
            const w = await takerWorld();
            const { sc } = w;
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            const sell = startSell(sc, { tradeId: w.tradeId, bought: 0n });
            await stepFor(1_000, 50);
            const d = await dispatchEthAntiRug(w);
            await driveEth(sc, { forMs: 300_000, held: w.held, mode: 'land', until: () => sell.done() && d.settled() });
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([w.stuckNonce]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sc.node.isMined(w.publicSend.hash)).toBe(false);
            expect(opEntries('exit.fallback.public.mined', fromLog).map((e) => e.txHash)).toEqual([must(sells[0], 'sells[0]').hash]);
            expect(after(sc, approvalsSubmitted(sc), fromSubmit)).toEqual([]);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
    it(
        "pins 257:16 (implicit else): the settling deliberate buy mines after the lend and before the promoted fallback's sell signs as its taker: the lost race is settled and the sell is signed on the next nonce at the normal bid",
        { timeout: 240_000 },
        async () => {
            const w = await takerWorld();
            const { sc } = w;
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            stagedAllowance(sc, fromLog, fromSubmit, MaxUint256);
            // The taker's own read of the wallet nonce (sendAsTakeover, after the sell body's grant was lent) is held
            // while the deliberate buy mines.
            const lentToSell = (): boolean => opsAfter('tx.takeover.lend', 'exit.fallback.public.submit', fromLog) > 0;
            const nonceRead = sc.node.hold('eth_getTransactionCount', { to: sc.wallet.address, after: lentToSell });
            const sell = startSell(sc, { tradeId: w.tradeId, bought: 0n });
            await stepFor(1_000, 50);
            const d = await dispatchEthAntiRug(w);
            let mined = false;
            await driveEth(sc, {
                forMs: 300_000,
                held: w.held,
                mode: 'land',
                until: () => {
                    if (!mined && nonceRead.parkedNow > 0) {
                        sc.node.mine({ include: [w.publicSend.hash] });
                        mined = true;
                        nonceRead.release();
                    }
                    return sell.done() && d.settled();
                },
            });
            expect(mined).toBe(true);
            expect(opEntries('tx.takeover.lost-race', fromLog).map((e) => [e.what, e.nonce])).toEqual([['sell', w.stuckNonce]]);
            const sells = after(sc, sellsSubmitted(sc), fromSubmit).filter((x) => x.route === 'public');
            expect(sells.map((x) => x.nonce)).toEqual([w.stuckNonce + 1]);
            expect(sc.node.isMined(must(sells[0], 'sells[0]').hash)).toBe(true);
            expect(sell.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
