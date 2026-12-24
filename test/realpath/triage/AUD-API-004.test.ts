// test/realpath/triage/AUD-API-004.test.ts
// Phase 24 plan 24-18 Task 6 (OD-65, D-48, D-17, D-58): AUD-API-004, Emergency Sell All runs its sells
// inside the HTTP request with no bound, no idempotency and no progress, and with routine settings.
//
// The site. src/api/routes/controls.ts POST /emergency-sell loops over every pending buy and awaits
// executeFullSell for each one before it answers: the request waits for every sell (no job, no id), a
// second press starts a second loop, nothing bounds one position's time, nothing reports progress
// (there is no GET for it), and each sell runs with routine settings (the routine ~5% floor, routine
// attempts, gas multiplier, total ceiling and lane; the reason is operator-emergency since 24-18 Task 4,
// which only bypasses the routine pause), so an exit-time approval in a base-fee spike between the two
// ceilings is refused at the routine ceiling, and a public buy still settling keeps the wallet.
//
// Proof on the real path: real snipes bought and armed on the simulated chain, the real dashboard
// server on loopback with the real login, the real route behind the real auth middleware over node:http
// (fixtures/AUD-API-004-emergency.ts). The ten claims, each in its own test:
//   - emergency-sell-runs-in-request: a held sell (every bundle misses): correct: the POST answers
//     within 1 s with a job id; observed: no answer within 1 s, no job id.
//   - double-submit-sells-twice: two presses: correct: one job (the same id), one sell of the position;
//     observed: no job id (each press runs its own loop).
//   - emergency-sell-uses-routine-settings: correct: amountOutMin = floorFromQuote(sellQuoteForFloor(
//     held), 1500), one private attempt, the anti-rug gas multiplier, the anti-rug leg, the priority
//     lane; observed: the routine values.
//   - emergency-taxed-v2-floor-not-net: a V2 position whose buy measured a 500-bps sell tax: correct:
//     amountOutMin = floorFromQuote(getAmountsOut(held x 9500 / 10000), 1500) decoded from the signed
//     calldata; observed: the routine-slippage floor of the same net quote.
//   - no-per-position-budget: position A's sell needs an exit-time approval; once it lands a test op
//     holds the wallet past A's budget: correct: A reads failed-held budget-expired, the job moves on (it
//     has no other position, so it finishes while the wallet is still held), and no sell of A is signed;
//     observed: no job, and A's sell is signed once the holder releases. (One position: the harness's
//     second launch, fixtures/AUD-TX-003-second-launch.ts, has no sell path for its token.)
//   - budget-runs-from-first-acquisition: the same single position: correct: the budget started at
//     the approval acquisition, the swap never signs, failed-held budget-expired; observed: no job and
//     no budget, the swap signs once the holder releases.
//   - budget-expiry-after-broadcast-final (base, public settles): the sell is broadcast and held unmined
//     past the budget, then mines: correct: settling at the expiry, then sold with late true; observed:
//     no job record to read (there is no such route: the dashboard's SPA catch-all answers the path).
//   - no-job-progress: correct: GET /api/controls/jobs/:jobId answers each position's state while the
//     job runs; observed: no job record (no such route).
//   - emergency-approval-uses-routine-leg: an exit-time approval with the latest base fee at 200 gwei
//     (above ETH_MAX_GAS_PRICE_GWEI 100, below ETH_ANTIRUG_MAX_GAS_PRICE_GWEI 300): correct: the approval
//     is sent with its max fee above the routine ceiling and the sell goes out; observed: neither.
//   - emergency-takes-over-settling-public-buy (base, D-58 (a)): a snipe buy of U held unmined in its
//     first settle wait, then Emergency Sell All for held T: correct: the emergency sell is signed on the
//     buy's nonce at a bid at least 12.5% higher, within the anti-rug ceiling, the buy ends preempted, T is
//     sold; observed: the emergency sell waits behind the buy's settle and is never signed on its nonce.
//
// Plan 24-18 Task 6 fixed it (src/api/emergencyJob.ts, src/utils/exitBudget.ts; operator-emergency at anti-rug
// speed in src/exitEngine.ts; the two emergency lock ops in TAKEOVER_ELIGIBLE_OPS): the ten claims are fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, Interface } from 'ethers';
import { encodeResult, revertWith, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world.ts';
import { floorFromQuote } from '../../../src/submission/minOut.ts';
import { driveChain, heldPosition, openDashboard, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { LOOPBACK_DASHBOARD_ENV } from './fixtures/AUD-BUY-011-dashboard.ts';
import { buyAndMine, buyRow, listen, opEntries, refuseApproveAtBuy, subscribedTo, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { decodeSellRaw, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { secondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import {
    emergencyJobDriven,
    GWEI,
    bumped,
    drivePublic,
    gweiWei,
    holdWalletLock,
    isApproveOf,
    jobIdOf,
    openEmergencyDash,
    positionOf,
    readJob,
    senderOf,
    settleTestTx,
    startRequest,
} from './fixtures/AUD-API-004-emergency.ts';
import { must } from '../../helpers/must.ts';

const CHECKER_V2 = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);
/** MEV_SELL_ANTIRUG_SLIPPAGE_PCT (15) in basis points. */
const EMERGENCY_SLIPPAGE_BPS = 1_500;
/** A reconcile's longest run (reconcileInclusionBoundMs): MEV_CONFIRM_WINDOW_MS 45 s + 4 x RPC_TIMEOUT_MS 15 s. */
const CONFIRM_BOUND_MS = 45_000 + 4 * 15_000;
/**
 * The eth budget (src/utils/exitBudget.ts): one private attempt (3 sell target blocks x 12 s + RPC_TIMEOUT_MS + its
 * own confirm), the no-double-sell guard's confirm + one RPC_TIMEOUT_MS (the balance re-read), PUBLIC_TX_WAIT_MS.
 */
const ETH_BUDGET_MS = 3 * 12_000 + 15_000 + CONFIRM_BOUND_MS + (CONFIRM_BOUND_MS + 15_000) + 60_000;
/**
 * The budget (336 s on eth) is longer than the priority lane's lock-wait bound (NONCE_LOCK_PRIORITY_WAIT_MS, 150 s),
 * so a swap held behind another op after its approval would end at that wait bound first. The two claims about a
 * budget expiring while the swap waits raise the wait bound above the budget so the budget is what ends the wait.
 */
const SWAP_WAIT_OUTLASTS_BUDGET = { NONCE_LOCK_PRIORITY_WAIT_MS: String(ETH_BUDGET_MS + 60_000) };
/** The base template's block time; base budget: the same terms with 3 x 2 s. */
const BASE_BLOCK_MS = 2_000;
const BASE_BUDGET_MS = 3 * BASE_BLOCK_MS + 15_000 + CONFIRM_BOUND_MS + (CONFIRM_BOUND_MS + 15_000) + 60_000;

function ethScenario(extra: Record<string, string> = {}): Promise<Scenario<'v2'>> {
    return createScenario({ chain: 'eth', dexType: 'v2', overrides: { ...LOOPBACK_DASHBOARD_ENV, ...extra } });
}

/** Decoded sells of the scenario token since `from`, oldest first. */
function decodedSells(sc: Scenario, from: number) {
    const router = sellRouterOf(sc);
    return sellsSince(sc, from).map((s) => ({ s, d: must(decodeSellRaw(s.raw, router, sc.token), 'decodeSellRaw(s.raw, router, sc.token)') }));
}

function sellsOfToken(sc: Scenario, token: string, router: string, from: number): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => senderOf(s) === wallet && decodeSellRaw(s.raw, router, token) !== null);
}

function approvalsOf(sc: Scenario, token: string, from: number): Submitted[] {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => senderOf(s) === wallet && isApproveOf(s, token));
}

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

/** Dispatch the real anti-rug exit of one position through exitTrigger.ts (as AUD-EXIT-004.test.ts does). */
async function dispatchAntiRug(sc: Scenario, dex: Scenario['dex'], token: string, feeTier: number | null, tradeId: number) {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(sc.ctx, dex, token, feeTier, { kind: 'trade', tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { settled: () => result !== undefined, result: () => result };
}

/** Mine an empty block every 12 s of fake time (at `baseFeeGwei` when given) until `pred()` holds or `windowMs` passed. */
async function blocksAt(sc: Scenario, pred: () => boolean, windowMs: number, baseFeeGwei?: bigint): Promise<void> {
    const end = Date.now() + windowMs;
    let next = Date.now() + 12_000;
    while (!pred() && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [], ...(baseFeeGwei !== undefined ? { baseFeePerGas: baseFeeGwei * GWEI } : {}) });
            next = Date.now() + 12_000;
        }
    }
}

/** The graph's own getStuckWallets (the graph loaded its own module instances). */
async function stuckWallets(): Promise<() => Array<{ nonce: number; takeoverBlocked: boolean; ownerOp: string }>> {
    const m = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    return () => m.getStuckWallets();
}

/**
 * Base (passthrough: every send is a public settle), two held positions on one wallet: T, the scenario token on
 * base's V3 DEX (trade 1, the job's first position), and U, a second token on base's V2 DEX sniped 31 s later
 * (trade 2). Both approve-at-buys landed, both sell paths installed.
 */
async function twoBasePositions() {
    const sc = await createScenario({
        chain: 'base',
        dexType: 'v3',
        overrides: { ...LOOPBACK_DASHBOARD_ENV, BASE_ANTIRUG_LIVE_EXECUTE: 'true' },
    });
    const { node } = sc;
    expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
    const seenAt = new Map<string, number>();
    const held = new Set<string>();
    node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    node.mine({ include: [] });
    node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const tTradeId = must(buyRow(sc), 'buyRow(sc)').id;
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
    const u = secondV2Launch(sc);
    node.setRead(u.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await u.listen();
    await drivePublic(sc, { forMs: 31_000, blockMs: BASE_BLOCK_MS, held, seenAt });
    await u.fire();
    const uApproved = (): boolean => node.submitted.some((x) => isApproveOf(x, u.token) && x.status === 'mined');
    await drivePublic(sc, { forMs: 120_000, blockMs: BASE_BLOCK_MS, held, seenAt, until: uApproved });
    expect(uApproved()).toBe(true);
    const uTradeId = (sc.graph.db.prepare("SELECT id FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { id: number }).id;
    const tRouter = getAddress(sc.dex.swapRouterAddress);
    const uRouter = getAddress(u.dex.routerAddress);
    const tSells = (from: number): Submitted[] =>
        node.submitted.slice(from).filter((x) => x.tx.to !== null && getAddress(x.tx.to) === tRouter && decodeSellRaw(x.raw, tRouter, sc.token) !== null);
    const uSells = (from: number): Submitted[] =>
        node.submitted.slice(from).filter((x) => x.tx.to !== null && getAddress(x.tx.to) === uRouter && decodeSellRaw(x.raw, uRouter, u.token) !== null);
    return { sc, node, u, tTradeId, uTradeId, seenAt, held, tSells, uSells };
}

/** A held V2 position whose allowance to its router is short (approve-at-buy refused), so its exit needs an approval. */
async function heldShortAllowance(sc: Scenario<'v2'>): Promise<{ tradeId: number; bought: bigint }> {
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
    await stepFor(5_000);
    const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
    installSellPath(sc, { bought });
    expect(opEntries('approval.at-buy.failed').length).toBeGreaterThanOrEqual(1);
    return { tradeId: must(buyRow(sc), 'buyRow(sc)').id, bought };
}

describe('AUD-API-004: Emergency Sell All is unbounded, not idempotent, unobservable, with routine settings', () => {
    it('emergency-sell-runs-in-request: with the sell held, the POST does not answer within 1 s and gives no job id', { timeout: 120_000 }, async (ctx) => {
        const sc = await ethScenario();
        await heldPosition(sc);
        const d = await openEmergencyDash(sc);
        const at = Date.now();
        const p = d.press();
        await driveChain(sc, { mode: 'miss', until: () => p.done() || Date.now() - at >= 1_000, what: 'one second after the press' });
        const answeredWithin1s = p.done() && Date.now() - at <= 1_000;
        // closes-finding: AUD-API-004
        fixedBug(ctx, 'AUD-API-004', {
            claim: 'emergency-sell-runs-in-request',
            correct: { answeredWithin1s: true, jobId: true },
            actual: { answeredWithin1s, jobId: jobIdOf(p) !== null },
        });
        await driveChain(sc, { mode: 'land', until: () => p.done() && buyRow(sc)?.status === 'sold', what: 'the sell landing and the request answering' });
    });

    it('double-submit-sells-twice: two presses run without one shared job', { timeout: 120_000 }, async (ctx) => {
        const sc = await ethScenario();
        await heldPosition(sc);
        const d = await openEmergencyDash(sc);
        const from = sc.node.submitted.length;
        const p1 = d.press();
        const p2 = d.press();
        await driveChain(sc, {
            mode: 'land',
            until: () => p1.done() && p2.done() && buyRow(sc)?.status === 'sold',
            what: 'both presses answering and the position sold',
        });
        await stepFor(30_000);
        const ids = [jobIdOf(p1), jobIdOf(p2)];
        const sells = new Set(decodedSells(sc, from).map((x) => x.s.tx.nonce)).size;
        // closes-finding: AUD-API-004
        fixedBug(ctx, 'AUD-API-004', {
            claim: 'double-submit-sells-twice',
            correct: { oneJob: true, sellsOfPosition: 1 },
            actual: { oneJob: ids[0] !== null && ids[0] === ids[1], sellsOfPosition: sells },
        });
    });

    it(
        'emergency-sell-uses-routine-settings: the emergency sell carries the routine floor, attempts, gas multiplier, leg and lane',
        { timeout: 180_000 },
        async (ctx) => {
            const sc = await ethScenario();
            const pos = await heldPosition(sc);
            const quote = await stepUntil(
                sc.graph.exitEngine.sellQuoteForFloor(
                    sc.ctx,
                    { dex: sc.dex, tokenAddress: sc.token, feeTier: null, ref: { kind: 'trade', tradeId: pos.tradeId } },
                    pos.bought,
                ),
            );
            expect(quote).not.toBeNull();
            const expectedFloor = floorFromQuote(must(quote, 'quote'), EMERGENCY_SLIPPAGE_BPS);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const p = d.press();
            // Every bundle misses: the private attempts are counted up to the end of the private escalation.
            await driveChain(sc, {
                mode: 'miss',
                until: () => opEntries('exit.private.not-landed', fromLog).length > 0,
                what: 'the private escalation of the emergency sell ending',
                maxVirtualMs: 400_000,
            });
            const sells = decodedSells(sc, from);
            const first = sells[0];
            const privateAttempts = sells.filter((x) => x.s.route === 'bundle').length;
            const dispatch = recordedLogs()
                .slice(fromLog)
                .find((l) => l.msg === 'Dispatching TX via MEV strategy');
            const exit = sc.graph.exitEngine;
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'emergency-sell-uses-routine-settings',
                correct: { floorIs15Pct: true, privateAttempts: 1, gasMultiplier: sc.ctx.chain.antiRug.gasMultiplier, leg: 'antirug-sell', lane: 'priority' },
                actual: {
                    floorIs15Pct: first?.d.minOut === expectedFloor,
                    privateAttempts,
                    gasMultiplier: dispatch?.obj?.gasMultiplier,
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    leg: exit.exitLegForReason('operator-emergency' as never),
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                    lane: exit.nonceLockOptsForExit('operator-emergency' as never, 'sell').lane,
                },
            });
            expect(p.done()).toBe(true);
        },
    );

    it(
        'emergency-taxed-v2-floor-not-net: a V2 position with a measured 5% sell tax gets the routine floor of the net quote, not the 15% one',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await ethScenario();
            sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', ({ args }) => {
                if (String(args[1]).toLowerCase() !== sc.token.toLowerCase()) return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 0n, 0]));
                return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 500n, 7]));
            });
            const pos = await heldPosition(sc);
            const net = v2AmountOut((pos.bought * 9_500n) / 10_000n, sc.reserves.token, sc.reserves.weth);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const p = d.press();
            await driveChain(sc, { mode: 'land', until: () => p.done() && buyRow(sc)?.status === 'sold', what: 'the emergency sell landing' });
            const first = decodedSells(sc, from)[0];
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'emergency-taxed-v2-floor-not-net',
                correct: { minOut: floorFromQuote(net, EMERGENCY_SLIPPAGE_BPS).toString() },
                actual: { minOut: first?.d.minOut.toString() ?? null },
            });
        },
    );

    it(
        'no-per-position-budget: a position held past its budget is not given up, and its sell signs once the wallet frees',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await ethScenario(SWAP_WAIT_OUTLASTS_BUDGET);
            const a = await heldShortAllowance(sc);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const p = d.press();
            // A's exit-time approval is submitted: a test op queues on the wallet so it holds it once the approval lands.
            await driveChain(sc, { mode: 'land', until: () => approvalsOf(sc, sc.token, from).length > 0, what: "A's exit-time approval" });
            const holder = await holdWalletLock(sc);
            await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: 'the test op holding the wallet after the approval' });
            const approvedAt = Date.now();
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() - approvedAt >= ETH_BUDGET_MS + 5_000,
                what: "A's budget passing",
                maxVirtualMs: ETH_BUDGET_MS + 10_000,
            });
            const atExpiry = await readJob(d, jobIdOf(p));
            const aAtExpiry = positionOf(atExpiry.job, a.tradeId);
            const aSellsBefore = sellsOfToken(sc, sc.token, sellRouterOf(sc), from).length;
            holder.release();
            await driveChain(sc, {
                mode: 'land',
                until: () => p.done() && (atExpiry.job !== null || buyRow(sc)?.status === 'sold'),
                what: 'the request or job going on after the holder released',
                maxVirtualMs: 300_000,
            });
            await stepFor(30_000);
            const aSells = sellsOfToken(sc, sc.token, sellRouterOf(sc), from).length - aSellsBefore;
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'no-per-position-budget',
                correct: { aState: 'failed-held', aReason: 'budget-expired', jobFinishedWhileWalletHeld: true, aSellsAfterExpiry: 0 },
                actual: {
                    aState: aAtExpiry?.state ?? null,
                    aReason: aAtExpiry?.reason ?? null,
                    jobFinishedWhileWalletHeld: atExpiry.job?.status === 'finished',
                    aSellsAfterExpiry: aSells,
                },
            });
        },
    );

    it(
        'budget-runs-from-first-acquisition: an approval-then-sell position has no budget from its approval acquisition, and its swap signs late',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await ethScenario(SWAP_WAIT_OUTLASTS_BUDGET);
            const a = await heldShortAllowance(sc);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const p = d.press();
            await driveChain(sc, { mode: 'land', until: () => approvalsOf(sc, sc.token, from).length > 0, what: "the position's exit-time approval" });
            const holder = await holdWalletLock(sc);
            await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: 'the test op holding the wallet after the approval' });
            const at = Date.now();
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() - at >= ETH_BUDGET_MS + 5_000,
                what: 'the budget passing',
                maxVirtualMs: ETH_BUDGET_MS + 10_000,
            });
            const job = await readJob(d, jobIdOf(p));
            const pos = positionOf(job.job, a.tradeId);
            holder.release();
            await driveChain(sc, {
                mode: 'land',
                until: () => p.done() && (job.job !== null || buyRow(sc)?.status === 'sold'),
                what: 'the request or job going on',
                maxVirtualMs: 300_000,
            });
            await stepFor(30_000);
            const swapSigned = sellsOfToken(sc, sc.token, sellRouterOf(sc), from).length > 0;
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'budget-runs-from-first-acquisition',
                correct: { budgetStartedAt: 'approval-acquisition', swapSigned: false, state: 'failed-held', reason: 'budget-expired' },
                actual: { budgetStartedAt: pos?.budgetStartedAt ?? null, swapSigned, state: pos?.state ?? null, reason: pos?.reason ?? null },
            });
        },
    );

    it('budget-expiry-after-broadcast-final: a sell broadcast and settling past its budget has no job record', { timeout: 240_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
        const { node } = sc;
        expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
        node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        node.mine({ include: [] });
        node.mine({ include: [] });
        await waitAntiRugArmed(sc);
        const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
        installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
        const seenAt = new Map<string, number>();
        const held = new Set<string>();
        const router = getAddress(sc.dex.swapRouterAddress);
        const isSell = (s: Submitted): boolean => s.tx.to !== null && getAddress(s.tx.to) === router && decodeSellRaw(s.raw, router, sc.token) !== null;
        const d = await openEmergencyDash(sc);
        const from = node.submitted.length;
        const p = d.press();
        let holding = true;
        await drivePublic(sc, {
            forMs: 60_000,
            blockMs: BASE_BLOCK_MS,
            held,
            seenAt,
            until: () => node.submitted.slice(from).some(isSell),
            holdIf: (s) => holding && isSell(s),
        });
        const sentAt = Date.now();
        await drivePublic(sc, { forMs: BASE_BUDGET_MS + 5_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: (s) => holding && isSell(s) });
        expect(Date.now() - sentAt).toBeGreaterThanOrEqual(BASE_BUDGET_MS);
        const atExpiry = await readJob(d, jobIdOf(p));
        // The node mines the sell (and any replacement) from here on.
        holding = false;
        held.clear();
        await drivePublic(sc, {
            forMs: 120_000,
            blockMs: BASE_BLOCK_MS,
            held,
            seenAt,
            until: () => buyRow(sc)?.status === 'sold' && (p.done() || atExpiry.job !== null),
        });
        await drivePublic(sc, { forMs: 10_000, blockMs: BASE_BLOCK_MS, held, seenAt });
        const final = await readJob(d, jobIdOf(p));
        const pos = positionOf(final.job, tradeId);
        // closes-finding: AUD-API-004
        fixedBug(ctx, 'AUD-API-004', {
            claim: 'budget-expiry-after-broadcast-final',
            correct: { jobRead: true, atExpiry: 'settling', finalState: 'sold', late: true },
            actual: {
                jobRead: final.job !== null,
                atExpiry: positionOf(atExpiry.job, tradeId)?.state ?? null,
                finalState: pos?.state ?? null,
                late: pos?.late ?? null,
            },
        });
    });

    it('no-job-progress: there is no GET of a running Emergency Sell All job', { timeout: 120_000 }, async (ctx) => {
        const sc = await ethScenario();
        const pos = await heldPosition(sc);
        const d = await openEmergencyDash(sc);
        const at = Date.now();
        const p = d.press();
        await driveChain(sc, { mode: 'miss', until: () => p.done() || Date.now() - at >= 2_000, what: 'two seconds after the press' });
        const r = await readJob(d, jobIdOf(p));
        const states = r.job?.positions.filter((x) => x.tradeId === pos.tradeId).map((x) => typeof x.state === 'string') ?? [];
        // closes-finding: AUD-API-004
        fixedBug(ctx, 'AUD-API-004', {
            claim: 'no-job-progress',
            correct: { jobRead: true, positionReported: [true] },
            actual: { jobRead: r.job !== null, positionReported: states },
        });
        await driveChain(sc, { mode: 'land', until: () => p.done() && buyRow(sc)?.status === 'sold', what: 'the sell landing' });
    });

    it(
        'emergency-approval-uses-routine-leg: in a base-fee spike between the two ceilings, the emergency exit-time approval is refused at the routine ceiling and no sell goes out',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await ethScenario();
            await heldShortAllowance(sc);
            // The latest base fee: 200 gwei, above ETH_MAX_GAS_PRICE_GWEI (100), below ETH_ANTIRUG_MAX_GAS_PRICE_GWEI (300).
            sc.node.mine({ include: [], baseFeePerGas: 200n * GWEI });
            const routineCeiling = gweiWei(must(process.env.ETH_MAX_GAS_PRICE_GWEI, 'process.env.ETH_MAX_GAS_PRICE_GWEI'));
            expect(routineCeiling).toBe(100n * GWEI);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const at = Date.now();
            d.press();
            const spike = (): void => void sc.node.mine({ include: [], baseFeePerGas: 200n * GWEI });
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() - at >= 120_000 || sellsOfToken(sc, sc.token, sellRouterOf(sc), from).length > 0,
                what: 'the emergency approval and sell, or two minutes',
                maxVirtualMs: 130_000,
            });
            spike();
            const approvals = approvalsOf(sc, sc.token, from);
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'emergency-approval-uses-routine-leg',
                correct: { approvalSent: true, approvalMaxFeeAboveRoutineCeiling: true, sellSent: true },
                actual: {
                    approvalSent: approvals.length > 0,
                    approvalMaxFeeAboveRoutineCeiling: approvals.some((s) => (s.tx.maxFeePerGas ?? s.tx.gasPrice ?? 0n) > routineCeiling),
                    sellSent: sellsOfToken(sc, sc.token, sellRouterOf(sc), from).length > 0,
                },
            });
        },
    );

    it(
        'emergency-takes-over-settling-public-buy: Emergency Sell All waits behind a settling public buy and never signs on its nonce',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            const routineCeiling = gweiWei(must(process.env.BASE_MAX_GAS_PRICE_GWEI, 'process.env.BASE_MAX_GAS_PRICE_GWEI'));
            const seenAt = new Map<string, number>();
            const held = new Set<string>();
            // T: the scenario token, bought, armed and approved.
            node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            await listen(sc);
            const { buy: tBuy } = await buyAndMine(sc);
            node.mine({ include: [] });
            node.mine({ include: [] });
            await waitAntiRugArmed(sc);
            const tTradeId = must(buyRow(sc), 'buyRow(sc)').id;
            installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            // U: a second token on base's V2 DEX, sniped 31 s later; its buy is public and held unmined.
            const u = secondV2Launch(sc);
            node.setRead(u.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            await u.listen();
            await drivePublic(sc, { forMs: 31_000, blockMs: BASE_BLOCK_MS, held, seenAt });
            const uRouter = getAddress(u.dex.routerAddress);
            const isUBuy = (s: Submitted): boolean => s.tx.to !== null && getAddress(s.tx.to) === uRouter && s.tx.value > 0n;
            await u.fire();
            await drivePublic(sc, { forMs: 60_000, blockMs: BASE_BLOCK_MS, held, seenAt, until: () => node.submitted.some(isUBuy), holdIf: isUBuy });
            const uBuy = must(node.submitted.find(isUBuy), 'node.submitted.find(isUBuy)');
            expect(uBuy.route).toBe('public');
            expect(must(uBuy.tx.maxFeePerGas, 'uBuy.tx.maxFeePerGas') * 2n).toBeLessThan(routineCeiling);
            expect(node.minedCount(sc.wallet.address)).toBe(uBuy.tx.nonce);
            const buySentAt = must(seenAt.get(uBuy.hash), 'seenAt.get(uBuy.hash)');
            // Emergency Sell All for T while the buy's first settle wait still runs.
            const d = await openEmergencyDash(sc);
            const from = node.submitted.length;
            const alertFrom = recordedAlerts().length;
            const p = d.press();
            const router = getAddress(sc.dex.swapRouterAddress);
            const tSell = (): Submitted | undefined =>
                node.submitted.slice(from).find((s) => s.tx.to !== null && getAddress(s.tx.to) === router && decodeSellRaw(s.raw, router, sc.token) !== null);
            // A bounded window inside the buy's first wait (PUBLIC_TX_WAIT_MS 60 s from its send).
            const windowMs = Math.max(0, buySentAt + 50_000 - Date.now());
            await drivePublic(sc, { forMs: windowMs, blockMs: BASE_BLOCK_MS, held, seenAt, until: () => tSell() !== undefined, holdIf: isUBuy });
            await drivePublic(sc, { forMs: 20_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: isUBuy });
            const sell = tSell();
            const job = await readJob(d, jobIdOf(p));
            const intent = sc.graph.db.prepare('SELECT state FROM buy_intents WHERE token = ? ORDER BY id DESC').get(u.token) as { state: string } | undefined;
            const preempted = opEntries('buy.preempted-by-antirug').find((o) => String(o.token).toLowerCase() === u.token.toLowerCase());
            // closes-finding: AUD-API-004
            fixedBug(ctx, 'AUD-API-004', {
                claim: 'emergency-takes-over-settling-public-buy',
                correct: {
                    emergencySellSignedOnBuyNonce: true,
                    bidAtLeast1125: true,
                    withinAntirugCeiling: true,
                    buyPreempted: true,
                    intentState: 'not-landed',
                    positionState: 'sold',
                    alertsNamingBoth: 1,
                },
                actual: {
                    emergencySellSignedOnBuyNonce: sell?.tx.nonce === uBuy.tx.nonce,
                    bidAtLeast1125:
                        sell !== undefined &&
                        bumped(uBuy.tx.maxFeePerGas, sell.tx.maxFeePerGas) &&
                        bumped(uBuy.tx.maxPriorityFeePerGas, sell.tx.maxPriorityFeePerGas),
                    withinAntirugCeiling: sell !== undefined && (sell.tx.maxFeePerGas ?? 0n) <= antiRugCeiling,
                    buyPreempted: preempted !== undefined,
                    intentState: intent?.state ?? null,
                    positionState: positionOf(job.job, tTradeId)?.state ?? null,
                    alertsNamingBoth:
                        sell === undefined
                            ? 0
                            : recordedAlerts()
                                  .slice(alertFrom)
                                  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                                  .filter((a) => String(a.message).includes(uBuy.hash) && String(a.message).includes(sell.hash)).length,
                },
            });
        },
    );
});

// Plain cases of the job's mechanisms (plan 24-18 Task 6). Named-mutation RED runs are not done under D-120.
describe('AUD-API-004 plain cases: what a job position reads, and outcomes that are not failed exits', () => {
    function failureState(sc: Scenario, tradeId: number): { count: number; status: string | null } {
        const row = sc.graph.db.prepare('SELECT exit_failure_count AS count, exit_status AS status FROM exit_state WHERE trade_id = ?').get(tradeId) as
            { count: number; status: string | null } | undefined;
        return { count: row?.count ?? -1, status: row?.status ?? null };
    }

    it(
        '(a) with the wallet stuck takeoverBlocked behind an anti-rug transaction, the position reads blocked with the stuck nonce and owner op and spends no budget; (b) it sells once the mark clears',
        { timeout: 300_000 },
        async () => {
            const sc = await ethScenario({ NONCE_LOCK_PRIORITY_WAIT_MS: '600000' });
            const pos = await heldPosition(sc);
            const getStuck = await stuckWallets();
            const d = await openEmergencyDash(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const from = sc.node.submitted.length;
            const walletSends = (): Submitted[] => sc.node.submitted.slice(from).filter((x) => senderOf(x) === wallet);
            // A test op holding the wallet as antirug.sell settles a public transaction on the anti-rug leg that never
            // mines: its first wait, a valid self-replacement (never mined either), then a base fee of 400 gwei, above
            // ETH_ANTIRUG_MAX_GAS_PRICE_GWEI (300): no valid replacement fits and 24-12 marks the wallet takeoverBlocked.
            const op = await settleTestTx(sc, { op: 'antirug.sell', lane: 'priority', leg: 'antirug-sell', maxFeeWei: 30n * GWEI, tipWei: 2n * GWEI });
            await blocksAt(sc, () => op.sent() !== null, 10_000);
            const stuck = must(op.sent(), 'op.sent()');
            sc.node.neverMine(stuck.hash);
            await blocksAt(sc, () => walletSends().length === 2, 90_000);
            sc.node.neverMine(must(walletSends()[1], 'walletSends()[1]').hash);
            await blocksAt(sc, () => getStuck().some((w) => w.takeoverBlocked), 120_000, 400n);
            expect(getStuck()).toEqual([expect.objectContaining({ nonce: stuck.nonce, takeoverBlocked: true, ownerOp: 'antirug.sell' })]);

            const p = d.press();
            const at = Date.now();
            await blocksAt(sc, () => p.done() && Date.now() - at >= 20_000, 30_000, 400n);
            const blocked = await readJob(d, jobIdOf(p));
            expect(positionOf(blocked.job, pos.tradeId)).toEqual(
                expect.objectContaining({ state: 'blocked', reason: `wallet-stuck on nonce ${stuck.nonce} (held by antirug.sell)`, budgetStartedAt: null }),
            );
            expect(blocked.job?.status).toBe('running');
            expect(sellsSince(sc, from)).toEqual([]);

            // (b) The base fee falls to 20 gwei: the settle's next replacement is valid, takeoverBlocked turns false,
            // the replacement mines and the mark is dropped; the job attempts the position again and sells it.
            await blocksAt(sc, () => walletSends().length === 3, 60_000, 20n);
            expect(getStuck()).toEqual([expect.objectContaining({ nonce: stuck.nonce, takeoverBlocked: false })]);
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the blocked position selling once the mark cleared' });
            await stepFor(3_000);
            const done = await readJob(d, jobIdOf(p));
            expect(positionOf(done.job, pos.tradeId)).toEqual(expect.objectContaining({ state: 'sold', budgetStartedAt: 'sell-acquisition' }));
            expect(done.job?.status).toBe('finished');
            expect(op.value()).toMatchObject({ kind: 'mined', hash: must(walletSends()[2], 'walletSends()[2]').hash });
            expect(sellsSince(sc, from).map((x) => x.tx.nonce)).toEqual([stuck.nonce + 1]);
            expect(getStuck()).toEqual([]);
        },
    );

    it(
        "(c) a public buy stuck at the routine ceiling (takeoverBlocked false) blocks no position: the job's sell takes the stuck nonce over",
        { timeout: 300_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const routineCeiling = gweiWei(must(process.env.BASE_MAX_GAS_PRICE_GWEI, 'process.env.BASE_MAX_GAS_PRICE_GWEI'));
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            const seenAt = new Map<string, number>();
            const held = new Set<string>();
            node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            node.mine({ include: [] });
            node.mine({ include: [] });
            await waitAntiRugArmed(sc);
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            const getStuck = await stuckWallets();
            // A test op settles a public buy-leg transaction at 4.8 gwei, held unmined, and the base fee rises to 6 gwei,
            // above BASE_MAX_GAS_PRICE_GWEI (5) and below BASE_ANTIRUG_MAX_GAS_PRICE_GWEI (15): no valid replacement fits
            // under the routine ceiling, so at its wait bound the wallet is marked stuck, with takeoverBlocked false (only
            // an anti-rug-leg transaction blocks takeovers).
            const op = await settleTestTx(sc, { op: 'test.buy', lane: 'routine', leg: 'buy', kind: 'buy', maxFeeWei: 4_800_000_000n, tipWei: 500_000_000n });
            const holdStuck = (x: Submitted): boolean => x.hash === op.sent()?.hash;
            await drivePublic(sc, { forMs: 10_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdStuck, until: () => op.sent() !== null });
            node.mine({ include: [], baseFeePerGas: 6n * GWEI });
            await drivePublic(sc, { forMs: 90_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdStuck, until: () => getStuck().length > 0 });
            expect((must(must(op.sent(), 'op.sent()').maxFeePerGas, 'op.sent().maxFeePerGas') * 1125n) / 1000n).toBeGreaterThan(routineCeiling);
            expect(getStuck()).toEqual([expect.objectContaining({ nonce: must(op.sent(), 'op.sent()').nonce, takeoverBlocked: false })]);

            const d = await openEmergencyDash(sc);
            const from = node.submitted.length;
            const p = d.press();
            const router = getAddress(sc.dex.swapRouterAddress);
            const tSell = (): Submitted | undefined =>
                node.submitted.slice(from).find((x) => x.tx.to !== null && getAddress(x.tx.to) === router && decodeSellRaw(x.raw, router, sc.token) !== null);
            await drivePublic(sc, { forMs: 60_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdStuck, until: () => tSell() !== undefined });
            const early = await readJob(d, jobIdOf(p));
            await drivePublic(sc, {
                forMs: 60_000,
                blockMs: BASE_BLOCK_MS,
                held,
                seenAt,
                holdIf: holdStuck,
                until: () => buyRow(sc)?.status === 'sold' && op.done(),
            });
            await drivePublic(sc, { forMs: 4_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdStuck });
            const done = await readJob(d, jobIdOf(p));
            const sell = must(tSell(), 'tSell()');
            expect(sell.tx.nonce).toBe(must(op.sent(), 'op.sent()').nonce);
            expect(
                bumped(must(op.sent(), 'op.sent()').maxFeePerGas, sell.tx.maxFeePerGas) &&
                    bumped(must(op.sent(), 'op.sent()').maxPriorityFeePerGas, sell.tx.maxPriorityFeePerGas),
            ).toBe(true);
            expect(must(sell.tx.maxFeePerGas, 'sell.tx.maxFeePerGas')).toBeLessThanOrEqual(antiRugCeiling);
            expect(node.statusOf(sell.hash)).toBe('mined');
            expect(positionOf(early.job, tradeId)?.state).not.toBe('blocked');
            expect(positionOf(done.job, tradeId)).toEqual(expect.objectContaining({ state: 'sold', txHash: sell.hash }));
            expect(op.value()).toMatchObject({ kind: 'preempted-by-antirug', takeoverHash: sell.hash, takenBy: 'operator.emergency-sell' });
        },
    );

    it(
        '(e) a budget expired before a takeover body runs: the body signs nothing, the grant is left unsettled and the settling transaction keeps its nonce',
        { timeout: 300_000 },
        async () => {
            const sc = await ethScenario(SWAP_WAIT_OUTLASTS_BUDGET);
            const a = await heldShortAllowance(sc);
            const d = await openEmergencyDash(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const p = d.press();
            // T's approval wrap runs first (its budget starts there) and its approval lands; a test op queued meanwhile
            // then holds the wallet, so T's swap acquisition (operator.emergency-sell) waits behind it past the budget.
            await driveChain(sc, { mode: 'land', until: () => approvalsOf(sc, sc.token, from).length > 0, what: "T's exit-time approval" });
            let open!: () => void;
            const gate = new Promise<void>((r) => (open = r));
            const op = await settleTestTx(sc, { op: 'test.holder', lane: 'priority', leg: 'buy', kind: 'buy', maxFeeWei: 30n * GWEI, tipWei: 2n * GWEI, gate });
            await driveChain(sc, { mode: 'land', until: () => op.holding(), what: 'the test op holding the wallet after the approval' });
            const heldAt = Date.now();
            await driveChain(sc, {
                mode: 'land',
                until: () => Date.now() - heldAt >= ETH_BUDGET_MS + 5_000,
                what: "T's budget passing",
                maxVirtualMs: ETH_BUDGET_MS + 10_000,
            });
            const expired = await readJob(d, jobIdOf(p));
            expect(positionOf(expired.job, a.tradeId)).toEqual(
                expect.objectContaining({ state: 'failed-held', reason: 'budget-expired', budgetStartedAt: 'approval-acquisition' }),
            );
            // The test op now sends its public transaction; its settle's first wait lends the nonce to T's queued
            // eligible acquisition, whose body finds the budget expired and returns without signing.
            open();
            await blocksAt(sc, () => opEntries('tx.takeover.returned', fromLog).length > 0, 30_000);
            const sent = must(op.sent(), 'op.sent()');
            sc.node.mine({ include: [sent.hash] });
            await blocksAt(sc, () => op.done(), 60_000);
            await stepFor(3_000);
            expect(opEntries('tx.takeover.lend', fromLog).length).toBeGreaterThanOrEqual(1);
            expect(opEntries('tx.takeover.returned', fromLog).map((o) => o.status)).toEqual(['unused']);
            expect(sellsOfToken(sc, sc.token, sellRouterOf(sc), from)).toEqual([]);
            expect(sc.node.submitted.filter((x) => senderOf(x) === wallet && x.tx.nonce === sent.nonce).map((x) => x.hash)).toEqual([sent.hash]);
            expect(op.value()).toMatchObject({ kind: 'mined', hash: sent.hash });
            const final = await readJob(d, jobIdOf(p));
            expect(positionOf(final.job, a.tradeId)).toEqual(expect.objectContaining({ state: 'failed-held', reason: 'budget-expired' }));
            expect(opEntries('nonce.lock.reentrant', fromLog)).toEqual([]);
        },
    );

    it(
        '(f) AC-24: a job position queued behind a settling anti-rug sell reads waiting-for-wallet naming antirug.sell, never blocked, and signs on the next nonce once that sell mines',
        { timeout: 400_000 },
        async () => {
            const { sc, node, u, tTradeId, uTradeId, seenAt, held, tSells, uSells } = await twoBasePositions();
            const getStuck = await stuckWallets();
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            const from = node.submitted.length;
            // U's anti-rug sell goes out public, below the anti-rug ceiling, and is held unmined in its first wait.
            const ar = await dispatchAntiRug(sc, u.dex, u.token, null, uTradeId);
            let holding = true;
            const holdU = (x: Submitted): boolean => holding && uSells(from).some((y) => y.hash === x.hash);
            await drivePublic(sc, { forMs: 30_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdU, until: () => uSells(from).length > 0 });
            const uSell = must(uSells(from)[0], 'uSell');
            expect(uSell.route).toBe('public');
            expect(must(uSell.tx.maxFeePerGas, 'uSell.tx.maxFeePerGas')).toBeLessThan(antiRugCeiling);
            const d = await openEmergencyDash(sc);
            const p = d.press();
            const states: string[] = [];
            let waiting: { state: string; reason: string | null } | null = null;
            for (let i = 0; i < 4; i++) {
                await drivePublic(sc, { forMs: 4_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdU });
                const r = await readJob(d, jobIdOf(p));
                const t = positionOf(r.job, tTradeId);
                if (t) states.push(t.state);
                if (t?.state === 'waiting-for-wallet') waiting = t;
            }
            expect(Date.now() - must(seenAt.get(uSell.hash), 'seenAt.get(uSell.hash)')).toBeLessThan(60_000);
            expect(waiting).toEqual(expect.objectContaining({ state: 'waiting-for-wallet', reason: 'antirug.sell' }));
            expect(getStuck()).toEqual([]);
            expect(tSells(from)).toEqual([]);
            // U's sell mines; T's sell is signed on the next nonce and T sells.
            holding = false;
            held.clear();
            await drivePublic(sc, { forMs: 240_000, blockMs: BASE_BLOCK_MS, held, seenAt, until: () => buyRow(sc)?.status === 'sold' && ar.settled() });
            await drivePublic(sc, { forMs: 4_000, blockMs: BASE_BLOCK_MS, held, seenAt });
            const done = await readJob(d, jobIdOf(p));
            expect(states).not.toContain('blocked');
            expect(node.statusOf(uSell.hash)).toBe('mined');
            expect(tSells(from).map((x) => x.tx.nonce)).toEqual([uSell.tx.nonce + 1]);
            expect(positionOf(done.job, tTradeId)).toEqual(expect.objectContaining({ state: 'sold', txHash: must(tSells(from)[0], 'tSells(from)[0]').hash }));
            expect(ar.result()).toBe(true);
        },
    );

    it(
        "(g) AC-24 mirror: an anti-rug exit dispatched while the job's sell settles signs nothing on that nonce and sells on the next one after it",
        { timeout: 400_000 },
        async () => {
            const { sc, node, u, tTradeId, uTradeId, seenAt, held, tSells, uSells } = await twoBasePositions();
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            const wallet = sc.wallet.address.toLowerCase();
            const d = await openEmergencyDash(sc);
            const from = node.submitted.length;
            const p = d.press();
            // The job's sell of T goes out public, below the anti-rug ceiling, and is held unmined in its first wait.
            let holding = true;
            const holdT = (x: Submitted): boolean => holding && tSells(from).some((y) => y.hash === x.hash);
            await drivePublic(sc, { forMs: 60_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdT, until: () => tSells(from).length > 0 });
            const tSell = must(tSells(from)[0], 'tSell');
            expect(tSell.route).toBe('public');
            expect(must(tSell.tx.maxFeePerGas, 'tSell.tx.maxFeePerGas')).toBeLessThan(antiRugCeiling);
            // Then the anti-rug exit of U, through exitTrigger.ts, on the same wallet.
            const ar = await dispatchAntiRug(sc, u.dex, u.token, null, uTradeId);
            await drivePublic(sc, { forMs: 20_000, blockMs: BASE_BLOCK_MS, held, seenAt, holdIf: holdT });
            expect(Date.now() - must(seenAt.get(tSell.hash), 'seenAt.get(tSell.hash)')).toBeLessThan(60_000);
            expect(uSells(from)).toEqual([]);
            expect(
                node.submitted
                    .slice(from)
                    .filter((x) => senderOf(x) === wallet && x.tx.nonce === tSell.tx.nonce)
                    .map((x) => x.hash),
            ).toEqual([tSell.hash]);
            holding = false;
            held.clear();
            await drivePublic(sc, {
                forMs: 240_000,
                blockMs: BASE_BLOCK_MS,
                held,
                seenAt,
                until: () => ar.settled() && uSells(from).some((x) => node.statusOf(x.hash) === 'mined'),
            });
            await drivePublic(sc, { forMs: 4_000, blockMs: BASE_BLOCK_MS, held, seenAt });
            const done = await readJob(d, jobIdOf(p));
            expect(node.statusOf(tSell.hash)).toBe('mined');
            expect(positionOf(done.job, tTradeId)).toEqual(expect.objectContaining({ state: 'sold', txHash: tSell.hash }));
            expect(uSells(from).map((x) => x.tx.nonce)).toEqual([tSell.tx.nonce + 1]);
            expect(ar.result()).toBe(true);
        },
    );

    // Since c7e27299 (AUD-TX-047, D-423): the wrap's re-sent approval is the same transaction (same token,
    // spender, amount), so approve-at-buy reads it as its own approval landed under the taker's hash
    // (approval.at-buy.settled, alerted once as tx.takeover.same-transaction), not preempted.
    it(
        '(h) an Emergency Sell All approval wrap is lent the nonce of a settling approve-at-buy: it re-sends the approval on it, approve-at-buy ends with that re-sent approval landed as its own, with no failure and no retry, and the sell follows on the next nonce',
        { timeout: 300_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v3', overrides: { ...LOOPBACK_DASHBOARD_ENV } });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
            const routineCeiling = gweiWei(must(process.env.BASE_MAX_GAS_PRICE_GWEI, 'process.env.BASE_MAX_GAS_PRICE_GWEI'));
            const antiRugCeiling = gweiWei(must(process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI, 'process.env.BASE_ANTIRUG_MAX_GAS_PRICE_GWEI'));
            node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            const seenAt = new Map<string, number>();
            const held = new Set<string>();
            await listen(sc);
            const fromLog = recordedLogs().length;
            const { buy } = await buyAndMine(sc);
            node.mine({ include: [] });
            node.mine({ include: [] });
            await waitAntiRugArmed(sc, { approveAtBuy: 'leave' });
            const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
            installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
            const tApprovals = (): Submitted[] => node.submitted.filter((x) => isApproveOf(x, sc.token));
            let holding = true;
            const holdAtBuy = (x: Submitted): boolean => holding && tApprovals()[0]?.hash === x.hash;
            await drivePublic(sc, { forMs: 30_000, blockMs: BASE_BLOCK_MS, held, seenAt, until: () => tApprovals().length > 0, holdIf: holdAtBuy });
            const atBuy = must(tApprovals()[0], 'atBuy');
            expect(atBuy.route).toBe('public');
            expect(must(atBuy.tx.maxFeePerGas, 'atBuy.tx.maxFeePerGas') * 4n).toBeLessThan(routineCeiling);
            expect(node.minedCount(sc.wallet.address)).toBe(atBuy.tx.nonce);
            const failures = (): number =>
                (sc.graph.db.prepare('SELECT exit_failure_count AS n FROM exit_state WHERE trade_id = ?').get(tradeId) as { n: number | null } | undefined)
                    ?.n ?? 0;
            const failuresBefore = failures();
            const d = await openEmergencyDash(sc);
            const from = node.submitted.length;
            const p = d.press();
            await drivePublic(sc, {
                forMs: 40_000,
                blockMs: BASE_BLOCK_MS,
                held,
                seenAt,
                holdIf: holdAtBuy,
                until: () => tApprovals().some((x) => x.tx.nonce === atBuy.tx.nonce && x.hash !== atBuy.hash),
            });
            const resent = tApprovals().find((x) => x.tx.nonce === atBuy.tx.nonce && x.hash !== atBuy.hash);
            expect(resent).toBeDefined();
            expect(Date.now() - must(seenAt.get(atBuy.hash), 'seenAt.get(atBuy.hash)')).toBeLessThan(60_000);
            holding = false;
            held.clear();
            await drivePublic(sc, {
                forMs: 240_000,
                blockMs: BASE_BLOCK_MS,
                held,
                seenAt,
                until: () =>
                    buyRow(sc)?.status === 'sold' &&
                    opEntries('approval.at-buy.settled', fromLog).length +
                        opEntries('approval.preempted-by-antirug', fromLog).length +
                        opEntries('approval.at-buy.failed', fromLog).length >
                        0,
            });
            await drivePublic(sc, { forMs: 4_000, blockMs: BASE_BLOCK_MS, held, seenAt });
            const router = getAddress(sc.dex.swapRouterAddress);
            const sell = node.submitted
                .slice(from)
                .find((x) => x.tx.to !== null && getAddress(x.tx.to) === router && decodeSellRaw(x.raw, router, sc.token) !== null);
            const done = await readJob(d, jobIdOf(p));
            expect(
                bumped(atBuy.tx.maxFeePerGas, must(resent, 'resent').tx.maxFeePerGas) &&
                    bumped(atBuy.tx.maxPriorityFeePerGas, must(resent, 'resent').tx.maxPriorityFeePerGas),
            ).toBe(true);
            expect(must(must(resent, 'resent').tx.maxFeePerGas, 'resent.tx.maxFeePerGas')).toBeLessThanOrEqual(antiRugCeiling);
            expect(node.statusOf(must(resent, 'resent').hash)).toBe('mined');
            expect(opEntries('approval.at-buy.settled', fromLog)).toEqual([expect.objectContaining({ tradeId, hash: must(resent, 'resent').hash })]);
            expect(opEntries('tx.takeover.same-transaction', fromLog)).toEqual([
                expect.objectContaining({ nonce: atBuy.tx.nonce, hash: must(resent, 'resent').hash, takenBy: 'operator.emergency-approve' }),
            ]);
            expect(opEntries('approval.preempted-by-antirug', fromLog)).toEqual([]);
            expect(opEntries('approval.at-buy.failed', fromLog)).toEqual([]);
            expect(tApprovals().filter((x) => node.submitted.indexOf(x) >= from && x.hash !== must(resent, 'resent').hash)).toEqual([]);
            expect(sell?.tx.nonce).toBe(atBuy.tx.nonce + 1);
            expect(positionOf(done.job, tradeId)).toEqual(
                expect.objectContaining({ state: 'sold', txHash: must(sell, 'sell').hash, budgetStartedAt: 'approval-acquisition' }),
            );
            expect(failures()).toBe(failuresBefore);
            expect(opEntries('nonce.lock.reentrant')).toEqual([]);
        },
    );

    it(
        '(d) a position waiting behind a test op holding the wallet reads waiting-for-wallet naming that op, then sells once the op releases',
        { timeout: 180_000 },
        async () => {
            const sc = await ethScenario();
            const pos = await heldPosition(sc);
            const holder = await holdWalletLock(sc, 'test.holder');
            await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: 'the test op holding the wallet' });
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const p = d.press();
            const at = Date.now();
            await driveChain(sc, { mode: 'land', until: () => p.done() && Date.now() - at >= 3_000, what: 'three seconds after the press' });
            const waiting = await readJob(d, jobIdOf(p));
            expect(positionOf(waiting.job, pos.tradeId)).toEqual(
                expect.objectContaining({ state: 'waiting-for-wallet', reason: 'test.holder', budgetStartedAt: null }),
            );
            expect(waiting.job?.status).toBe('running');
            expect(sc.node.submitted.slice(from)).toEqual([]);
            holder.release();
            await driveChain(sc, { mode: 'land', until: () => buyRow(sc)?.status === 'sold', what: 'the emergency sell landing after the release' });
            await stepFor(3_000);
            const done = await readJob(d, jobIdOf(p));
            expect(positionOf(done.job, pos.tradeId)).toEqual(expect.objectContaining({ state: 'sold', late: false, budgetStartedAt: 'sell-acquisition' }));
            expect(done.job?.status).toBe('finished');
        },
    );

    it(
        '(i) an unusable emergency sell quote signs nothing: failed-held no-sell-quote, no failure counted, routine exits not paused, the position stays armed',
        { timeout: 180_000 },
        async () => {
            const sc = await ethScenario();
            const pos = await heldPosition(sc);
            const before = failureState(sc, pos.tradeId);
            const fromLog = recordedLogs().length;
            // The first held-amount sell quote after the job starts (the emergency floor's) fails.
            const fault = sc.node.failNext('eth_call', {
                selector: 'getAmountsOut(uint256,address[])',
                to: sellRouterOf(sc),
                after: () => opEntries('operator.emergency.job-started', fromLog).length > 0,
            });
            const { dash, cookie } = await openDashboard(sc);
            const from = sc.node.submitted.length;
            const { job } = await emergencyJobDriven(sc, dash, cookie, 'land');
            expect(fault.fired).toBe(1);
            expect(job.positions.map((x) => [x.tradeId, x.state, x.reason])).toEqual([[pos.tradeId, 'failed-held', 'no-sell-quote']]);
            expect(sc.node.submitted.slice(from).filter((x) => senderOf(x) === sc.wallet.address.toLowerCase())).toEqual([]);
            expect(failureState(sc, pos.tradeId)).toEqual(before);
            expect(sc.graph.exitEngine.isRoutinePaused('eth', sc.token)).toBe(false);
            expect(sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token)).toBe(true);
            expect(subscribedTo(sc, sc.pair)).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'budget covers the miss confirmation: a missed private sell waits out the no-double-sell guard, reaches its public fallback inside the budget and sells',
        { timeout: 300_000 },
        async () => {
            // Before the budget counted the guard (3 x 12 s + RPC_TIMEOUT_MS + PUBLIC_TX_WAIT_MS = 111 s on eth), this
            // job ended failed-held budget-expired with no public sell: the private attempt alone ran about 64 s (its
            // first target block, then its own confirm window) and the guard's confirm window ran past 111 s. Since
            // plan 24-31 (D-625) the guard reconciles once and releases, so this case now shows the fallback selling
            // promptly after the miss, inside the budget.
            const sc = await ethScenario();
            const pos = await heldPosition(sc);
            const d = await openEmergencyDash(sc);
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const at = new Map<string, number>();
            const mark = (key: string, seen: boolean): void => {
                if (seen && !at.has(key)) at.set(key, Date.now());
            };
            const press = d.press();
            await driveChain(sc, {
                mode: 'miss',
                until: () => {
                    mark('started', opEntries('operator.emergency.job-started', fromLog).length > 0);
                    mark('not-landed', opEntries('exit.private.not-landed', fromLog).length > 0);
                    mark(
                        'public',
                        sellsSince(sc, from).some((x) => x.route === 'public'),
                    );
                    return opEntries('operator.emergency.finished', fromLog).length > 0;
                },
                what: 'the emergency job finishing',
            });
            expect(press.done()).toBe(true);
            const job = await readJob(d, jobIdOf(press));
            const sells = sellsSince(sc, from);
            const priv = sells.filter((x) => x.route === 'bundle');
            const pub = sells.filter((x) => x.route === 'public');
            expect(priv).toHaveLength(1);
            expect(sc.node.statusOf(must(priv[0], 'priv[0]').hash)).not.toBe('mined');
            expect(pub).toHaveLength(1);
            expect(sc.node.statusOf(must(pub[0], 'pub[0]').hash)).toBe('mined');
            // Plan 24-31 (AUD-EXIT-050, D-625): the guard no longer waits a second confirm window; it reconciles once
            // (after the last bundle's target block) and releases, so the fallback goes out well inside one
            // MEV_CONFIRM_WINDOW_MS (45 s) of the private attempt's end, and inside the job budget.
            expect(must(at.get('public'), "at.get('public')") - must(at.get('not-landed'), "at.get('not-landed')")).toBeLessThan(45_000);
            expect(must(at.get('public'), "at.get('public')") - must(at.get('started'), "at.get('started')")).toBeLessThan(ETH_BUDGET_MS);
            expect(positionOf(job.job, pos.tradeId)).toEqual(
                expect.objectContaining({ state: 'sold', late: false, txHash: must(pub[0], 'pub[0]').hash, budgetStartedAt: 'sell-acquisition' }),
            );
            expect(job.job?.status).toBe('finished');
            expect(opEntries('operator.emergency.budget-expired', fromLog)).toEqual([]);
            expect(opEntries('operator.emergency.settling', fromLog)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );

    it(
        '(j) five emergency jobs ending at a held sell quote and five ending wallet-busy sign nothing, count no failure and leave routine exits unpaused',
        { timeout: 600_000 },
        async () => {
            const sc = await ethScenario();
            const pos = await heldPosition(sc);
            const before = failureState(sc, pos.tradeId);
            const { dash, cookie } = await openDashboard(sc);
            const port = Number(new URL(dash.baseUrl).port);
            const wallet = sc.wallet.address.toLowerCase();
            const from = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            // Run 1: the swap body's fresh sell quote (the next held-amount quote once the sell is submitted to its
            // escalation) is held by the node past the budget, then answered (the bounded RPC call gives up first).
            const firstReasons: Array<string | null> = [];
            for (let i = 0; i < 5; i++) {
                const jobLog = recordedLogs().length;
                const hold = sc.node.hold('eth_call', {
                    selector: 'getAmountsOut(uint256,address[])',
                    to: sellRouterOf(sc),
                    after: () => opEntries('exit.full.submitted', jobLog).length > 0,
                });
                const press = startRequest(port, 'POST', '/api/controls/emergency-sell', cookie);
                await driveChain(sc, { mode: 'land', until: () => press.done() && hold.heldCount > 0, what: `job ${i + 1}: the swap body quote held` });
                const heldAt = Date.now();
                await driveChain(sc, {
                    mode: 'land',
                    until: () => Date.now() - heldAt >= ETH_BUDGET_MS + 5_000,
                    what: `job ${i + 1}: the budget passing`,
                    maxVirtualMs: ETH_BUDGET_MS + 10_000,
                });
                hold.release();
                await driveChain(sc, {
                    mode: 'land',
                    until: () => opEntries('operator.emergency.finished', jobLog).length > 0,
                    what: `job ${i + 1} finishing`,
                });
                const finished = opEntries('operator.emergency.finished', jobLog)[0] as { positions: Array<{ reason: string | null }> };
                firstReasons.push(must(finished.positions[0], 'finished.positions[0]').reason);
            }
            // Run 2: the job's first acquisition waits behind a test op past NONCE_LOCK_PRIORITY_WAIT_MS.
            const busyReasons: Array<string | null> = [];
            for (let i = 0; i < 5; i++) {
                const holder = await holdWalletLock(sc, 'test.holder');
                await driveChain(sc, { mode: 'land', until: () => holder.holding(), what: `busy job ${i + 1}: the test op holding the wallet` });
                const { job } = await emergencyJobDriven(sc, dash, cookie, 'land');
                busyReasons.push(must(job.positions[0], 'job.positions[0]').reason);
                holder.release();
                await stepFor(2_000);
            }

            expect(sc.node.submitted.slice(from).filter((x) => senderOf(x) === wallet)).toEqual([]);
            // The held quote is cut at RPC_TIMEOUT_MS (every RPC call is bounded, D-04), which is shorter than the budget,
            // so each run-1 job ends no-sell-quote before its budget can expire: the same enumerated no-signature outcome.
            expect(firstReasons).toEqual(Array.from({ length: 5 }, () => 'no-sell-quote'));
            expect(busyReasons).toEqual(Array.from({ length: 5 }, () => 'wallet-busy (test.holder)'));
            expect(failureState(sc, pos.tradeId)).toEqual(before);
            expect(failureState(sc, pos.tradeId).status).not.toBe('exit_failed_held');
            expect(sc.graph.exitEngine.isRoutinePaused('eth', sc.token)).toBe(false);
            expect(opEntries('exit.routine.paused-skip', fromLog)).toEqual([]);
            expect(opEntries('exit.failed.held.routine-paused', fromLog)).toEqual([]);
        },
    );
});
