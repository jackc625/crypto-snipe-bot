// test/realpath/modules/exit/failedExitBalanceTruth.test.ts
// Phase 28 plan 28-17 (TEST-06, D-07, D-08; AUD-TESTU-016): executeFullSell's failed exits and their balance truth
// (src/exit/fullSell.ts and its steps) on the real path. Rewritten from
// test/unit/exitEngine/failedExitBalanceTruth.test.ts, which faked ethers, the database, the exit manager, the nonce
// authority, the reconciliation, the receipt decoder, the tx manager, the settle helper and the anti-rug registry, and
// drove only the thrown-error path.
//
// AUD-TESTU-016: one case per false-returning branch of executeFullSell. Each case runs the real executeFullSell on
// a real ETH (or BSC) position, bought and armed by the running bot, whose exit poll the caller cleared first (as
// the anti-rug dispatch and the dashboard do), and asserts what the branch leaves behind: a position still held
// stays pending with its exit_state row (exit_failed_held and the count when the branch is a failed exit, untouched
// when it is not), its poll re-armed and its anti-rug registration kept; a position the balance shows closed is
// torn down. The branches, in the order of the cases:
//   executeFullSell: the sell lock held by another exit; an anti-rug exit whose upgrade of the in-flight exit was
//     cancelled; a queued exit whose position closed before it ran; routine retries paused;
//   fullSellLocked: an unknown DEX; no routine floor before signing; no floor after the exit-time approval;
//   guardOrFallback: private inclusion inconclusive; the V2 fallback with no floor; the V3 fallback with no floor;
//   closeAfterSell: a sale that left tokens;
//   exitAfterError: preempted by an anti-rug takeover; a dashboard sell stopped by name; a lock wait that ended
//     before a signature, and after one; a thrown error with the balance at or below dust (closed), above it
//     (held), and a balance re-read that fails (assumed held).
// The old file's cases are the routine-pause case, the anti-rug bypass of the pause, the thrown-error cases and
// the dust boundary (two cases, one per side). Its "failed anti-rug exit re-arms the poll and keeps anti-rug" case
// is merged into the thrown-error anti-rug case (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { MaxUint256 } from 'ethers';
import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY, encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, v2AmountOut, v3AmountOut, type Scenario } from '../../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, sellsSince, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, heldU, routineFallbackOfU } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../../helpers/must.ts';
import type { ExitStateData } from '../../../../src/exit/strategyMath.ts';

type Reason = 'trailing-stop' | 'stop-loss' | 'anti-rug' | 'operator-emergency';
const BALANCE_OF = '0x70a08231';

/** A real ETH snipe, bought and armed, its sell side installed; its exit poll cleared by the caller; the router allowance in place unless `approve`. */
async function armed<D extends 'v2' | 'v3' = 'v2'>(
    opts: { dexType?: D; overrides?: Record<string, string>; approve?: boolean } = {},
): Promise<{ sc: Scenario<D>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: opts.dexType ?? ('v2' as D), overrides: opts.overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    if (opts.approve !== true) sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return { sc, pos };
}

/** Start the real executeFullSell; `result()` is its answer once settled. */
function startSell(
    sc: Scenario,
    tradeId: number,
    reason: Reason,
    opts: { signal?: AbortSignal; feeTier?: number | null; monitor?: ExitStateData } = {},
): { done: () => boolean; result: () => boolean | 'threw' | undefined; promise: Promise<boolean> } {
    let value: boolean | 'threw' | undefined;
    const feeTier = opts.feeTier === undefined ? sc.feeTier : opts.feeTier;
    const promise = sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, feeTier, reason, { kind: 'trade', tradeId }, `balance truth ${reason}`, {
        ...(opts.signal === undefined ? {} : { signal: opts.signal }),
        ...(opts.monitor === undefined ? {} : { monitor: opts.monitor }),
    });
    promise.then(
        (v) => (value = v),
        () => (value = 'threw'),
    );
    return { done: () => value !== undefined, result: () => value, promise };
}

/** The wallet's token balance answer: `wallet()` for the bot's wallet, the pool reserve for the pair, 0 otherwise. */
function walletBalance(sc: Scenario, wallet: () => bigint): void {
    const w = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        return encodeResult(['uint256'], [who === w ? wallet() : 0n]);
    });
}

/** The stored price probe of the position (its monitor's price quote, which keeps answering so the poll can re-arm). */
function probeOf(sc: Scenario, tradeId: number): bigint {
    return BigInt(must(exitStateRow(sc, tradeId)?.probe_amount_raw, 'the stored price probe'));
}

/** The V2 router's sell quote on the scenario reserves; any quote but the price probe's reverts while `dead()` holds. */
function v2SellQuote(sc: Scenario<'v2'>, tradeId: number, dead: () => boolean): void {
    const probe = probeOf(sc, tradeId);
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        if (amountIn !== probe && dead()) return REVERT_EMPTY;
        return encodeResult(['uint256[]'], [[amountIn, v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth)]]);
    });
}

/** The V3 quoter's sell quote on the scenario reserves; any quote but the price probe's reverts while `dead()` holds. */
function v3SellQuote(sc: Scenario<'v3'>, tradeId: number, dead: () => boolean): void {
    const probe = probeOf(sc, tradeId);
    sc.node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', ({ args }) => {
        const amountIn = (args[0] as unknown as [string, string, bigint])[2];
        if (amountIn !== probe && dead()) return REVERT_EMPTY;
        return encodeResult(
            ['uint256', 'uint160', 'uint32', 'uint256'],
            [v3AmountOut(amountIn, sc.reserves.token, sc.reserves.weth, must(sc.feeTier, 'the V3 fee tier')), 1n << 96n, 1, 80_000n],
        );
    });
}

/** The wallet's balanceOf reads of the token that reached the node since call-log index `from`. */
function balanceReads(sc: Scenario, from: number): number {
    const token = sc.token.toLowerCase();
    return sc.node.callLog.slice(from).filter((c) => {
        if (c.method !== 'eth_call' || !Array.isArray(c.params)) return false;
        const call = c.params[0] as { to?: string; data?: string; input?: string } | undefined;
        return String(call?.to).toLowerCase() === token && String(call?.data ?? call?.input).startsWith(BALANCE_OF);
    }).length;
}

/** The position is still held: pending, its exit_state row as given, its poll re-armed and anti-rug kept. */
function expectHeld(sc: Scenario, p: { tradeId: number; token?: string }, status: { exit_status: string | null; exit_failure_count: number }): void {
    const token = p.token ?? sc.token;
    expect(sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(p.tradeId)).toEqual({ status: 'pending' });
    expect(exitStatusOf(sc, p.tradeId)).toEqual(status);
    expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, token)).toBe(true);
    expect(sc.graph.registry.getRegisteredPositions(sc.chain).map((r) => r.tradeId)).toContain(p.tradeId);
}

/** The position is closed and torn down: sold, no exit_state row, no poll, no anti-rug registration. */
function expectClosed(sc: Scenario, tradeId: number): void {
    expect(buyRow(sc)?.status).toBe('sold');
    expect(exitStatusOf(sc, tradeId)).toBeUndefined();
    expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
    expect(sc.graph.registry.getRegisteredPositions(sc.chain).map((r) => r.tradeId)).not.toContain(tradeId);
}

const NOT_FAILED = { exit_status: null, exit_failure_count: 0 };
const FAILED_ONCE = { exit_status: 'exit_failed_held', exit_failure_count: 1 };

function failedHeld(fromLog: number): unknown[] {
    return opEntries('exit.failed.held', fromLog).map((e) => [e.why, e.failureCount]);
}

function uncounted(fromLog: number): unknown[] {
    return opEntries('exit.nonclosing.uncounted', fromLog).map((e) => e.why);
}

describe('executeFullSell: every false-returning branch on the real path (AUD-TESTU-016)', () => {
    it('the sell lock held by another exit: false, nothing signed, the poll the routine caller cleared re-armed, no failure', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        const lock = must(sc.graph.exitManager.tryAcquireSellLock(sc.chain, sc.token, { holder: 'stop-loss' }), 'the other exit holding the sell lock');
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const sell = startSell(sc, pos.tradeId, 'trailing-stop');
        expect(await stepUntil(sell.promise, { maxSteps: 20_000 })).toBe(false);
        sc.graph.exitManager.releaseSellLock(sc.chain, sc.token);

        expect(lock).not.toBeNull();
        expect(opEntries('exit.sell-lock.held', fromLog).map((e) => e.holder)).toEqual(['stop-loss']);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expectHeld(sc, pos, NOT_FAILED);
    });

    it(
        'an anti-rug exit that upgraded the in-flight routine exit and gave up before the handoff: false; the routine exit keeps the position held, polled and registered',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            v2SellQuote(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
            const routine = startSell(sc, pos.tradeId, 'trailing-stop');
            await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length > 0, what: "the routine exit's first private attempt" });
            const gaveUp = new AbortController();
            const antiRug = startSell(sc, pos.tradeId, 'anti-rug', { signal: gaveUp.signal });
            await driveChain(sc, { mode: 'miss', until: () => opLogged('exit.antirug.upgraded-inflight', fromLog), what: 'the upgrade being requested' });
            gaveUp.abort();
            await driveChain(sc, { mode: 'miss', until: () => routine.done() && antiRug.done(), what: 'both exits ending' });

            expect(antiRug.result()).toBe(false);
            expect(routine.result()).toBe(false);
            expect(opLogged('exit.antirug.upgrade-cancelled', fromLog)).toBe(true);
            expect(sellsSince(sc, fromSubmit).filter((s) => s.route === 'public')).toEqual([]);
            expectHeld(sc, pos, FAILED_ONCE);
        },
    );

    it('a queued exit whose position closed before it ran: false, no balance read, nothing written', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        const { liveExitStates } = await import('../../../../src/exit/liveState.ts');
        const { positionKey } = await import('../../../../src/chain/positionRef.ts');
        const monitor = must(liveExitStates.get(positionKey({ kind: 'trade', tradeId: pos.tradeId })), "the position's live monitor state");
        // The position closes (the wallet holds none of it) before the exit that monitor queued runs.
        walletBalance(sc, () => 0n);
        expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss').promise, { maxSteps: 20_000 })).toBe(true);
        expectClosed(sc, pos.tradeId);

        const fromLog = recordedLogs().length;
        const fromCall = sc.node.callLog.length;
        const fromSubmit = sc.node.submitted.length;
        const queued = startSell(sc, pos.tradeId, 'stop-loss', { monitor });
        expect(await stepUntil(queued.promise, { maxSteps: 20_000 })).toBe(false);

        expect(opLogged('exit.queued.closed-skip', fromLog)).toBe(true);
        expect(balanceReads(sc, fromCall)).toBe(0);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expectClosed(sc, pos.tradeId);
    });

    /** A position whose routine retries are paused: one counted routine failure at EXIT_ROUTINE_MAX_FAILURES 1 (its first balance read fails). */
    async function paused(): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
        const { sc, pos } = await armed({ overrides: { EXIT_ROUTINE_MAX_FAILURES: '1' } });
        sc.node.failNext('eth_call', { selector: 'balanceOf(address)', to: sc.token, error: { code: -32000, message: 'header not found' } });
        expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss').promise, { maxSteps: 20_000 })).toBe(false);
        expect(sc.graph.exitEngine.isRoutinePaused(sc.chain, sc.token)).toBe(true);
        return { sc, pos };
    }

    it(
        'routine retries paused: a routine trigger returns false, signs nothing, keeps the poll armed and counts nothing more',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await paused();
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss').promise, { maxSteps: 20_000 })).toBe(false);

            expect(opLogged('exit.full.submitted', fromLog)).toBe(false);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expectHeld(sc, pos, FAILED_ONCE);
        },
    );

    it('with routine retries paused, an anti-rug exit still sells (it bypasses the pause)', { timeout: 120_000 }, async () => {
        const { sc, pos } = await paused();
        const fromSubmit = sc.node.submitted.length;
        const antiRug = startSell(sc, pos.tradeId, 'anti-rug');
        await driveChain(sc, { mode: 'land', until: antiRug.done, what: 'the anti-rug exit ending' });

        expect(antiRug.result()).toBe(true);
        expect(sellsSince(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash))).toHaveLength(1);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it('an unknown DEX (a V3 position with no fee tier): false, nothing signed, a counted failed exit, still held', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed({ dexType: 'v3' });
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss', { feeTier: null }).promise, { maxSteps: 20_000 })).toBe(false);

        expect(failedHeld(fromLog)).toEqual([['unknown-dex', 1]]);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expectHeld(sc, pos, FAILED_ONCE);
    });

    it('no routine floor before anything is signed: false, nothing signed, not a failed exit, still held', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        v2SellQuote(sc, pos.tradeId, () => true);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss').promise, { maxSteps: 20_000 })).toBe(false);

        expect(uncounted(fromLog)).toEqual(['no-floor']);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expectHeld(sc, pos, NOT_FAILED);
    });

    it('no floor after the exit-time approval: false, no sell signed, a counted failed exit, still held', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed({ approve: true });
        const fromSubmit = sc.node.submitted.length;
        const approveMined = (): boolean =>
            approvalsSubmitted(sc).some((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit && sc.node.isMined(a.hash));
        sc.node.setRead(sc.token, 'allowance(address,address)', () => encodeResult(['uint256'], [approveMined() ? MaxUint256 : 0n]));
        v2SellQuote(sc, pos.tradeId, approveMined);
        const fromLog = recordedLogs().length;
        const sell = startSell(sc, pos.tradeId, 'stop-loss');
        await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });

        expect(sell.result()).toBe(false);
        expect(approveMined()).toBe(true);
        expect(sellsSince(sc, fromSubmit)).toEqual([]);
        expect(failedHeld(fromLog)).toEqual([['no-floor', 1]]);
        expectHeld(sc, pos, FAILED_ONCE);
    });

    it(
        'private inclusion inconclusive (its nonce used, no receipt) with the position held: false, no fallback, a counted failed exit',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            // The sale mines but moves no token, and the node never shows its receipt.
            walletBalance(sc, () => pos.bought);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            let hidden: string | null = null;
            const sell = startSell(sc, pos.tradeId, 'stop-loss');
            await driveChain(sc, {
                mode: 'land',
                what: 'the stop-loss exit ending',
                until: () => {
                    const s = sellsSince(sc, fromSubmit).at(0);
                    if (s && hidden === null) {
                        hidden = s.hash;
                        sc.node.hideReceipt(s.hash, 100_000);
                    }
                    return sell.done();
                },
            });

            expect(sell.result()).toBe(false);
            expect(sellsSince(sc, fromSubmit).map((s) => s.route)).toEqual(['bundle']);
            expect(failedHeld(fromLog)).toEqual([['private-inconclusive', 1]]);
            expectHeld(sc, pos, FAILED_ONCE);
        },
    );

    it('the V2 public fallback with no floor after the private sells missed: false, nothing public, a counted failed exit', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        v2SellQuote(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        const sell = startSell(sc, pos.tradeId, 'stop-loss');
        await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the stop-loss exit ending' });

        expect(sell.result()).toBe(false);
        expect(sellsSince(sc, fromSubmit).every((s) => s.route === 'bundle' && !sc.node.isMined(s.hash))).toBe(true);
        expect(failedHeld(fromLog)).toEqual([['v2-fallback-no-floor', 1]]);
        expectHeld(sc, pos, FAILED_ONCE);
    });

    it('the V3 public fallback with no floor after the private sells missed: false, nothing public, a counted failed exit', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed({ dexType: 'v3' });
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        v3SellQuote(sc, pos.tradeId, () => opLogged('exit.private.not-landed', fromLog));
        const sell = startSell(sc, pos.tradeId, 'stop-loss');
        await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the V3 stop-loss exit ending' });

        expect(sell.result()).toBe(false);
        expect(sellsSince(sc, fromSubmit).every((s) => s.route === 'bundle' && !sc.node.isMined(s.hash))).toBe(true);
        expect(failedHeld(fromLog)).toEqual([['v3-fallback-no-floor', 1]]);
        expectHeld(sc, pos, FAILED_ONCE);
    });

    it('a sale that lands but leaves tokens: false, not a failed exit, still held', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        // The token moves only half of what the sale names.
        walletBalance(sc, () => (sellsSince(sc, fromSubmit).some((s) => sc.node.isMined(s.hash)) ? pos.bought / 2n : pos.bought));
        const sell = startSell(sc, pos.tradeId, 'stop-loss');
        await driveChain(sc, { mode: 'land', until: sell.done, what: 'the stop-loss exit ending' });

        expect(sell.result()).toBe(false);
        expect(sellsSince(sc, fromSubmit).filter((s) => sc.node.isMined(s.hash))).toHaveLength(1);
        expect(uncounted(fromLog)).toEqual(['still-held-after-sell']);
        expectHeld(sc, pos, NOT_FAILED);
    });

    it(
        'a routine public fallback an anti-rug exit of another position takes over: false, preempted, not a failed exit, still held',
        { timeout: 180_000 },
        async () => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const { u, tradeId: uTradeId } = await heldU(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, u.token);
            const r = await routineFallbackOfU(sc, u, uTradeId);
            await driveWallet(sc, { forMs: 6_000, held: r.held });
            const fromLog = recordedLogs().length;
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held: r.held, until: () => d.settled() && r.result() !== undefined });

            expect(r.result()).toBe(false);
            expect(
                opEntries('exit.nonclosing.uncounted', fromLog)
                    .filter((e) => String(e.token).toLowerCase() === u.token.toLowerCase())
                    .map((e) => e.why),
            ).toEqual(['preempted-by-antirug']);
            expectHeld(sc, { tradeId: uTradeId, token: u.token }, NOT_FAILED);
        },
    );

    it(
        'a dashboard sell stopped by name before signing (Emergency Sell All, no sell quote): false, not a failed exit, still held',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            // The allowance read (inside the approval wrap, after the first floor) ends the quotes.
            let pastFirstFloor = false;
            sc.node.setRead(sc.token, 'allowance(address,address)', () => {
                pastFirstFloor = true;
                return encodeResult(['uint256'], [MaxUint256]);
            });
            v2SellQuote(sc, pos.tradeId, () => pastFirstFloor);
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            expect(await stepUntil(startSell(sc, pos.tradeId, 'operator-emergency').promise, { maxSteps: 20_000 })).toBe(false);

            expect(opEntries('exit.dashboard-sell.stopped', fromLog).map((e) => [e.why, e.signedAny])).toEqual([['no-sell-quote', false]]);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expectHeld(sc, pos, NOT_FAILED);
        },
    );

    it('a wallet lock wait that ended before anything was signed (the caller gave up): false, not a failed exit, still held', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        const gaveUp = new AbortController();
        gaveUp.abort();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        expect(await stepUntil(startSell(sc, pos.tradeId, 'stop-loss', { signal: gaveUp.signal }).promise, { maxSteps: 20_000 })).toBe(false);

        expect(uncounted(fromLog)).toEqual(['lock-wait-ended']);
        expect(sc.node.submitted.length).toBe(fromSubmit);
        expectHeld(sc, pos, NOT_FAILED);
    });

    it(
        'a wallet lock wait that ended after the private sells were signed (the caller gave up while the fallback queued): false, a counted failed exit, still held',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            const gaveUp = new AbortController();
            const sell = startSell(sc, pos.tradeId, 'stop-loss', { signal: gaveUp.signal });
            await driveChain(sc, { mode: 'miss', until: () => sellsSince(sc, fromSubmit).length > 0, what: 'the first private attempt' });
            // A test op queues on the wallet lock behind the private sell and takes it when the private sell misses.
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            void withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' });
            await driveChain(sc, {
                mode: 'miss',
                until: () => nonceLockHolderOp(sc.chain, sc.wallet.address) === 'test.holder' && opLogged('exit.private.not-landed', fromLog),
                what: 'the test op holding the lock after the private sell missed',
            });
            await stepFor(5_000, 100);
            gaveUp.abort();
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the exit ending' });
            release();

            expect(sell.result()).toBe(false);
            expect(sellsSince(sc, fromSubmit).filter((s) => s.route === 'public')).toEqual([]);
            expect(failedHeld(fromLog)).toEqual([['lock-wait-ended', 1]]);
            expectHeld(sc, pos, FAILED_ONCE);
        },
    );

    it('a thrown exit (its first balance read fails) whose re-read balance is 0: false, a genuine close, torn down', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        walletBalance(sc, () => 0n);
        const fault = sc.node.failNext('eth_call', { selector: 'balanceOf(address)', to: sc.token, error: { code: -32000, message: 'header not found' } });
        const fromLog = recordedLogs().length;
        expect(await stepUntil(startSell(sc, pos.tradeId, 'anti-rug').promise, { maxSteps: 20_000 })).toBe(false);

        expect(fault.fired).toBe(1);
        expect(opLogged('exit.failed.but-closed', fromLog)).toBe(true);
        expectClosed(sc, pos.tradeId);
    });

    it(
        'a thrown anti-rug exit with the position still held: false, exit_failed_held counted, the poll re-armed and anti-rug kept',
        { timeout: 60_000 },
        async () => {
            const { sc, pos } = await armed();
            const fault = sc.node.failNext('eth_call', { selector: 'balanceOf(address)', to: sc.token, error: { code: -32000, message: 'header not found' } });
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            expect(await stepUntil(startSell(sc, pos.tradeId, 'anti-rug').promise, { maxSteps: 20_000 })).toBe(false);

            expect(fault.fired).toBe(1);
            expect(failedHeld(fromLog)).toEqual([['exit-error', 1]]);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expectHeld(sc, pos, FAILED_ONCE);
        },
    );

    it('a thrown exit whose balance re-read fails too: false, assumed held, a counted failed exit', { timeout: 60_000 }, async () => {
        const { sc, pos } = await armed();
        const fault = sc.node.failNext('eth_call', {
            selector: 'balanceOf(address)',
            to: sc.token,
            times: 2,
            error: { code: -32000, message: 'header not found' },
        });
        const fromLog = recordedLogs().length;
        expect(await stepUntil(startSell(sc, pos.tradeId, 'anti-rug').promise, { maxSteps: 20_000 })).toBe(false);

        expect(fault.fired).toBe(2);
        expect(opLogged('exit.failed.balance-refetch-failed', fromLog)).toBe(true);
        expect(failedHeld(fromLog)).toEqual([['exit-error', 1]]);
        expectHeld(sc, pos, FAILED_ONCE);
    });

    for (const side of [
        { above: 0n, what: 'exactly at the dust threshold: a genuine close, torn down' },
        { above: 1n, what: 'one unit above the dust threshold: still held, a counted failed exit' },
    ]) {
        it(`a thrown exit whose re-read balance is ${side.what}`, { timeout: 60_000 }, async () => {
            const { sc, pos } = await armed();
            const { dustThresholdFor } = await import('../../../../src/exit/positionMemory.ts');
            const dust = await stepUntil(dustThresholdFor(sc.ctx, sc.token, { kind: 'trade', tradeId: pos.tradeId }), { maxSteps: 2_000 });
            expect(dust).toBeGreaterThan(0n);
            walletBalance(sc, () => dust + side.above);
            sc.node.failNext('eth_call', { selector: 'balanceOf(address)', to: sc.token, error: { code: -32000, message: 'header not found' } });
            expect(await stepUntil(startSell(sc, pos.tradeId, 'anti-rug').promise, { maxSteps: 20_000 })).toBe(false);

            if (side.above === 0n) expectClosed(sc, pos.tradeId);
            else expectHeld(sc, pos, FAILED_ONCE);
        });
    }
});
