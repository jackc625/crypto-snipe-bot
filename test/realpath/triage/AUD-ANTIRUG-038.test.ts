// test/realpath/triage/AUD-ANTIRUG-038.test.ts
// Phase 24 plan 24-27 (AUD-ANTIRUG-038, S2; operator ruling D-453, refining D-40): the anti-rug escape's retry
// window (src/anti-rug/detector.ts onEscapeBlock) counts every new block its block listener sees toward
// <CHAIN>_ANTIRUG_RETRY_BLOCKS, the blocks of an attempt still running included. Since AUD-EXIT-032's fix one
// anti-rug attempt may run to its exit's ladder bound (657 s on ETH at test/.env.test values, against a
// 25 x 12 s = 300 s window), so a retry that fails after running longer than the rest of the window is never
// retried again: the first block after it closes the escape with one RETRY EXHAUSTED alert. (The listener is
// installed when an attempt first fails, so the first attempt's own blocks count only when another escape on
// the chain is already pending; every retry's blocks count.) D-453: blocks count only while no escape attempt
// is running, so every failed attempt still gets its retries.
//
// Claim, on the real path (long-failed-attempt-not-retried): a real ETH V2 snipe, bought and armed, anti-rug
// live (ETH_ANTIRUG_LIVE_EXECUTE=true, one confirm block, a breaker that cannot trip; fixtures/
// AUD-ANTIRUG-003-live.ts), its router allowance in place, the default retry window (ETH_ANTIRUG_RETRY_BLOCKS
// 25). The private attempt is slow: MEV_CONFIRM_WINDOW_MS is 320 s (45 s in test/.env.test), so the attempt's
// own not-landed reconcile waits that long (since plan 24-31, D-625, the no-double-sell guard reconciles once
// and no longer waits a second window, so one window alone must outlast the 25-block retry window), and its exit's
// ladder bound grows with it (the watchdog does not give up). Right after an exit-monitor poll the deployer
// pulls 95 percent of the liquidity (all three signals trip), the confirm block is mined and the detector's
// escape is dispatched. Three phases, a block every 12 s throughout (eth's block time, so the window counts
// real eth blocks):
//   1. the first attempt fails at once: the relay refuses its bundle simulation once and the node refuses
//      every public send of the wallet ("transaction underpriced"); the escape's block listener is installed;
//   2. its retry on the next block is the long attempt: every bundle misses its blocks and the public fallback
//      sell's send is refused, so it fails after more than 300 s with the position still held;
//   3. from then on the network works: each bundle lands at a block it targets and every public transaction
//      of the wallet is mined in the next 200 ms step. Read within a bounded fake-clock window (5 minutes).
//   Correct (D-453): the escape is retried on the next block after the long failure, that attempt sells the
//   position (the escape ends 'sold'), and no RETRY EXHAUSTED alert is sent. Observed: no retry; one RETRY
//   EXHAUSTED alert; the position stays held.
//
// Converted to fixedBug with the fix: src/anti-rug/detector.ts onEscapeBlock counts a block toward the window
// only while no attempt of the escape is in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { afterExitPoll, liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const TRIGGERS = 100;
const BLOCK_MS = 12_000;
/** MEV_CONFIRM_WINDOW_MS for this case (45 s in test/.env.test): a slow private attempt. */
const CONFIRM_WINDOW_MS = 320_000;
/**
 * WATCHDOG_BUDGET_MS for this case: the smallest floor the boot accepts with that window, the window plus
 * RPC_TIMEOUT_MS (15 s in test/.env.test; the CR-17 cross-key rule, src/config/schema/rules.ts
 * watchdogBudgetProblem). Plan 27-22 (OD-63): since 27-17 the harness's settings validation (loadGraph, as
 * the boot entry) refuses the test env's 60 s floor under a 320 s window, as the boot always did. The
 * floor changes nothing here: each exit gives up at the larger of it and its own ladder bound
 * (src/exit/fullSell.ts exitGiveUpMs), which already holds a 320 s window plus more.
 */
const WATCHDOG_BUDGET_MS = CONFIRM_WINDOW_MS + 15_000;
const ATTEMPT_MAX_MS = 20 * 60_000;
const AFTER_FAILURE_MS = 5 * 60_000;

/**
 * Drive the chain in 200 ms fake steps until `done()` or `windowMs` passes: a block every 12 s. While
 * `bundlesLand()` is false every bundle misses (the block holds none); once true, the block holds the
 * wallet's bundles that target it, the newest per nonce, from its next nonce on. Every accepted public
 * transaction of the wallet is mined in the next step.
 */
async function drive(sc: Scenario, opts: { done: () => boolean; windowMs: number; bundlesLand: () => boolean }): Promise<boolean> {
    const { node } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.windowMs;
    let lastBlockAt = Date.now();
    while (!opts.done() && Date.now() < end) {
        await vi.advanceTimersByTimeAsync(200);
        const waiting = node.submitted.filter((s) => s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === wallet);
        const publicTxs = waiting.filter((s) => s.route === 'public').map((s) => s.hash);
        if (publicTxs.length > 0) node.mine({ include: publicTxs });
        if (Date.now() - lastBlockAt >= BLOCK_MS) {
            const next = node.head + 1;
            const byNonce = new Map<number, string>();
            if (opts.bundlesLand()) for (const s of waiting) if (s.route === 'bundle' && s.targetBlocks.includes(next)) byNonce.set(s.tx.nonce, s.hash);
            const include: string[] = [];
            for (let n = node.minedCount(sc.wallet.address); byNonce.has(n); n++) include.push(must(byNonce.get(n), 'byNonce.get(n)'));
            node.mine({ include });
            lastBlockAt = Date.now();
        }
    }
    return opts.done();
}

describe('AUD-ANTIRUG-038: an anti-rug attempt that outlasts the retry window and fails is not retried', () => {
    it(
        'long-failed-attempt-not-retried: an ETH anti-rug retry that fails after more than ETH_ANTIRUG_RETRY_BLOCKS blocks is retried on the next block and sells',
        { timeout: 300_000 },
        async (ctx) => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ...liveOverrides(TRIGGERS), MEV_CONFIRM_WINDOW_MS: String(CONFIRM_WINDOW_MS), WATCHDOG_BUDGET_MS: String(WATCHDOG_BUDGET_MS) },
            });
            const { node } = sc;
            liveGates(sc, TRIGGERS);
            const pos = await heldPosition(sc);
            // The router allowance is in place, so each attempt's first transaction is its sell.
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));

            const fromLog = recordedLogs().length;
            const fromAlerts = recordedAlerts().length;
            let phase: 1 | 2 | 3 = 1;
            const dispatched = (): boolean => opLogged('antirug.exit.dispatch', fromLog);
            const simRefusal = node.failNext('eth_callBundle', {
                after: () => phase === 1 && dispatched(),
                error: { code: -32000, message: 'transaction underpriced' },
            });
            const sendRefusal = node.failNext('eth_sendRawTransaction', {
                times: 1_000,
                after: () => phase < 3 && dispatched(),
                error: { code: -32000, message: 'transaction underpriced' },
            });
            const failures = (): number => opEntries('antirug.escape.retry-pending', fromLog).length;

            await afterExitPoll(sc);
            const pull = await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opLogged('antirug.confirm-gate.scheduled', fromLog), {
                what: 'the anti-rug confirm gate being scheduled',
                maxSteps: 2_000,
            });
            node.mine({ include: [] });
            await stepUntilTrue(dispatched, { what: 'the anti-rug exit being dispatched', maxSteps: 2_000 });
            const rugEventId = `trade:${pos.tradeId}@${pull.hash.toLowerCase().slice(0, 18)}`;
            const ended = (): boolean =>
                opLogged('antirug.retry.exhausted', fromLog) || opEntries('antirug.escape.done', fromLog).some((e) => e.rugEventId === rugEventId);

            // Phase 1: the first attempt fails at once.
            await drive(sc, { done: () => failures() >= 1 || ended(), windowMs: ATTEMPT_MAX_MS, bundlesLand: () => false });
            phase = 2;
            // Phase 2: the retry is the long attempt.
            await drive(sc, {
                done: () => opEntries('antirug.escape.retry', fromLog).length >= 1 || ended(),
                windowMs: ATTEMPT_MAX_MS,
                bundlesLand: () => false,
            });
            const longStartedAt = Date.now();
            await drive(sc, { done: () => failures() >= 2 || ended(), windowMs: ATTEMPT_MAX_MS, bundlesLand: () => false });
            const longAttemptMs = Date.now() - longStartedAt;
            const headAtLongFailure = node.head;
            phase = 3;
            // Phase 3: the network works.
            const fromRetry = recordedLogs().length;
            await drive(sc, { done: ended, windowMs: AFTER_FAILURE_MS, bundlesLand: () => true });
            const retry = opEntries('antirug.escape.retry', fromRetry)[0];
            const done = opEntries('antirug.escape.done', fromLog).find((e) => e.rugEventId === rugEventId);

            // closes-finding: AUD-ANTIRUG-038
            fixedBug(ctx, 'AUD-ANTIRUG-038', {
                claim: 'long-failed-attempt-not-retried',
                correct: { retriedOnNextBlock: true, escapeOutcome: 'sold', exhaustedAlerts: 0 },
                actual: {
                    retriedOnNextBlock: retry !== undefined && Number(retry.block) <= headAtLongFailure + 1,
                    escapeOutcome: done?.outcome ?? null,
                    exhaustedAlerts: recordedAlerts()
                        .slice(fromAlerts)
                        .filter((a) => /ANTI-RUG RETRY EXHAUSTED/.test(a.message)).length,
                },
            });
            // Details: the premise (the first attempt failed at once, the retry failed with the position held after
            // more than the window of blocks, no watchdog gave it up) and the default window.
            expect(sc.ctx.chain.antiRug.retryBlocks).toBe(25);
            expect(simRefusal.fired).toBe(1);
            expect(sendRefusal.fired).toBeGreaterThanOrEqual(2);
            expect(longAttemptMs).toBeGreaterThan(sc.ctx.chain.antiRug.retryBlocks * BLOCK_MS);
            expect(failures()).toBe(2);
            expect(opLogged('antirug.exit.bounded-abort', fromLog)).toBe(false);
            // The trade row agrees with the escape: sold when it sold, still held otherwise.
            expect(must(buyRow(sc), 'buyRow(sc)').status).toBe(done?.outcome === 'sold' ? 'sold' : 'pending');
        },
    );
});
