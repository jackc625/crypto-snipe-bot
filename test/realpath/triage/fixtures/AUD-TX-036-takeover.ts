// test/realpath/triage/fixtures/AUD-TX-036-takeover.ts
// Phase 24 plan 24-26 (AUD-TX-036, AUD-TX-038, AUD-TX-048): the takeover worlds of
// test/realpath/triage/AUD-TX-002.test.ts, copied here unchanged in behavior (exported) so the 24-26
// triage tests drive the same real paths: a settling public transaction of the bot wallet (the lender)
// and an anti-rug exit queued behind it (the taker), on the graph's own withNonceLock and the FakeNode.
//   - Base (passthrough): T bought, mined and armed, its sell side installed; U's snipe buy accepted
//     by the node and held unmined (heldTAndSettlingU, driveBlocks, dispatchAntiRug).
//   - ETH (Flashbots): T bought and armed, its allowance in place; a deliberate buy of a second token B
//     up to its public send, held unmined (heldTAndDeliberatePublic, driveEth, dispatchEthAntiRug).
//   - BSC (bloXroute, AUD-TX-050): T bought and armed; a second token U sniped, mined and armed; U's
//     routine stop-loss exit driven to its public fallback sell, held unmined (heldT, heldU,
//     routineFallbackOfU, driveWallet, dispatchExit: AUD-TX-002.test.ts's AUD-EXIT-009 block).
// AUD-TX-002.test.ts keeps its own copies (not touched by 24-26).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { expect } from 'vitest';
import { MaxUint256, id, parseEther } from 'ethers';
import { encodeResult, harnessState, revertReason, type Submitted } from '../../harness/chain';
import { recordedAlerts, recordedLogs } from '../../harness/capture';
import { createScenario, stepFor, stepUntilTrue, v3AmountOut, type Scenario } from '../../harness/world';
import { heldPosition } from './AUD-API-001-dashboard-sell';
import { buyAndMine, buyRow, listen, opEntries, refuseApproveAtBuy, subscribedTo, waitAntiRugArmed } from './AUD-EXIT-002-position';
import { installSellPath } from './AUD-EXIT-001-sell-path';
import { secondV2Launch, type SecondV2Launch } from './AUD-TX-002-two-tokens';
import { secondLaunch, type SecondLaunch } from './AUD-TX-003-second-launch';
import { missBundlesUntil } from './AUD-TX-002-lock';

export function walletPublicSends(sc: Scenario, fromSubmit = 0): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(fromSubmit).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === w);
}

/**
 * Plan 24-13 continuation (operator ruling D-70): a deliberate buy of a token the chain still holds is
 * refused, so a case that holds T and makes a deliberate buy buys a second token B (secondLaunch: B on the
 * other ETH V2 DEX than the scenario's), whose factory answers getPair for its pair and whose router
 * answers the public leg's fee-on-transfer swap (constant product, as the fixture's swapExactETHForTokens).
 */
export function deliberateTokenB(sc: Scenario<'v2'>): SecondLaunch {
    const b = secondLaunch(sc);
    sc.node.setRead(b.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [b.pair]));
    sc.node.setRead(b.dex.routerAddress, 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)', ({ args, value }) => {
        const p = args[1] as string[];
        if (p.length !== 2 || p[0].toLowerCase() !== sc.weth.toLowerCase() || p[1].toLowerCase() !== b.token.toLowerCase())
            return revertReason('UniswapV2Router: INVALID_PATH');
        if ((args[3] as bigint) < BigInt(Math.floor(Date.now() / 1000))) return revertReason('UniswapV2Router: EXPIRED');
        const out = (value * 997n * b.reserves.token) / (b.reserves.weth * 1000n + value * 997n);
        if (out < (args[0] as bigint)) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
        return '0x';
    });
    return b;
}

export async function deliberatePublicSent(
    sc: Scenario<'v2'>,
    target?: SecondLaunch,
): Promise<{ buy: Promise<string | null>; publicSend: Submitted; settled(): boolean }> {
    // The pair already exists (a deliberate buy is made on a live pair); the factory answers getPair
    // for it, as the real one does, for the record-and-arm step (deliberateTokenB sets B's).
    if (!target) sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
    const buy = target
        ? sc.graph.bot.executeDeliberateBuy(sc.ctx, target.token, parseEther(sc.ctx.chain.snipeAmount), target.dex)
        : sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther(sc.ctx.chain.snipeAmount), sc.dex);
    let settled = false;
    buy.then(
        () => (settled = true),
        () => (settled = true),
    );
    await missBundlesUntil(sc, { until: () => walletPublicSends(sc).length > 0 || settled, what: 'the deliberate buy reaching its public send' });
    const sends = walletPublicSends(sc);
    if (sends.length !== 1) throw new Error(`deliberatePublicSent: expected one public send, got ${sends.length} (settled ${settled})`);
    return { buy, publicSend: sends[0], settled: () => settled };
}

export type TakeoverChain = 'base' | 'bsc';
export const FEE_PREFIX: Record<TakeoverChain, string> = { base: 'BASE', bsc: 'BSC' };
export const BLOCK_MS: Record<TakeoverChain, number> = { base: 2_000, bsc: 3_000 };
/** PUBLIC_TX_WAIT_MS in test/.env.test. */
export const SETTLE_WAIT_MS = 60_000;
/** The bounded observation window after the anti-rug dispatch: five minutes of fake time. */
export const TAKEOVER_WINDOW_MS = 5 * 60_000;
export const GWEI = 1_000_000_000n;
export const RUG = {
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

/** Decimal gwei text to wei (at most 9 decimals). */
export function gweiWei(text: string): bigint {
    const [i, f = ''] = text.split('.');
    return BigInt(i) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

/** The wallet's public transactions the node holds as accepted, but those in `held`. */
export function walletAccepted(sc: Scenario, held: ReadonlySet<string>): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => s.route === 'public' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === w && !held.has(s.hash))
        .map((s) => s.hash);
}

/** Fake time at which the test first saw each accepted transaction (to the block time). */
export const seenAt = new Map<string, number>();

/**
 * Drive the chain one block per block time for `forMs` of fake time (or until `until` holds): each
 * block includes every accepted public transaction of the wallet except the `held` ones, as the
 * network would. Returns whether `until` held.
 */
export async function driveBlocks(
    sc: Scenario,
    opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const blockMs = BLOCK_MS[sc.chain as TakeoverChain];
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(blockMs, 50);
        for (const s of sc.node.submitted) {
            if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
        }
        sc.node.mine({ include: walletAccepted(sc, opts.held) });
    }
    return opts.until?.() ?? false;
}

export interface TwoTokenWorld {
    sc: Scenario<'v3'>;
    u: SecondV2Launch;
    tradeId: number;
    /** U's snipe buy, held unmined. */
    buy: Submitted;
    stuckNonce: number;
    /** Fake time at which the node accepted U's buy. */
    sentAt: number;
    held: Set<string>;
}

/** The wallet's transactions accepted since `from` that call U's router (U's buy and any same-calldata replacement). */
export function uBuySends(sc: Scenario, u: SecondV2Launch, from = 0): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.slice(from).filter((s) => (s.tx.from ?? '').toLowerCase() === w && s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase());
}

/**
 * T bought, mined (three confirmations: today's passthrough waits for them) and armed, its sell side
 * installed; then U launched and its snipe buy accepted by the node and held unmined.
 */
export async function heldTAndSettlingU(chain: TakeoverChain, overrides: Record<string, string> = {}): Promise<TwoTokenWorld> {
    seenAt.clear();
    const sc = await createScenario({ chain, dexType: 'v3', overrides: { [`${FEE_PREFIX[chain]}_ANTIRUG_LIVE_EXECUTE`]: 'true', ...overrides } });
    if (chain === 'bsc') (sc.ctx.chain as { mevStrategy: string }).mevStrategy = 'passthrough';
    expect(sc.ctx.chain.mevStrategy).toBe('passthrough');
    expect(sc.ctx.chain.gas.type).toBe(chain === 'bsc' ? 'legacy' : 'eip1559');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): T's exit approves first in these cases (the
    // takeover of the settling nonce by T's approval wrap), so T's own approve-at-buy is refused once.
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy: tBuy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldTAndSettlingU: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(tBuy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
    // T's approve(spender, amount) answers true to an eth_call, as a real ERC-20 does (a takeover
    // approval is simulated through the chain strategy before it is signed).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await driveBlocks(sc, { forMs: 31_000, held: new Set() });
    const from = sc.node.submitted.length;
    await u.fire();
    await stepUntilTrue(() => uBuySends(sc, u, from).length === 1, { what: 'the bot sending its snipe buy of U (passthrough)', maxSteps: 20_000 });
    const buy = uBuySends(sc, u, from)[0];
    expect(buy.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held buy holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(buy.tx.nonce);
    seenAt.set(buy.hash, Date.now());
    return { sc, u, tradeId: row.id, buy, stuckNonce: buy.tx.nonce, sentAt: Date.now(), held: new Set([buy.hash]) };
}

export interface Dispatch {
    from: number;
    at: number;
    alertFrom: number;
    settled(): boolean;
    result(): boolean | 'threw' | undefined;
}

/** T's anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
export async function dispatchAntiRug(w: TwoTokenWorld): Promise<Dispatch> {
    const { triggerAntiRugExit } = await import('../../../../src/anti-rug/exitTrigger');
    const from = w.sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, w.sc.feeTier, { kind: 'trade', tradeId: w.tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, settled: () => result !== undefined, result: () => result };
}

/** The wallet's transactions for T (its approval or its sell) the node accepted since the dispatch. */
export function tSends(w: TwoTokenWorld, d: Dispatch): Submitted[] {
    const wa = w.sc.wallet.address.toLowerCase();
    const targets = new Set([w.sc.token.toLowerCase(), w.sc.dex.swapRouterAddress.toLowerCase()]);
    return w.sc.node.submitted.slice(d.from).filter((s) => (s.tx.from ?? '').toLowerCase() === wa && targets.has((s.tx.to ?? '').toLowerCase()));
}

export const ETH_BLOCK_MS = 12_000;

// A Transaction recovers its sender from the signature on every read of `from` (slow over a long
// drive): each submission's sender is read once.
const SENDER_OF = new WeakMap<Submitted, string>();
export function senderOf(s: Submitted): string {
    let from = SENDER_OF.get(s);
    if (from === undefined) {
        from = (s.tx.from ?? '').toLowerCase();
        SENDER_OF.set(s, from);
    }
    return from;
}

/**
 * Drive an ETH scenario one 50 ms fake step at a time for `forMs` (or until `until`): the wallet's
 * accepted public transactions but the `held` ones are mined in the next block, as the network
 * would; each bundle transaction gets one slot (12 s) from when it was first seen, then a block is
 * mined that holds the newest bundle transaction per nonce targeting it ('land') or none ('miss');
 * with nothing pending, an empty block every 12 s keeps the chain moving.
 */
export async function driveEth(
    sc: Scenario,
    opts: { forMs: number; held: ReadonlySet<string>; mode: 'land' | 'miss'; until?: () => boolean },
): Promise<boolean> {
    const { node } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const slotStart = new Map<string, number>();
    const end = Date.now() + opts.forMs;
    let lastBlockAt = Date.now();
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(50, 50);
        // A transaction whose nonce is already used can never be included (a real node drops it).
        const used = node.minedCount(sc.wallet.address);
        const waiting = node.submitted.filter((s) => s.status === 'accepted' && senderOf(s) === wallet && s.tx.nonce >= used);
        for (const s of waiting) if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
        // Only the wallet's next nonce can be included (a transaction behind a held one stays pending, as
        // at a real node); of several at that nonce, the newest.
        const nextPublic = waiting.filter((s) => s.route === 'public' && !opts.held.has(s.hash) && s.tx.nonce === used);
        const publicTxs = nextPublic.length > 0 ? [nextPublic[nextPublic.length - 1].hash] : [];
        const bundled = waiting.filter((s) => s.route === 'bundle');
        for (const s of bundled) if (!slotStart.has(s.hash)) slotStart.set(s.hash, Date.now());
        const due = bundled.filter((s) => Date.now() - slotStart.get(s.hash)! >= ETH_BLOCK_MS);
        if (publicTxs.length > 0) {
            node.mine({ include: publicTxs });
            lastBlockAt = Date.now();
        } else if (due.length > 0) {
            const next = node.head + 1;
            const byNonce = new Map<number, Submitted>();
            if (opts.mode === 'land') for (const s of bundled) if (s.targetBlocks.includes(next)) byNonce.set(s.tx.nonce, s);
            node.mine({ include: [...byNonce.values()].sort((a, b) => a.tx.nonce - b.tx.nonce).map((s) => s.hash) });
            for (const s of due) slotStart.set(s.hash, Date.now());
            lastBlockAt = Date.now();
        } else if (bundled.length === 0 && Date.now() - lastBlockAt >= ETH_BLOCK_MS) {
            node.mine({ include: [] });
            lastBlockAt = Date.now();
        }
    }
    return opts.until?.() ?? false;
}

export interface DeliberateWorld {
    sc: Scenario<'v2'>;
    tradeId: number;
    heldBuyHash: string;
    buy: Promise<string | null>;
    buyResult(): string | null | 'threw' | undefined;
    publicSend: Submitted;
    stuckNonce: number;
    held: Set<string>;
}

/**
 * A held, armed ETH V2 position of T (allowance in place), then a deliberate buy of a second token B up to
 * its public send, held unmined. Plan 24-13 continuation (operator ruling D-70): this deliberate buy was of
 * T itself; D-70 refuses a deliberate buy of a token the chain still holds, so it buys B (on sushiswap-v2,
 * deliberateTokenB). What every case here needs is unchanged: one wallet, so the deliberate public send
 * holds the wallet's next nonce and T's anti-rug exit queues behind it (the takeover is per wallet nonce,
 * never per token).
 */
export async function heldTAndDeliberatePublic(overrides: Record<string, string> = {}, opts: { allowanceInPlace?: boolean } = {}): Promise<DeliberateWorld> {
    seenAt.clear();
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', ...overrides } });
    expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): a case that needs T's exit-time approval refuses T's
    // own approve-at-buy once, so the allowance stays short as before approve-at-buy.
    if (opts.allowanceInPlace === false) refuseApproveAtBuy(sc);
    const pos = await heldPosition(sc);
    const heldBuyHash = (sc.graph.db.prepare('SELECT tx_hash AS h FROM trades WHERE id = ?').get(pos.tradeId) as { h: string }).h;
    // T's router allowance is in place (see the block header), unless a case needs the approval.
    if (opts.allowanceInPlace !== false) sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    // Plan 24-13 Task 2 (AUD-SCRIPTS-004, D-26): the deliberate buy runs the bot's buy guards, the snipe
    // cooldown among them; past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since T's buy (setup only).
    await driveEth(sc, { forMs: 31_000, held: new Set(), mode: 'land' });
    const { buy, publicSend } = await deliberatePublicSent(sc, deliberateTokenB(sc));
    let buyResult: string | null | 'threw' | undefined;
    buy.then(
        (v) => (buyResult = v),
        () => (buyResult = 'threw'),
    );
    expect(publicSend.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held public buy holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(publicSend.tx.nonce);
    seenAt.set(publicSend.hash, Date.now());
    return {
        sc,
        tradeId: pos.tradeId,
        heldBuyHash,
        buy,
        buyResult: () => buyResult,
        publicSend,
        stuckNonce: publicSend.tx.nonce,
        held: new Set([publicSend.hash]),
    };
}

/** T's anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
export async function dispatchEthAntiRug(w: DeliberateWorld): Promise<Dispatch> {
    const { triggerAntiRugExit } = await import('../../../../src/anti-rug/exitTrigger');
    const from = w.sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, null, { kind: 'trade', tradeId: w.tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, settled: () => result !== undefined, result: () => result };
}

/** The deliberate buy's outcome, from its log line (a preemption) or its result. */
export function deliberateOutcome(w: DeliberateWorld): string {
    const preempted = opEntries('buy.preempted-by-antirug').find((e) => e.kind === 'deliberate');
    if (preempted) return `NONCE_LOCK_PREEMPTED:${String(preempted.via ?? 'other')}`;
    const r = w.buyResult();
    return r === undefined ? 'unsettled' : r === null ? 'null' : r === 'threw' ? 'threw' : 'landed';
}

// ---------------------------------------------------------------------------------------------
// AUD-TX-050 (24-26 slice 3): the BSC bloXroute takeover world of AUD-TX-002.test.ts (its AUD-EXIT-009
// block: driveWallet, heldT, heldU, routineFallbackOfU, dispatchExit), copied here unchanged in behavior
// and exported. AUD-TX-002.test.ts keeps its own copies.
// ---------------------------------------------------------------------------------------------

const V2_FOT_SELL_SELECTOR = id('swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)').slice(0, 10);

export async function driveWallet(
    sc: Scenario,
    opts: { forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const blockMs = BLOCK_MS[sc.chain as TakeoverChain];
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(blockMs, 50);
        const include: string[] = [];
        // A transaction whose nonce is already used can never be included (a real node drops it).
        const used = sc.node.minedCount(sc.wallet.address);
        for (const s of sc.node.submitted) {
            if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
            if (s.status !== 'accepted' || senderOf(s) !== wallet || s.tx.nonce < used) continue;
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
            if ((s.route === 'public' || s.route === 'bloxroute') && !opts.held.has(s.hash)) include.push(s.hash);
        }
        sc.node.mine({ include });
    }
    return opts.until?.() ?? false;
}

/** A held, armed position of the scenario's V3 token T (its sell side installed). */
export async function heldT(chain: TakeoverChain, overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v3'>; tradeId: number }> {
    seenAt.clear();
    const sc = await createScenario({ chain, dexType: 'v3', overrides: { [`${FEE_PREFIX[chain]}_ANTIRUG_LIVE_EXECUTE`]: 'true', ...overrides } });
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): T's exits approve first in these cases, so T's own
    // approve-at-buy is refused once (fixtures/AUD-EXIT-002-position.ts refuseApproveAtBuy).
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldT: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
    // T's approve answers true to an eth_call, as a real ERC-20 does (a takeover approval is simulated first).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    return { sc, tradeId: row.id };
}

/** A second token U launched on the chain's V2 DEX, sniped, mined and armed. */
export async function heldU(sc: Scenario<'v3'>): Promise<{ u: SecondV2Launch; tradeId: number }> {
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await driveWallet(sc, { forMs: 31_000, held: new Set() });
    const from = sc.node.submitted.length;
    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31): once U is armed the bot approves U's router
    // (approve-at-buy); U's approve answers true to an eth_call, as a real ERC-20 does (bloXroute
    // simulates every transaction before it sends it), and heldU returns once that approval ended.
    sc.node.setRead(u.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await u.fire();
    await stepUntilTrue(() => uBuySends(sc, u, from).length === 1, { what: 'the bot sending its snipe buy of U', maxSteps: 20_000 });
    const rowOf = (): { id: number; status: string } | undefined =>
        sc.graph.db.prepare("SELECT id, status FROM trades WHERE token = ? AND action = 'buy'").get(u.token) as { id: number; status: string } | undefined;
    const approveAtBuyEnded = (tradeId: number): boolean =>
        recordedLogs().some(
            (l) =>
                ['approval.at-buy.settled', 'approval.preempted-by-antirug', 'approval.at-buy.failed'].includes(String(l.obj?.op)) &&
                l.obj?.tradeId === tradeId,
        );
    await driveWallet(sc, {
        forMs: 90_000,
        held: new Set(),
        until: () => rowOf() !== undefined && subscribedTo(sc, u.pair) && opEntries('exit.monitor.started').length >= 2 && approveAtBuyEnded(rowOf()!.id),
    });
    const row = rowOf();
    if (!row || row.status !== 'pending' || !subscribedTo(sc, u.pair)) throw new Error(`heldU: U not bought and armed (${JSON.stringify(row)})`);
    return { u, tradeId: row.id };
}

export interface RoutineFallback {
    fallback: Submitted;
    stuckNonce: number;
    held: Set<string>;
    result(): boolean | 'threw' | undefined;
}

/**
 * U's routine (stop-loss) exit, driven to its public fallback sell, which is held unmined. U's router
 * refuses the private sell at its pre-send simulation, so the private leg sends nothing and the exit
 * goes to the public fallback (the fee-on-transfer sell with a quoted floor); its approval is mined in
 * the next block. Plan 24-16 (AUD-EXIT-006, OD-39, D-34): the private V2 sell is the same
 * fee-on-transfer-safe call as the fallback, so the router tells them apart by the swap deadline each
 * build signs (src/exitEngine.ts: the private builder now + 60 s, the public fallback now + 600 s); it
 * refused the plain swapExactTokensForETH before.
 */
export async function routineFallbackOfU(sc: Scenario<'v3'>, u: SecondV2Launch, uTradeId: number): Promise<RoutineFallback> {
    sc.node.setRead(u.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', ({ args }) =>
        (args[4] as bigint) <= BigInt(Math.floor(Date.now() / 1000) + 60) ? revertReason('UniswapV2: INSUFFICIENT_OUTPUT_AMOUNT') : '0x',
    );
    const wallet = sc.wallet.address.toLowerCase();
    const from = sc.node.submitted.length;
    let result: boolean | 'threw' | undefined;
    sc.graph.exitEngine
        .executeFullSell(sc.ctx, u.dex, u.token, null, 'stop-loss', { kind: 'trade', tradeId: uTradeId }, 'triage AUD-EXIT-009 routine fallback')
        .then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
    const fallbackOf = (): Submitted | undefined =>
        sc.node.submitted
            .slice(from)
            .find(
                (s) =>
                    senderOf(s) === wallet &&
                    s.route === 'public' &&
                    s.tx.to?.toLowerCase() === u.dex.routerAddress.toLowerCase() &&
                    s.tx.data.startsWith(V2_FOT_SELL_SELECTOR),
            );
    const held = new Set<string>();
    await driveWallet(sc, { forMs: 120_000, held, until: () => fallbackOf() !== undefined || result !== undefined, holdIf: (s) => s === fallbackOf() });
    const fallback = fallbackOf();
    if (!fallback) throw new Error(`routineFallbackOfU: no public fallback sell of U (exit result ${String(result)})`);
    held.add(fallback.hash);
    expect(fallback.route).toBe('public');
    // Setup fact, true under the bug and every fix: the held fallback sell holds the wallet's next nonce.
    expect(sc.node.minedCount(sc.wallet.address)).toBe(fallback.tx.nonce);
    return { fallback, stuckNonce: fallback.tx.nonce, held, result: () => result };
}

/** An anti-rug exit through the real src/anti-rug/exitTrigger.ts dispatch. */
export async function dispatchExit(
    sc: Scenario,
    dex: Scenario['dex'] | SecondV2Launch['dex'],
    token: string,
    feeTier: number | null,
    tradeId: number,
): Promise<Dispatch & { fromBroadcast: number }> {
    const { triggerAntiRugExit } = await import('../../../../src/anti-rug/exitTrigger');
    const from = sc.node.submitted.length;
    const at = Date.now();
    const alertFrom = recordedAlerts().length;
    const fromBroadcast = harnessState().broadcasts.length;
    let result: boolean | 'threw' | undefined;
    triggerAntiRugExit(sc.ctx, dex as Scenario['dex'], token, feeTier, { kind: 'trade', tradeId }, RUG).then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    return { from, at, alertFrom, fromBroadcast, settled: () => result !== undefined, result: () => result };
}
