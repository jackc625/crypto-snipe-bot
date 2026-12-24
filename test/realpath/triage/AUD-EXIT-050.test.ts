// test/realpath/triage/AUD-EXIT-050.test.ts
// Phase 24 plan 24-31 Task 3 (AUD-EXIT-050, 24-REVIEW.md CR-22; ruling D-625, card OD-54, ruling D-04): a missed
// private sell holds the wallet lock for a second full confirm window.
//
// The sites: src/exitEngine.ts submitPrivateSell runs the caller's afterMiss inside its wallet-lock hold (plan
// 24-27, AUD-EXIT-034), and fullSellLocked's afterMiss runs reconcileInclusion on the last private attempt over the
// sell leg's full confirm window (rcfg.confirmWindowMs, 45 s; up to 105 s with its RPC bounds). The escalation's
// shared helper already ran that same window on that same last attempt before it gave up
// (src/utils/mevStrategies/reconciliation.ts), and a routine sell steps aside only between attempts, never in the
// guard. So every missed private sell keeps the wallet for a second window, and an anti-rug sell of another
// position waits behind it (AC-24).
//
// Proof on the real path, claim second-window-delays-antirug (ETH, real wallet lock): the world of
// AUD-TX-032.test.ts. The plan's token A is the second token (sushiswap-v2, fixtures/AUD-TX-003-second-launch.ts),
// sniped, landed and armed; the plan's token B is the scenario token, bought and armed. Both router allowances are
// in place. A's routine stop-loss exit (executeFullSell, two private attempts) runs and no builder includes A's
// private sells; every other transaction of the wallet lands one slot after it is first seen (driveChain). Right
// after A's escalation gives up (exit.private.not-landed, A's last attempt decided), B's anti-rug exit is dispatched
// through the real src/anti-rug/exitTrigger.ts and queues for the wallet while A's guard runs. Correct (D-625): B's
// anti-rug sell is signed within one attempt window (MEV_BUY_TARGET_BLOCKS x the chain's block time) after A's last
// attempt was decided, not after a second confirm window.
//
// Converted to fixedBug with the fix (D-625): inside the lock hold, afterMiss waits only until the head is past the
// last attempt's Flashbots lastTargetBlock (waitPastTargetBlock, bounded by lastTargetPlannedAt +
// (MEV_BUY_TARGET_BLOCKS + 1) x block time + RPC_TIMEOUT_MS, existing settings only), reconciles that attempt once
// with window 0 and releases the lock.
//
// Plain case stalled-head-wait-ends-at-bound (added with the fix; it pins the wait the fix adds): A's last attempt
// misses, the head reaches its first target block and then no block is mined (the head stays below its last target
// block), and the head reads during A's guard wait fail on alternate polls (failNext on eth_blockNumber). B's
// anti-rug exit is queued before A's wait starts. A's guard logs exit.guard.target-wait with end 'bound', reconciles
// A's last attempt once more, and B is signed within the bound.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { secondLaunch, type SecondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

/** An unsafe three-signal anti-rug evaluation (the shape src/anti-rug/detector.ts hands triggerAntiRugExit). */
const RUG = {
    verdict: 'unsafe' as const,
    reason: 'three-signal-trigger' as const,
    signals: {
        lpRemovedPct: 80,
        destination: '0x000000000000000000000000000000000000dead',
        allowlistHit: 'unsafe' as const,
        sellSimSlippagePct: 90,
        v2ReservePctBelow: null,
    },
};

interface World {
    sc: Scenario<'v2'>;
    a: SecondLaunch;
    aTradeId: number;
    bTradeId: number;
    /** A's sells (the second token through its own router), every route. */
    aSells(): Submitted[];
    /** B's sells (the scenario token). */
    bSells(): Submitted[];
}

/** B (the scenario token) and A (the second token) both held and armed, their router allowances in place. */
async function heldAAndB(overrides: Record<string, string> = {}): Promise<World> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...liveOverrides(10), ...overrides } });
    const { node } = sc;
    liveGates(sc, 10);
    const wallet = sc.wallet.address.toLowerCase();
    const a = secondLaunch(sc);
    const b = await heldPosition(sc);
    node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    node.setRead(a.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    await sc.graph.bot.startDexListener(sc.ctx, a.dex);
    await stepUntilTrue(() => subscribedTo(sc, a.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
    // A is sniped 31 s later (past SNIPE_COOLDOWN_MS).
    await stepFor(31_000, 100);
    await a.fire();
    const aRow = (): { id: number } | undefined =>
        sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(a.token.toLowerCase()) as { id: number } | undefined;
    await driveChain(sc, {
        mode: 'land',
        until: () => aRow() !== undefined && subscribedTo(sc, a.pair) && opEntries('exit.monitor.started').length >= 2,
        what: 'A bought and armed',
        maxVirtualMs: 180_000,
    });
    await driveChain(sc, { mode: 'land', until: () => opEntries('antirug.register').length >= 2, what: "A's anti-rug registration", maxVirtualMs: 60_000 });
    const aSells = (): Submitted[] =>
        node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet && decodeSellRaw(s.raw, a.dex.routerAddress, a.token) !== null);
    const bSells = (): Submitted[] => {
        const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
        return node.submitted.filter((s) => hashes.has(s.hash));
    };
    return { sc, a, aTradeId: must(aRow(), 'aRow()').id, bTradeId: b.tradeId, aSells, bSells };
}

/** The virtual time of the first timeline entry matching `pick`, or null. */
function firstAt(sc: Scenario, pick: (e: (typeof sc.timeline.entries)[number]) => boolean): number | null {
    const e = sc.timeline.entries.find(pick);
    return e ? e.at : null;
}

describe('AUD-EXIT-050: a missed private sell holds the wallet lock for a second confirm window', () => {
    it(
        "second-window-delays-antirug: B's anti-rug sell queued while A's no-double-sell guard runs is signed within one attempt window after A's last attempt was decided",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await heldAAndB();
            const { sc, a } = w;
            const { bundleTargetBlocks } = await import('../../../src/submission/mev/flashbots.ts');
            const attemptWindowMs = bundleTargetBlocks() * sc.ctx.chain.blockTimeMs;
            const fromLog = recordedLogs().length;
            const fromTimeline = sc.timeline.entries.length;
            const isAPrivate = (s: Submitted): boolean => s.route === 'bundle' && w.aSells().includes(s);
            let aResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, a.dex, a.token, null, 'stop-loss', { kind: 'trade', tradeId: w.aTradeId }, 'triage AUD-EXIT-050 routine exit')
                .then(
                    (v) => (aResult = v),
                    () => (aResult = 'threw'),
                );
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isAPrivate(s),
                until: () => opLogged('exit.private.not-landed', fromLog),
                what: "A's private escalation giving up",
                maxVirtualMs: 300_000,
            });
            // Setup fact: A's escalation made its two private attempts, none landed.
            expect(w.aSells().filter((s) => s.route === 'bundle').length).toBe(2);
            const decidedAt = must(
                firstAt(sc, (e) => e.kind === 'op' && e.op === 'exit.private.not-landed' && sc.timeline.entries.indexOf(e) >= fromTimeline),
                "firstAt(sc, (e) => e.kind === 'op' && e.op === 'exit.private.not-landed' && sc.timeline.entries.indexOf(e) >= fromTimeline)",
            );

            // B's anti-rug exit, queued for the wallet while A's guard runs.
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let bResult: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: w.bTradeId }, RUG).then(
                (v) => (bResult = v),
                () => (bResult = 'threw'),
            );
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isAPrivate(s),
                until: () => w.bSells().length > 0 || bResult !== undefined,
                what: "B's anti-rug sell signed (or its exit ending)",
                maxVirtualMs: 300_000,
            });
            const bFirst = w.bSells()[0];
            const bSignedAt = bFirst ? firstAt(sc, (e) => e.kind === 'submit' && e.hash === bFirst.hash) : null;

            // closes-finding: AUD-EXIT-050
            fixedBug(ctx, 'AUD-EXIT-050', {
                claim: 'second-window-delays-antirug',
                correct: { bSignedWithinOneAttemptWindow: true },
                actual: { bSignedWithinOneAttemptWindow: bSignedAt !== null && bSignedAt - decidedAt <= attemptWindowMs },
            });
            // A's guard waited for its last attempt's last target block (already passed) and reconciled it once.
            expect(opEntries('exit.guard.target-wait', fromLog).map((e) => e.end)).toEqual(['passed']);
            expect(getAddress(sc.token)).not.toBe(getAddress(a.token));

            // Let both exits end before teardown.
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isAPrivate(s),
                until: () => aResult !== undefined && bResult !== undefined,
                what: 'both exits ending',
                maxVirtualMs: 600_000,
            });
        },
    );

    // Case (b), stalled head (plan check, reviews loop 1, warning 2): a plain case that pins the wait the fix adds
    // (D-625): the guard's wait for A's last target block ends at its elapsed-time bound when the head stays below
    // that block and the head reads fail on alternate polls; a failed or non-advancing head read cannot extend it.
    it(
        "stalled-head-wait-ends-at-bound: with the head stalled below A's last target block and failing head reads, A's guard wait ends at its bound, A's last attempt is reconciled once more, and B is signed within the bound",
        { timeout: 300_000 },
        async () => {
            // MEV_CONFIRM_WINDOW_MS at 12000 (one ETH block time, D-626's floor): A's last attempt then ends before the
            // guard's bound, so the guard really waits, polling the stalled head, until that bound.
            const w = await heldAAndB({ MEV_CONFIRM_WINDOW_MS: '12000' });
            const { sc, a } = w;
            const { node } = sc;
            const { bundleTargetBlocks } = await import('../../../src/submission/mev/flashbots.ts');
            const { reconcileInclusionBoundMs } = await import('../../../src/submission/mev/reconciliation.ts');
            const { readEnvNumber } = await import('../../../src/config/envNumber.ts');
            const fromLog = recordedLogs().length;
            const isAPrivate = (s: Submitted): boolean => s.route === 'bundle' && w.aSells().includes(s);
            let aResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, a.dex, a.token, null, 'stop-loss', { kind: 'trade', tradeId: w.aTradeId }, 'triage AUD-EXIT-050 stalled head')
                .then(
                    (v) => (aResult = v),
                    () => (aResult = 'threw'),
                );
            const aBundles = (): Submitted[] => w.aSells().filter((s) => s.route === 'bundle');
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isAPrivate(s),
                until: () => aBundles().length === 2,
                what: "A's last private attempt sent",
                maxVirtualMs: 300_000,
            });
            const aLast = must(aBundles()[1], 'aLast');
            const lastSentAt = must(
                sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === aLast.hash),
                "sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === aLast.hash)",
            ).at;
            // B's anti-rug exit, queued for the wallet before A's guard wait starts.
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let bResult: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: w.bTradeId }, RUG).then(
                (v) => (bResult = v),
                () => (bResult = 'threw'),
            );
            // The head reaches A's last attempt's first target block, then the node mines nothing more: the head stays
            // below the attempt's last target block.
            while (node.head < must(aLast.targetBlocks[0], 'aLast.targetBlocks[0]')) node.mine({ include: [] });
            const lastTarget = must(aLast.targetBlocks[aLast.targetBlocks.length - 1], 'lastTarget');
            expect(node.head).toBeLessThan(lastTarget);
            // Every second head read during A's guard wait fails (armed from A's escalation giving up), up to two polls
            // before the bound the wait can reach at the latest; the read at the bound answers. (A read that failed at the
            // bound would be answered again to B's sign-time head read at the same fake instant from ethers' 250 ms
            // request cache, and fail B's attempt: not the wait this case pins.)
            const rpc = readEnvNumber('RPC_TIMEOUT_MS');
            const pollMs = readEnvNumber('MEV_CONFIRM_POLL_MS');
            const failUntil = lastSentAt + (bundleTargetBlocks() + 1) * sc.ctx.chain.blockTimeMs + rpc - 2 * pollMs;
            let flip = false;
            const inWait = (): boolean =>
                opLogged('exit.private.not-landed', fromLog) && !opLogged('exit.guard.target-wait', fromLog) && Date.now() < failUntil;
            const headFault = node.failNext('eth_blockNumber', { times: 1_000, after: () => inWait() && (flip = !flip) });
            await stepUntilTrue(() => opLogged('exit.guard.target-wait', fromLog) && (w.bSells().length > 0 || bResult !== undefined), {
                what: "A's guard wait ending and B's anti-rug sell signed",
                stepMs: 50,
                maxSteps: 10_000,
            });
            expect(node.head).toBeLessThan(lastTarget);
            expect(headFault.fired).toBeGreaterThanOrEqual(2);

            // A's guard wait ended at its bound.
            const waits = opEntries('exit.guard.target-wait', fromLog);
            expect(waits).toHaveLength(1);
            expect(must(waits[0], 'waits[0]').end).toBe('bound');
            expect(must(waits[0], 'waits[0]').lastTargetBlock).toBe(lastTarget);
            // It really waited (its bound was still ahead when it started) and its failed head reads were logged.
            expect(must(waits[0], 'waits[0]').boundMs as number).toBeGreaterThan(2 * pollMs);
            expect(opEntries('flashbots.wait.head-error', fromLog).length).toBeGreaterThanOrEqual(1);
            // Then A's last attempt was reconciled once more (the window-0 reconcile): its receipt read, then, with no
            // receipt, the wallet's 'latest' nonce read. The receipt read itself does not reach the node
            // here: it is the same request as the escalation's last read at the same fake instant, which ethers answers
            // from its 250 ms request cache; the nonce read that follows it does reach the node.
            const waitSeq = must(
                recordedLogs()
                    .slice(fromLog)
                    .find((l) => l.obj?.op === 'exit.guard.target-wait'),
                "recordedLogs() .slice(fromLog) .find((l) => l.obj?.op === 'exit.guard.target-wait')",
            ).seq;
            const wallet = sc.wallet.address.toLowerCase();
            const reconcileNonceRead = node.callLog.find(
                (c) =>
                    c.seq > waitSeq &&
                    c.method === 'eth_getTransactionCount' &&
                    String((c.params as unknown[])[0]).toLowerCase() === wallet &&
                    (c.params as unknown[])[1] === 'latest',
            );
            expect(reconcileNonceRead).toBeDefined();
            // B is signed within the bound: A's last attempt sent (at or after its targets were planned), the wait's
            // bound ((MEV_BUY_TARGET_BLOCKS + 1) x block time + RPC_TIMEOUT_MS) with the one head read in flight at it
            // (RPC_TIMEOUT_MS), the window-0 reconcile and the balance read.
            const bound = lastSentAt + (bundleTargetBlocks() + 1) * sc.ctx.chain.blockTimeMs + 2 * rpc + reconcileInclusionBoundMs(0) + rpc;
            const bFirst = must(w.bSells()[0], 'bFirst');
            expect(bFirst).toBeDefined();
            const bSignedAt = must(
                sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === bFirst.hash),
                "sc.timeline.entries.find((e) => e.kind === 'submit' && e.hash === bFirst.hash)",
            ).at;
            expect(bSignedAt).toBeLessThanOrEqual(bound);

            // Let both exits end before teardown (the chain moves again).
            await driveChain(sc, {
                mode: 'land',
                landIf: (s) => !isAPrivate(s),
                until: () => aResult !== undefined && bResult !== undefined,
                what: 'both exits ending',
                maxVirtualMs: 600_000,
            });
        },
    );
});
