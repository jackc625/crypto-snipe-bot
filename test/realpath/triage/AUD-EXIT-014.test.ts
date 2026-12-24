// test/realpath/triage/AUD-EXIT-014.test.ts
// Phase 23 plan 23-08 Task 2 (AUDIT-02, AC-12): AUD-EXIT-014, an anti-rug exit is refused at once
// while another exit of the same token holds the sell lock. Phase 24 plan 24-05 Task 7 (OD-45, D-03;
// AC-40) converted it: the anti-rug exit upgrades the in-flight routine exit instead.
//
// The site (src/exitEngine.ts executeFullSell): after the routine-pause gate, a failed
// tryAcquireSellLock(chain, token) logged "Another exit already handling token, skipping" (an info
// line with no op field, so it is on the plain logs list, not the timeline: review concern Codex
// 23-08 MEDIUM) and returned false, whatever the reason, anti-rug included. A routine full exit
// holds that lock for its whole ladder. src/anti-rug/exitTrigger.ts triggerAntiRugExit clears the
// token's timers, runs executeFullSell(..., 'anti-rug') under its watchdog budget, broadcasts
// antirug_state_update { state: 'exit-fired', success } with the returned value, and returns it.
//
// The fix (OD-45, D-03): an anti-rug exit that finds the sell lock held by a routine exit of the same
// token calls requestAntiRugUpgrade (src/utils/exitManager.ts): the routine exit's nonce-lock ticket
// is promoted, the routine exit switches to anti-rug settings at its next attempt boundary (once its
// current attempt can no longer land: one more attempt with the anti-rug budget and gas multiplier,
// then the anti-rug public fallback), and the anti-rug dispatch reports the POSITION's result once
// the routine exit hands it the sell lock.
//
// Proof on the real path, with the order forced exactly (AC-12: every wait is a hold, a step of
// fake time or a stepUntilTrue, never a sleep). A real ETH V2 snipe with anti-rug live
// (ETH_ANTIRUG_LIVE_EXECUTE=true through the createScenario overrides), bought and armed by the
// running bot, the anti-rug baseline recorded. Another wallet dumps 30 percent of the pool's tokens
// (a real router swap with the pair's own events), the real poll loop fires the stop-loss, and
// the real worker starts the routine exit: it takes the sell lock, approves (mined), logs
// exit.full.submitted and starts its private sell, whose Flashbots simulation (eth_callBundle on
// the relay) is held, so the routine exit stays inside the lock. The hold is on the relay, not on
// a read: a held read of the bot's HTTP provider stalls every later call of that provider
// (AUD-TX-028), which would stall the anti-rug evaluation too and decide this test by that finding.
// Then the deployer pulls 95 percent of the liquidity through the real router (fixtures/
// AUD-EXIT-014-rug.ts: the pair's own Transfer, Sync and Burn logs, reserves and LP supply moved
// by the pair's math). The real detector evaluates the rug as unsafe on the three signals,
// schedules its one-block confirm gate, the next block is mined, and it dispatches the anti-rug
// exit while the routine exit is still parked.
//
// What is measured: the anti-rug exit's outcome, not its timing (review WR-17: "no broadcast within
// 2 s" let a fix that waits longer and then still refuses read "looks fixed"). The routine exit's
// simulation is released and the chain is driven until the position is closed and the anti-rug
// exit has reported what it returned; the anti-rug exit succeeded when its exit-fired broadcast
// carries success true, or a sell was submitted with reason anti-rug.
//
// How many dispatches one pull makes (one per matching pair log) is AUD-ANTIRUG-003's claim and is
// not asserted here: every dispatch of the pull either upgrades the routine exit or joins that
// upgrade (a repeat request joins the pending one).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction, getAddress } from 'ethers';
import { REVERT_EMPTY, encodeResult, harnessState, revertReason, type HoldHandle, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import {
    driveChain,
    exitStatusOf,
    heldPosition,
    sellsSince,
    stepUntilOrFor,
    type BundleMode,
    type HeldPosition,
} from './fixtures/AUD-API-001-dashboard-sell.ts';
import { ERC20, buyRow, opEntries, opLogged, refuseApproveAtBuy, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, foreignTrade, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

const APPROVE_SELECTOR = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
/** The V2 public fallback's sell call (src/exitEngine.ts publicFallbackV2). */
const FOT_SELL_SIG = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

interface ExitFired {
    tradeId: number;
    state: string;
    success?: boolean;
}

function exitFiredSince(from: number, tradeId: number): ExitFired[] {
    return harnessState()
        .broadcasts.slice(from)
        .filter((b) => b.type === 'antirug_state_update')
        .map((b) => b.data as ExitFired)
        .filter((d) => d.state === 'exit-fired' && d.tradeId === tradeId);
}

/** The failed-dispatch slots the circuit breaker recorded for the chain (the graph's own instance). */
async function breakerFailureSlots(chain: string): Promise<number> {
    const cb = await import('../../../src/anti-rug/circuitBreaker.ts');
    return cb.getRecentTriggers(chain).filter((e) => e.outcome === 'exit-fired-failure').length;
}

/** The anti-rug dispatch's own failure alerts (the watchdog-abort text exitTrigger.ts sends). */
function dispatchFailureAlerts(from: number): number {
    return recordedAlerts()
        .slice(from)
        .filter((a) => typeof a.message === 'string' && a.message.includes('[ANTI-RUG EXIT] Watchdog abort')).length;
}

interface ParkedRug {
    sc: Scenario;
    tradeId: number;
    /** What the bot's buy received (fixtures/AUD-API-001-dashboard-sell.ts heldPosition). */
    bought: bigint;
    fromLog: number;
    fromBroadcast: number;
    fromAlert: number;
    submittedWhileHeld: number;
    fromSubmit: number;
    breakerBefore: number;
    sim: HoldHandle;
    at2s: { refusedAtOnce: boolean; parked: number; lockFree: boolean; submitted: number; sells: number; refusals: { obj?: Record<string, unknown> }[] };
}

/**
 * The shared setup: a routine stop-loss exit parked inside the sell lock (its private simulation
 * held at the relay), then a real rug and the anti-rug dispatch, read at the 2 s mark.
 */
async function parkedRoutineExitThenRug(): Promise<ParkedRug> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
    const { node } = sc;
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    expect(sc.ctx.chain.antiRug.confirmBlocks).toBe(1);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): the routine exit approves first in these cases, so
    // the buy's own approval (approve-at-buy) is refused once and fails (fixtures/AUD-EXIT-002-position.ts).
    refuseApproveAtBuy(sc);
    const pos = await heldPosition(sc);
    expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([pos.tradeId]);

    // The routine exit holding the lock: a stop-loss whose private sell simulation is held. Plan 24-16
    // Task 4 (D-31): its approval is a private bundle too, simulated at the relay first, so the hold
    // arms once that approval has mined (the next simulation is the sell's).
    const fromSubmit = node.submitted.length;
    const approvalMined = (): boolean =>
        node.submitted.slice(fromSubmit).some((s) => s.tx.data.startsWith(APPROVE_SELECTOR) && node.statusOf(s.hash) === 'mined');
    // node.hold never calls `after` while arming (test/realpath/harness/chain.ts hold), so sim is set by then.
    const sim: HoldHandle = node.hold('eth_callBundle', { after: () => opLogged('exit.full.submitted') && approvalMined() && sim.heldCount === 0 });
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await stepUntilTrue(
        () => {
            // The exit's approval is mined in the next block (plan 24-16, D-31: it is a private bundle
            // transaction now; was: a public approve).
            const approves = node.submitted
                .slice(fromSubmit)
                .filter(
                    (s) =>
                        s.status === 'accepted' &&
                        (s.route === 'public' || (s.route === 'bundle' && s.targetBlocks.includes(node.head + 1) && s.tx.data.startsWith(APPROVE_SELECTOR))),
                )
                .map((s) => s.hash);
            if (approves.length > 0) node.mine({ include: approves });
            return must(sim, 'sim').parkedNow === 1;
        },
        { what: "the routine exit's private sell simulation being held", maxSteps: 20_000 },
    );
    expect(opEntries('exit.full.submitted').map((o) => o.reason)).toEqual(['stop-loss']);

    // The rug, while the routine exit is parked inside the lock.
    const fromLog = recordedLogs().length;
    const fromBroadcast = harnessState().broadcasts.length;
    const fromAlert = recordedAlerts().length;
    const breakerBefore = await breakerFailureSlots('eth');
    const submittedWhileHeld = node.submitted.length;
    await pullLiquidity(sc, { removeBps: 9_500n });
    await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
    node.mine({ include: [] });
    await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
    await stepUntilOrFor(() => exitFiredSince(fromBroadcast, pos.tradeId).length > 0, 2_000);
    const firedAtOnce = exitFiredSince(fromBroadcast, pos.tradeId);
    const lockFree = sc.graph.exitManager.tryAcquireSellLock('eth', sc.token) !== null;
    if (lockFree) sc.graph.exitManager.releaseSellLock('eth', sc.token);
    return {
        sc,
        tradeId: pos.tradeId,
        bought: pos.bought,
        fromLog,
        fromBroadcast,
        fromAlert,
        submittedWhileHeld,
        fromSubmit,
        breakerBefore,
        sim: must(sim, 'sim'),
        at2s: {
            refusedAtOnce: firedAtOnce.length > 0 && firedAtOnce.every((f) => f.success === false),
            parked: must(sim, 'sim').parkedNow,
            lockFree,
            submitted: node.submitted.length,
            sells: sellsSince(sc, fromSubmit).length,
            refusals: recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Another exit already handling token, skipping'),
        },
    };
}

/** Release the held simulation and drive the chain until the anti-rug exit reported and the run ended. */
async function releaseAndDrive(p: ParkedRug, mode: BundleMode, until: () => boolean, what: string, maxVirtualMs?: number): Promise<void> {
    p.sim.release();
    await driveChain(p.sc, { mode, until, what, maxVirtualMs });
}

/** The private escalations the bot dispatched since `from` (the txManager dispatch log), with their gas multipliers. */
function dispatchMultipliersSince(from: number): unknown[] {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.msg === 'Dispatching TX via MEV strategy')
        .map((l) => l.obj?.gasMultiplier);
}

/** The distinct signed sells of the position (by raw bytes) first submitted since `from`, in order. */
function distinctSellRawsSince(sc: Scenario, from: number): string[] {
    const raws: string[] = [];
    for (const s of sellsSince(sc, from)) if (!raws.includes(s.raw)) raws.push(s.raw);
    return raws;
}

describe('AUD-EXIT-014: an anti-rug exit is no longer refused while another exit of the token holds the sell lock', () => {
    it(
        'antirug-exit-refused-while-sell-lock-held: a rug detected while a routine stop-loss exit holds the sell lock gets an anti-rug exit that succeeds',
        { timeout: 30_000 },
        async (ctx) => {
            const p = await parkedRoutineExitThenRug();
            const { sc } = p;
            await releaseAndDrive(
                p,
                'land',
                () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && exitFiredSince(p.fromBroadcast, p.tradeId).length > 0,
                'the position closing and the anti-rug exit reporting',
            );
            const fired = exitFiredSince(p.fromBroadcast, p.tradeId);
            const antiRugExitSucceeded =
                fired.some((f) => f.success === true) || opEntries('exit.full.submitted', p.fromLog).some((o) => o.reason === 'anti-rug');

            // closes-finding: AUD-EXIT-014
            fixedBug(ctx, 'AUD-EXIT-014', {
                claim: 'antirug-exit-refused-while-sell-lock-held',
                correct: { antiRugExitSucceeded: true },
                actual: { antiRugExitSucceeded },
            });
            // At the 2 s mark (old -> new): the anti-rug exit had come back refused at once -> it had not
            // come back at all (it waits for the position's result); the routine exit had not moved (its
            // simulation still held) -> unchanged; the refusal line for reason anti-rug -> no refusal, each
            // dispatch of the pull logged exit.antirug.upgraded-inflight; the lock was held -> unchanged;
            // nothing was sent while the routine exit held it -> unchanged.
            expect(p.at2s.refusedAtOnce).toBe(false);
            expect(p.at2s.parked).toBe(1);
            expect(p.at2s.refusals).toEqual([]);
            const upgradedInflight = opEntries('exit.antirug.upgraded-inflight', p.fromLog);
            const dispatches = opEntries('antirug.exit.dispatch', p.fromLog);
            expect(dispatches.length).toBeGreaterThanOrEqual(1);
            expect(upgradedInflight).toHaveLength(dispatches.length);
            expect(upgradedInflight.every((o) => o.reason === 'anti-rug' && o.tradeId === p.tradeId)).toBe(true);
            expect(p.at2s.lockFree).toBe(false);
            expect(p.at2s.submitted).toBe(p.submittedWhileHeld);
            expect(p.at2s.sells).toBe(0);
            expect(dispatches.every((o) => o.tradeId === p.tradeId)).toBe(true);
            // The upgraded routine exit is the one sell ladder (no second anti-rug exit.full.submitted),
            // and it landed privately as an anti-rug exit (old: reason stop-loss).
            expect(opEntries('exit.full.submitted', p.fromLog).filter((o) => o.reason === 'anti-rug')).toEqual([]);
            expect(sellsSince(sc, p.fromSubmit).every((s) => s.route === 'bundle')).toBe(true);
            expect(opEntries('exit.full.upgraded-to-antirug', p.fromLog).map((o) => o.from)).toEqual(['stop-loss']);
            expect(opEntries('exit.full.private-landed').map((o) => o.reason)).toEqual(['anti-rug']);
        },
    );

    it(
        'same-token-antirug-upgrades-routine-exit: the in-flight routine exit switches to anti-rug settings and the dispatch reports one success with no breaker slot or failure alert',
        { timeout: 30_000 },
        async (ctx) => {
            const p = await parkedRoutineExitThenRug();
            const { sc } = p;
            // Plan 24-16 Task 4 (AUD-EXIT-004, D-31): the builder skips the routine exit's in-flight attempt
            // (the first sell sent after the release), so the upgraded escalation's next attempt is what
            // lands. Before D-31 the exit's public approve left that attempt signed on a stale head (ethers'
            // cached block number), so its target blocks had passed by the release and it missed on its
            // own; with the approval private, the attempt is signed on the current head and would land.
            p.sim.release();
            const inFlight = (): string | undefined => sellsSince(sc, p.submittedWhileHeld)[0]?.hash;
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => s.hash !== inFlight(),
                until: () => must(buyRow(sc), 'buyRow(sc)').status === 'sold' && exitFiredSince(p.fromBroadcast, p.tradeId).length > 0,
                what: 'the position closing and the anti-rug exit reporting',
            });
            // The first sell sent after the release is the routine exit's in-flight attempt, signed
            // before the trigger (its simulation was the hold); every other distinct signed sell was
            // signed after the trigger.
            const sellsAfterTrigger = Math.max(0, distinctSellRawsSince(sc, p.submittedWhileHeld).length - 1);
            // A private escalation dispatched after the trigger carries the anti-rug gas multiplier only
            // when the routine exit switched to anti-rug settings; the old routine exit keeps its first
            // escalation (routine settings) to the end.
            const multipliers = dispatchMultipliersSince(p.fromLog);
            const settings = multipliers.length > 0 && multipliers.every((m) => m === sc.ctx.chain.antiRug.gasMultiplier) ? 'anti-rug' : 'routine';
            const fired = exitFiredSince(p.fromBroadcast, p.tradeId);
            const dispatchOutcome = fired.length > 0 && fired.every((f) => f.success === true) ? 'exit-fired-success' : 'exit-fired-failure';
            const refused = recordedLogs()
                .slice(p.fromLog)
                .filter((l) => l.msg === 'Another exit already handling token, skipping').length;
            const breakerSlots = (await breakerFailureSlots('eth')) - p.breakerBefore;
            const failureAlerts = dispatchFailureAlerts(p.fromAlert);

            fixedBug(ctx, 'AUD-EXIT-014', {
                claim: 'same-token-antirug-upgrades-routine-exit',
                correct: { sellsAfterTrigger: 1, settings: 'anti-rug', refused: 0, dispatchOutcome: 'exit-fired-success', breakerSlots: 0, failureAlerts: 0 },
                actual: { sellsAfterTrigger, settings, refused, dispatchOutcome, breakerSlots, failureAlerts },
            });
            expect(multipliers).toEqual([sc.ctx.chain.antiRug.gasMultiplier]);
            expect(opEntries('mev.escalation.upgraded', p.fromLog)).toHaveLength(1);
            expect(opEntries('exit.antirug.handoff', p.fromLog)).toHaveLength(1);
            expect(opEntries('exit.antirug.upgraded-closed', p.fromLog)).toHaveLength(1);
        },
    );

    it(
        'a failed upgraded sell is reported once: one exit-fired failure, one breaker slot and one failure alert for the dispatch',
        { timeout: 60_000 },
        async () => {
            const p = await parkedRoutineExitThenRug();
            const { sc } = p;
            // The relay never includes a bundle, so neither the routine attempt nor the upgraded anti-rug
            // attempt consumes the nonce, and the upgraded exit goes on to its anti-rug public fallback. That
            // sell estimates, is signed and mines, but the router reverts it when it executes (status 0, gas
            // paid, nonce consumed), so the upgraded sell really fails. Plan 24-27 (AUD-EXIT-032): before, the
            // dispatch's 60 s watchdog gave the exit up during its private attempt and the fallback, mined,
            // sold the position after the dispatch had reported failure; the dispatch now waits for the
            // position's real result, so the failure has to be a real one.
            const router = v2Dex(sc.dex).routerAddress;
            const fallbackSent = (): boolean => sellsSince(sc, p.fromSubmit).some((s) => s.route === 'public');
            sc.node.setRead(router, FOT_SELL_SIG, () => (fallbackSent() ? revertReason('UniswapV2: K') : '0x'));
            // The wallet's balance counts only sells that executed (status 1), so the reverted sell leaves the
            // position held, as a real token would (the sell-path balance counts every mined sell).
            const wallet = sc.wallet.address.toLowerCase();
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                if (who !== wallet) return encodeResult(['uint256'], [0n]);
                const sold = sellsSince(sc, 0)
                    .filter((s) => sc.node.succeeded(s.hash))
                    .reduce(
                        (a, s) => a + must(decodeSellRaw(s.raw, sellRouterOf(sc), sc.token), 'decodeSellRaw(s.raw, sellRouterOf(sc), sc.token)').amountIn,
                        0n,
                    );
                const left = p.bought - sold;
                return encodeResult(['uint256'], [left > 0n ? left : 0n]);
            });
            // Observed until the upgraded exit has ended with the position still held and every dispatch so
            // far has reported (the D-40 retries of the same rug event go on while blocks are mined).
            await releaseAndDrive(
                p,
                'miss',
                () => {
                    const n = opEntries('antirug.exit.dispatch', p.fromLog).length;
                    return opLogged('exit.antirug.upgraded-still-held', p.fromLog) && n >= 1 && exitFiredSince(p.fromBroadcast, p.tradeId).length === n;
                },
                'the upgraded routine exit ending with the position held and the anti-rug exit reporting',
                sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug') + 60_000,
            );
            const fired = exitFiredSince(p.fromBroadcast, p.tradeId);
            const dispatches = opEntries('antirug.exit.dispatch', p.fromLog).length;
            expect(dispatches).toBeGreaterThanOrEqual(1);
            // One outcome per dispatch, each a failure. Plan 24-19 (AUD-ANTIRUG-003/-004, D-40): any dispatch
            // after the first is the escape's per-block retry of the same rug event, which the breaker counts
            // once.
            expect(fired).toHaveLength(dispatches);
            expect(fired.every((f) => f.success === false)).toBe(true);
            expect((await breakerFailureSlots('eth')) - p.breakerBefore).toBe(1);
            // The dispatch waited for the position's real result, so it was never given up at its watchdog
            // and sent no watchdog-abort alert; the failure is reported once, by the upgraded exit's own
            // failed-sell alert, and the routine exit's end adds no other.
            expect(opEntries('antirug.exit.bounded-abort', p.fromLog)).toEqual([]);
            expect(dispatchFailureAlerts(p.fromAlert)).toBe(0);
            expect(
                recordedAlerts()
                    .slice(p.fromAlert)
                    .filter((a) => typeof a.message === 'string' && / sell failed:\*/.test(a.message))
                    .map((a) => a.message.slice(0, 16)),
            ).toEqual(['*[ANTI-RUG EXIT]']);
            // The upgraded routine exit ran on with anti-rug settings: its anti-rug public fallback was sent
            // and reverted, and the position is still held.
            expect(opEntries('exit.full.upgraded-to-antirug', p.fromLog).map((o) => o.from)).toEqual(['stop-loss']);
            expect(opEntries('exit.fallback.public.submit', p.fromLog).map((o) => o.reason)).toEqual(['anti-rug']);
            expect(opEntries('exit.fallback.public.reverted', p.fromLog)).toHaveLength(1);
            expect(must(buyRow(sc), 'buyRow(sc)').status).not.toBe('sold');
        },
    );

    // Own time limit: a held position, a second launch, a stop-loss, the rug and the yield, about
    // 3 minutes of fake time (the old code runs the buy's next attempt before the window ends).
    // Measured on Node 22.16.0: 1.0 s in the plan's changed-files run, 1.6 s in the full railed run.
    it(
        'queued-routine-exit-promoted-ahead-of-buy: a routine exit queued in the routine lane behind a buy escalation is promoted, the buy yields at its current attempt and the anti-rug sell is signed before any further buy attempt',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            const b = secondLaunch(sc);
            // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): T's exit approves first in this case, so T's own
            // approval at buy time (approve-at-buy) is refused once and fails.
            refuseApproveAtBuy(sc);
            const pos = await heldPosition(sc);
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: 'the sushiswap listener subscribing to PairCreated' });
            await stepFor(31_000, 100);
            const wallet = getAddress(sc.wallet.address);
            const bRouter = getAddress(b.dex.routerAddress);
            const fromSubmit = node.submitted.length;
            const bBuys = (): Submitted[] =>
                node.submitted
                    .slice(fromSubmit)
                    .filter(
                        (s) =>
                            s.route === 'bundle' && s.tx.to !== null && getAddress(s.tx.to) === bRouter && getAddress(must(s.tx.from, 's.tx.from')) === wallet,
                    );
            // T's exit-time approvals, on any route (plan 24-16, D-31: a private bundle transaction now; was:
            // a public approve).
            const tApprovals = (): Submitted[] =>
                node.submitted
                    .slice(fromSubmit)
                    .filter(
                        (s) =>
                            s.tx.to !== null &&
                            getAddress(s.tx.to) === getAddress(sc.token) &&
                            Transaction.from(s.raw).data.startsWith(must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector),
                    );

            // (1) T's routine stop-loss exit sends its exit-time approval, left unmined: the approval body
            // holds the wallet lock while it waits for the receipt.
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await stepUntilTrue(() => tApprovals().length === 1, { what: "T's exit-time approval being sent", maxSteps: 20_000 });
            // (2) B launches; its snipe queues behind the approval body (nothing of B is signed).
            await b.fire();
            await stepFor(20_000, 100);
            expect(bBuys()).toEqual([]);
            // (3) The approval is mined: B is granted the lock (queued first) and signs its first private
            // attempt, which no builder includes; T's sell acquisition queues behind B in the routine lane.
            node.mine({ include: [must(tApprovals()[0], 'tApprovals()[0]').hash] });
            await driveChain(sc, {
                mode: 'land',
                landIf: () => false,
                until: () => bBuys().length === 1,
                what: "B's first private buy attempt",
                maxVirtualMs: 60_000,
            });
            await stepFor(2_000, 100);
            expect(sellsSince(sc, fromSubmit)).toEqual([]);

            // (4) The rug of T while T's sell waits behind the buy.
            const fromRugLog = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromRugLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromRugLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            const triggerAt = Date.now();
            // Signed attempts are read from the relay calls (eth_callBundle, eth_sendBundle), so an attempt
            // whose simulation fails (never submitted to a builder) still counts as signed.
            const signedAfterTrigger = signedRelayTxs(sc, triggerAt);
            const bAttemptsAfterTrigger = (): { raw: string; at: number }[] => signedAfterTrigger().filter((t) => t.to === bRouter);
            const tSellsAfterTrigger = (): { raw: string; at: number }[] =>
                signedAfterTrigger().filter((t) => decodeSellRaw(t.raw, sellRouterOf(sc), sc.token) !== null);

            // (5) Builders include T's sells and never B's buys. Observed until the dispatch reported and
            // either T's sell landed or the buy signed a further attempt (bounded: 300 s of fake time).
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => s.tx.to === null || getAddress(s.tx.to) !== bRouter,
                until: () =>
                    exitFiredSince(fromBroadcast, pos.tradeId).length > 0 &&
                    (opLogged('exit.full.private-landed', fromRugLog) || bAttemptsAfterTrigger().length > 0),
                what: "the dispatch reporting and T's sell landing (or B's next attempt)",
                maxVirtualMs: 300_000,
            });

            const promoted = opEntries('nonce.lock.promoted', fromRugLog);
            const firstTSellAt = tSellsAfterTrigger()[0]?.at ?? null;
            const multipliers = dispatchMultipliersSince(fromRugLog);
            const fired = exitFiredSince(fromBroadcast, pos.tradeId);
            const actual = {
                waiterLane: (promoted[0]?.lane as string | undefined) ?? null,
                waiterOp: (promoted[0]?.toOp as string | undefined) ?? null,
                buyPreempted: opLogged('mev.escalation.preempted', fromRugLog),
                buyAttemptsSignedAfterTrigger: bAttemptsAfterTrigger().length,
                tSellSignedBeforeNextBuyAttempt: firstTSellAt !== null && bAttemptsAfterTrigger().every((t) => t.at > firstTSellAt),
                sellsAfterTrigger: new Set(tSellsAfterTrigger().map((t) => t.raw)).size,
                settings: multipliers.length > 0 && multipliers.every((m) => m === sc.ctx.chain.antiRug.gasMultiplier) ? 'anti-rug' : 'routine',
                dispatchOutcome: fired.length > 0 && fired.every((f) => f.success === true) ? 'exit-fired-success' : 'exit-fired-failure',
            };
            fixedBug(ctx, 'AUD-EXIT-014', {
                claim: 'queued-routine-exit-promoted-ahead-of-buy',
                // prettier-ignore
                correct: { waiterLane: 'priority', waiterOp: 'antirug.sell', buyPreempted: true, buyAttemptsSignedAfterTrigger: 0, tSellSignedBeforeNextBuyAttempt: true, sellsAfterTrigger: 1, settings: 'anti-rug', dispatchOutcome: 'exit-fired-success' },
                actual,
            });
            expect(promoted.map((o) => o.fromOp)).toEqual(['exit.sell']);
            // T's sell signed on the nonce B's dropped bundle never consumed.
            expect(Transaction.from(must(tSellsAfterTrigger()[0], 'tSellsAfterTrigger()[0]').raw).nonce).toBe(must(bBuys()[0], 'bBuys()[0]').tx.nonce);
            expect(opEntries('buy.preempted-by-antirug', fromRugLog)).toHaveLength(1);
        },
    );

    // Own time limit: a held position, a partial tier, the rug and two sells, about 2 minutes of
    // fake time. Measured on Node 22.16.0: 1.0 s in the plan's changed-files run, 1.6 s in the full
    // railed run.
    it(
        'partial-inflight-remainder-sold-by-antirug: a partial sell already signed when anti-rug fires lands, and the dispatch sells the remainder with a full anti-rug sell',
        { timeout: 60_000 },
        async (ctx) => {
            const r = await partialInFlightThenRug();
            const { sc } = r;
            r.sim.release();
            try {
                await driveChain(sc, {
                    mode: 'land',
                    until: () => exitFiredSince(r.fromBroadcast, r.pos.tradeId).length > 0 && positionClosedSince(r.fromRugLog),
                    what: 'the dispatch reporting and the position closing',
                    maxVirtualMs: 180_000,
                });
            } catch {
                // Observed within 180 s of fake time: the claim below reads what happened by then.
            }
            const fired = exitFiredSince(r.fromBroadcast, r.pos.tradeId);
            fixedBug(ctx, 'AUD-EXIT-014', {
                claim: 'partial-inflight-remainder-sold-by-antirug',
                correct: { partialSellsSigned: 1, antiRugFullSellsAfterTrigger: 1, positionClosed: true, dispatchOutcome: 'exit-fired-success' },
                actual: {
                    partialSellsSigned: partialSellsSigned(sc, r.fromSubmit, r.pos),
                    antiRugFullSellsAfterTrigger: opEntries('exit.full.submitted', r.fromRugLog).filter((o) => o.reason === 'anti-rug').length,
                    positionClosed: positionClosedSince(r.fromRugLog),
                    dispatchOutcome: fired.length > 0 && fired.every((f) => f.success === true) ? 'exit-fired-success' : 'exit-fired-failure',
                },
            });
            expect(opEntries('exit.antirug.upgraded-remainder', r.fromRugLog)).toHaveLength(1);
            expect(opEntries('exit.partial.executed', r.fromLog)).toHaveLength(1);
        },
    );

    // Own time limit: about 2 minutes of fake time. Measured on Node 22.16.0: 0.6 s in the plan's
    // changed-files run, 1.0 s in the full railed run.
    it(
        'partial-before-sign-yields-to-antirug: a partial sell queued for the wallet lock with nothing signed when anti-rug fires yields, and the dispatch sells the position',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', PARTIAL_SELL_TARGETS: '2x:25' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const withNonceLock = await graphWithNonceLock();
            // A test op holds the wallet lock (its body awaits a promise the test controls; no RPC read is
            // held, AUD-TX-028), so the partial's first acquisition queues.
            let open!: () => void;
            const gate = new Promise<void>((resolve) => (open = resolve));
            const holder = withNonceLock(sc.ctx.chain.name, sc.wallet.address, () => gate, { op: 'test.holder' });
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            // The partial sell holds T's sell lock once it is dispatched (a free lock is taken and given back at once).
            const sellLockHeld = (): boolean => {
                if (!sc.graph.exitManager.tryAcquireSellLock('eth', sc.token)) return true;
                sc.graph.exitManager.releaseSellLock('eth', sc.token);
                return false;
            };
            await stepUntilTrue(sellLockHeld, { what: 'the partial sell being dispatched', maxSteps: 20_000 });
            await stepFor(5_000, 100);
            expect(node.submitted.slice(fromSubmit).filter((s) => getAddress(must(s.tx.from, 's.tx.from')) === getAddress(sc.wallet.address))).toEqual([]);
            const fromRugLog = recordedLogs().length;
            const fromBroadcast = harnessState().broadcasts.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromRugLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromRugLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            await stepFor(1_000, 100);
            open();
            await holder;
            try {
                await driveChain(sc, {
                    mode: 'land',
                    until: () =>
                        exitFiredSince(fromBroadcast, pos.tradeId).length > 0 &&
                        (positionClosedSince(fromRugLog) || opLogged('exit.partial.executed', fromLog)),
                    what: 'the dispatch reporting and the position closing (or the partial selling)',
                    maxVirtualMs: 180_000,
                });
            } catch {
                // Observed within 180 s of fake time: the claim below reads what happened by then.
            }
            fixedBug(ctx, 'AUD-EXIT-014', {
                claim: 'partial-before-sign-yields-to-antirug',
                correct: { partialSellsSigned: 0, antiRugFullSellsAfterTrigger: 1, positionClosed: true },
                actual: {
                    partialSellsSigned: partialSellsSigned(sc, fromSubmit, pos),
                    antiRugFullSellsAfterTrigger: opEntries('exit.full.submitted', fromRugLog).filter((o) => o.reason === 'anti-rug').length,
                    positionClosed: positionClosedSince(fromRugLog),
                },
            });
            expect(opEntries('exit.partial.yielded-to-antirug', fromLog).map((o) => o.stage)).toEqual(['approve']);
            expect(opEntries('nonce.lock.promoted', fromRugLog).map((o) => [o.fromOp, o.toOp])).toEqual([['exit.approve', 'antirug.approve']]);
            // The yield recorded no failure of its own.
            expect(exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? 0).toBe(0);
        },
    );

    it(
        'a failed remainder sell after an upgraded partial leaves the position failed-held, polled and registered, reported once per dispatch',
        { timeout: 60_000 },
        async () => {
            const r = await partialInFlightThenRug();
            const { sc } = r;
            // Once the partial's tier sell is mined, every later sell of the token reverts in simulation,
            // in gas estimation and on chain (one read decides all three), so the remainder's private
            // attempt and its public fallback fail without consuming the nonce.
            const router = sellRouterOf(sc);
            sc.node.onMined((tx) => {
                if (tx.hash !== null && partialHashes.has(tx.hash)) {
                    for (const sig of [
                        'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
                        'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
                    ])
                        sc.node.setRead(router, sig, REVERT_EMPTY);
                }
            });
            const partialHashes = new Set<string>();
            const watchPartial = (): void => {
                for (const s of sellsSince(sc, r.fromSubmit))
                    if (decodeSellRaw(s.raw, router, sc.token)?.amountIn === r.pos.bought / 4n) partialHashes.add(s.hash);
            };
            r.sim.release();
            try {
                await driveChain(sc, {
                    mode: 'land',
                    until: () => {
                        watchPartial();
                        return exitFiredSince(r.fromBroadcast, r.pos.tradeId).length > 0 && opLogged('exit.failed.held', r.fromRugLog);
                    },
                    what: 'the dispatch reporting and the remainder failing',
                    maxVirtualMs: 180_000,
                });
            } catch {
                // Observed within 180 s of fake time: the assertions below read what happened by then.
            }
            const dispatches = opEntries('antirug.exit.dispatch', r.fromRugLog).length;
            const fired = exitFiredSince(r.fromBroadcast, r.pos.tradeId);
            expect(fired).toHaveLength(dispatches);
            expect(fired.every((f) => f.success === false)).toBe(true);
            expect((await breakerFailureSlots('eth')) - r.breakerBefore).toBe(dispatches);
            expect(
                recordedAlerts()
                    .slice(r.fromAlert)
                    .filter((a) => typeof a.message === 'string' && a.message.includes('[ANTI-RUG EXIT] sell failed')),
            ).toHaveLength(1);
            expect(exitStatusOf(sc, r.pos.tradeId)?.exit_status).toBe('exit_failed_held');
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
            expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([r.pos.tradeId]);
            // trades.status is not pinned: the failed-held row's status is AUD-API-001's claim (D-23, 24-09).
        },
    );

    // Plan 24-30 Task 3 (threat T-24-10515, ruling D-601; a coverage case, not a finding): the re-arm of the exit
    // poll after the anti-rug dispatch's watchdog gives up an upgrade it requested (src/exitEngine.ts
    // executeFullSell's finally: releaseSellLock answers 'upgrade-cancelled', then rearmPollIfHeld). The routine
    // stop-loss exit runs through the real poll and worker and holds the sell lock; the anti-rug exit goes through
    // the real dispatch (src/anti-rug/exitTrigger.ts triggerAntiRugExit, which clears the token's poll timer and
    // gives up at its own watchdog bound, exitGiveUpMs). Every private bundle misses, and the upgraded exit's public
    // fallback is kept out of blocks past that bound, so the watchdog gives up while the routine exit still holds
    // the lock; then the fallback mines and reverts (status 0), so the routine exit ends with the position NOT sold.
    // Asserted: when the lock is released with the upgrade cancelled the poll is armed again (a poll timer
    // registered, re-armed once since the give-up), the position is polled again, and it can still exit (once sells
    // execute again, the next stop-loss sells it).
    it(
        "watchdog-gave-up-upgrade-rearms-poll: a routine exit that outlives the anti-rug dispatch's watchdog ends unsold and the exit poll is re-armed, polls again and can still exit",
        { timeout: 300_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const router = sellRouterOf(sc);
            const wallet = sc.wallet.address.toLowerCase();
            // The wallet's balance counts only sells that executed (status 1): a reverted sell leaves the position held.
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                if (who !== wallet) return encodeResult(['uint256'], [0n]);
                const sold = sellsSince(sc, 0)
                    .filter((x) => node.succeeded(x.hash))
                    .reduce((a, x) => a + must(decodeSellRaw(x.raw, router, sc.token), 'decodeSellRaw(x.raw, router, sc.token)').amountIn, 0n);
                const left = pos.bought - sold;
                return encodeResult(['uint256'], [left > 0n ? left : 0n]);
            });
            // The public fallback sell reverts on chain while `revertFallback` holds (one read decides estimate and execution).
            let revertFallback = true;
            sc.node.setRead(router, FOT_SELL_SIG, () =>
                revertFallback && sellsSince(sc, fromSubmit).some((x) => x.route === 'public') ? revertReason('UniswapV2: K') : '0x',
            );
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            const publicSells = (): Submitted[] => sellsSince(sc, fromSubmit).filter((x) => x.route === 'public');
            // The chain: no builder includes a bundle; the wallet's public transactions mine within half a second but the
            // fallback sells while `holdFallback`; an empty block every 12 s.
            let holdFallback = true;
            let lastBlockAt = Date.now();
            const drive = async (until: () => boolean, maxMs: number, what: string): Promise<void> => {
                const end = Date.now() + maxMs;
                while (!until()) {
                    if (Date.now() >= end) throw new Error(`watchdog-gave-up-upgrade-rearms-poll: ${what} did not happen within ${maxMs} virtual ms`);
                    await stepFor(500, 100);
                    const fallback = new Set(publicSells().map((x) => x.hash));
                    const mineNow = node.submitted
                        .filter(
                            (x) =>
                                x.status === 'accepted' &&
                                x.route === 'public' &&
                                (x.tx.from ?? '').toLowerCase() === wallet &&
                                !(holdFallback && fallback.has(x.hash)),
                        )
                        .map((x) => x.hash);
                    if (mineNow.length > 0 || Date.now() - lastBlockAt >= 12_000) {
                        node.mine({ include: mineNow });
                        lastBlockAt = Date.now();
                    }
                }
            };

            // The routine stop-loss exit: another wallet dumps 30 percent of the pool's tokens; the real poll fires it.
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await drive(() => opEntries('exit.full.submitted', fromLog).some((o) => o.reason === 'stop-loss'), 60_000, 'the routine stop-loss exit starting');
            // The anti-rug exit through the real dispatch: it requests the upgrade of the routine exit and waits.
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let dispatched: boolean | 'threw' | undefined;
            triggerAntiRugExit(
                sc.ctx,
                sc.dex,
                sc.token,
                null,
                { kind: 'trade', tradeId: pos.tradeId },
                {
                    verdict: 'unsafe',
                    reason: 'three-signal-trigger',
                    signals: {
                        lpRemovedPct: 80,
                        destination: '0x000000000000000000000000000000000000dead',
                        allowlistHit: 'unsafe',
                        sellSimSlippagePct: 90,
                        v2ReservePctBelow: null,
                    },
                },
            ).then(
                (v) => (dispatched = v),
                () => (dispatched = 'threw'),
            );
            await drive(() => opLogged('exit.antirug.upgrade-requested', fromLog), 10_000, 'the anti-rug dispatch requesting the upgrade');
            const giveUpMs = sc.graph.exitEngine.exitGiveUpMs(sc.ctx, 'anti-rug');
            await drive(() => dispatched !== undefined, giveUpMs + 120_000, "the dispatch's watchdog giving up");
            // Setup facts: the dispatch gave up at its watchdog while the routine exit, upgraded, still holds the sell
            // lock with its anti-rug public fallback unmined; the position is held.
            expect(dispatched).toBe(false);
            expect(opEntries('antirug.exit.bounded-abort', fromLog)).toHaveLength(1);
            expect(opLogged('exit.antirug.upgrade-cancelled', fromLog)).toBe(false);
            expect(publicSells().length).toBeGreaterThanOrEqual(1);
            expect(publicSells().every((x) => node.statusOf(x.hash) !== 'mined')).toBe(true);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(false);

            // The fallback mines and reverts: the routine exit ends with the position not sold and frees the lock.
            holdFallback = false;
            await drive(() => opLogged('exit.antirug.upgrade-cancelled', fromLog), 300_000, 'the routine exit ending (upgrade-cancelled)');
            const cancelledAt = recordedLogs().findIndex((l, i) => i >= fromLog && l.obj?.op === 'exit.antirug.upgrade-cancelled');
            expect(publicSells().some((x) => node.statusOf(x.hash) === 'mined' && !node.succeeded(x.hash))).toBe(true);
            expect(publicSells().some((x) => node.succeeded(x.hash))).toBe(false);
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe('pending');
            // The re-arm itself: when the lock is released with the upgrade cancelled, the poll timer the dispatch
            // cleared is registered again, re-armed once since the watchdog gave up. Today the routine exit's own
            // failed-held handling (handleNonClosingExit) re-arms it first; the release's rearmPollIfHeld then finds the
            // timer and does not arm a second one.
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
            const abortAt = recordedLogs().findIndex((l, i) => i >= fromLog && l.obj?.op === 'antirug.exit.bounded-abort');
            expect(abortAt).toBeLessThan(cancelledAt);
            const rearms = recordedLogs()
                .slice(abortAt)
                .filter((l) => l.obj?.op === 'exit.failed.held.rearm-timer');
            expect(rearms).toHaveLength(1);
            // Polled again, and it can still exit: once sells execute again, the next stop-loss sells the position.
            const fromRearm = recordedLogs().length;
            revertFallback = false;
            await drive(() => opLogged('exit.poll.cycle', fromRearm), 60_000, 'the re-armed poll running');
            await drive(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', 15 * 60_000, 'the position selling after the re-arm');
            expect(sellsSince(sc, fromSubmit).filter((x) => node.succeeded(x.hash))).toHaveLength(1);
        },
    );
});

/**
 * The distinct transactions the wallet's private attempts carried in relay calls (eth_callBundle,
 * eth_sendBundle) from `at` on, each with the time of its first relay call and its target.
 */
function signedRelayTxs(sc: Scenario, at: number): () => { raw: string; at: number; to: string | null }[] {
    const seen = new Map<string, { raw: string; at: number; to: string | null }>();
    let scanned = 0;
    return () => {
        const entries = sc.timeline.entries;
        for (; scanned < entries.length; scanned++) {
            const e = must(entries[scanned], 'e');
            if (e.kind !== 'relay' || e.at < at || (e.method !== 'eth_callBundle' && e.method !== 'eth_sendBundle')) continue;
            const first = Array.isArray(e.params) ? (e.params[0] as { txs?: unknown }) : undefined;
            for (const raw of Array.isArray(first?.txs) ? first.txs : []) {
                if (typeof raw !== 'string' || seen.has(raw)) continue;
                const tx = Transaction.from(raw);
                if (tx.from === null || getAddress(tx.from) !== getAddress(sc.wallet.address)) continue;
                seen.set(raw, { raw, at: e.at, to: tx.to === null ? null : getAddress(tx.to) });
            }
        }
        return [...seen.values()];
    };
}

interface PartialInFlight {
    sc: Scenario;
    pos: HeldPosition;
    sim: HoldHandle;
    fromSubmit: number;
    fromLog: number;
    fromRugLog: number;
    fromBroadcast: number;
    fromAlert: number;
    breakerBefore: number;
}

/**
 * A held position with one partial tier (2x:25); a foreign buy doubles the price, the partial sell
 * approves (mined) and signs its tier sell, whose Flashbots simulation is held at the relay (the
 * partial holds the sell lock and the wallet lock); then the real rug and the anti-rug dispatch.
 */
async function partialInFlightThenRug(): Promise<PartialInFlight> {
    // Six target blocks per Flashbots attempt (default 3): the rug mines two blocks while the tier
    // sell's simulation is held, and its first attempt must still be able to land after the release.
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', PARTIAL_SELL_TARGETS: '2x:25', MEV_BUY_TARGET_BLOCKS: '6' },
    });
    const { node } = sc;
    const pos = await heldPosition(sc);
    // node.hold never calls `after` while arming (test/realpath/harness/chain.ts hold), so sim is set by then.
    const sim: HoldHandle = node.hold('eth_callBundle', { after: () => opLogged('exit.partial.submitted') && sim.heldCount === 0 });
    const fromSubmit = node.submitted.length;
    const fromLog = recordedLogs().length;
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    await stepUntilTrue(
        () => {
            const approves = node.submitted
                .slice(fromSubmit)
                .filter((s) => s.route === 'public' && s.status === 'accepted')
                .map((s) => s.hash);
            if (approves.length > 0) node.mine({ include: approves });
            return must(sim, 'sim').parkedNow === 1;
        },
        { what: "the partial sell's tier-sell simulation being held", maxSteps: 20_000 },
    );
    const fromRugLog = recordedLogs().length;
    const fromBroadcast = harnessState().broadcasts.length;
    const fromAlert = recordedAlerts().length;
    const breakerBefore = await breakerFailureSlots('eth');
    await pullLiquidity(sc, { removeBps: 9_500n });
    await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromRugLog), { what: 'the anti-rug confirm gate being scheduled', maxSteps: 2_000 });
    node.mine({ include: [] });
    await stepUntilTrue(() => opLogged('antirug.exit.dispatch', fromRugLog), { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
    return { sc, pos, sim: must(sim, 'sim'), fromSubmit, fromLog, fromRugLog, fromBroadcast, fromAlert, breakerBefore };
}

/**
 * The partial tier sells (a quarter of the bought amount) signed since `from`, counted by nonce: a
 * re-signed attempt of the same tier sell (a new deadline, the same nonce) is the same sell.
 */
function partialSellsSigned(sc: Scenario, from: number, pos: HeldPosition): number {
    const router = sellRouterOf(sc);
    const nonces = new Set<number>();
    for (const s of sellsSince(sc, from)) if (decodeSellRaw(s.raw, router, sc.token)?.amountIn === pos.bought / 4n) nonces.add(s.tx.nonce);
    return nonces.size;
}

/** A full exit closed the position since `from` (its close is logged; the row turns sold at the confirmation depth). */
function positionClosedSince(from: number): boolean {
    return opLogged('exit.full.close-pending', from) || opLogged('exit.antirug.upgraded-closed', from);
}
