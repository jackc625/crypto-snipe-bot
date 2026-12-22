// test/realpath/triage/AUD-BUY-030.test.ts
// Phase 23 plan 23-05 Task 3 (AUDIT-02): AUD-BUY-030, the deliberate public buy was not pinned to the
// private attempt's nonce. In src/bot.ts executeDeliberateBuy the no-double-buy guard read the wallet's
// `latest` nonce, then awaited the live affordability re-check, a fresh quote and an alert, and only then
// sent the public swap with no nonce, so ethers filled in the next one ('pending'). If the last private
// bundle landed inside that window, the public buy took the next nonce and became a second buy.
//
// Phase 24 plan 24-13 Task 3 (OD-34, D-25; D-57, D-58): converted. The public leg is signed on the nonce
// the private attempts used (the value the deliberate buy recorded in its own intent row through
// onSigned), so a late private landing makes the public transaction invalid instead of a second buy; the
// private attempts' hashes at that nonce go to the public leg's settle as priorHashes, so a late private
// landing is the buy's own outcome (settle 'lost-race': recorded as the private landing), even when an
// anti-rug takeover of the settling public leg races it.
//
// Proof on the real path, claim public-buy-not-pinned-to-private-nonce, with the late landing forced
// exactly (AC-12): the real executeDeliberateBuy runs its real private leg on the simulated relay (two
// attempts at one nonce, each not included at its first target block, so `latest` never moves), its
// real guard, and its real public leg. Every getTransactionCount read of the wallet after the bot logged
// buy.fallback.public.submit is held on the node (before the fix: the public leg's own nonce read; since
// the fix the public leg reads none, and the settle's chain-truth reads are held instead); while it is
// held a builder includes the last private attempt at a block it was still targeting; then the hold is
// released. Every block is mined by name (FakeNode.mine({ include })). Measured: how many buys landed for
// the one deliberate intent (correct: one).
//
// Claim late-private-landing-beats-antirug-takeover (plan check round 2), on the ETH harness chain with
// the Flashbots strategy: a held, armed position of T (live anti-rug); executeDeliberateBuy of a second
// token B with its private attempts not included, its public leg sent on their nonce and left unmined
// (settling, so D-58 lets a queued anti-rug op take it over below the ceiling); then T's anti-rug exit is
// dispatched through src/anti-rug/exitTrigger.ts and lent the nonce; once its bundle reached the relay, a
// builder includes the last private attempt first. Correct: the intent reads landed, one tracked position,
// the buy's outcome is the private landing, T's anti-rug sell is signed on the next nonce and sells, and
// no preemption or landed-not-ours alert is sent. Read within bounded fake-time windows.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, expect } from 'vitest';
import { Interface, MaxUint256, Transaction, getAddress, parseEther } from 'ethers';
import { encodeResult, revertReason, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable',
]);
/** The anti-rug exit's fixed reason payload (as AUD-TX-002.test.ts dispatches it). */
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

function opLogged(op: string): boolean {
    return recordedLogs().some((l) => l.obj?.op === op);
}

function opCount(op: string): number {
    return recordedLogs().filter((l) => l.obj?.op === op).length;
}

function decode(raw: string): { nonce: number; name: string; to: string; value: bigint } {
    const tx = Transaction.from(raw);
    const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
    if (!call) throw new Error(`decode: ${String(tx.hash)} is not a router swap`);
    return { nonce: tx.nonce, name: call.name, to: getAddress(must(tx.to, 'tx.to')), value: tx.value };
}

describe('AUD-BUY-030: the deliberate public buy is pinned to the private attempt nonce', () => {
    // Measured (plan 24-13): about 1.6 s alone and 9.4 s under the full railed run (the realpath limit is
    // 15 s, more than half of it used under load), so it has its own limit.
    it(
        'public-buy-not-pinned-to-private-nonce: the last private attempt lands after the guard read the nonce, and the public buy cannot become a second buy',
        { timeout: 60_000 },
        async (ctx) => {
            // Plan 24-13 Task 3: the reconcile windows are 5 s (MEV_CONFIRM_WINDOW_MS), so the late landing comes
            // within the private attempt's own 60 s swap deadline and buys (status 1). With the default 45 s
            // windows the attempt's deadline had passed by then and its landing reverted, buying nothing.
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000' } });
            const { node, wallet, dex } = sc;
            // The pair already exists (a deliberate buy is made on a live pair); the factory answers
            // getPair for it, as the real one does, for the record-and-arm step.
            node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            const amountIn = parseEther(sc.ctx.chain.snipeAmount);
            const head = node.head;
            const startNonce = node.minedCount(wallet.address);

            // Held: every nonce read of the wallet after the public leg started (see the header).
            const publicNonceRead = node.hold('eth_getTransactionCount', { to: wallet.address, after: () => opLogged('buy.fallback.public.submit') });

            const buy = sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amountIn, dex);
            let buyResult: string | null | undefined;
            let buyError: unknown;
            let settled = false;
            buy.then(
                (v) => {
                    buyResult = v;
                    settled = true;
                },
                (e: unknown) => {
                    buyError = e;
                    settled = true;
                },
            );

            // Private attempt 0 (nonce N), not included at its first target block.
            await stepUntilTrue(() => node.submitted.length === 1, { what: 'private attempt 0' });
            const p0 = must(node.submitted[0], 'p0');
            expect(p0.route).toBe('bundle');
            await stepFor(12_000);
            expect(node.mine({ include: [] })).toBe(head + 1);
            // Private attempt 1 at the same nonce after the confirm window, not included either.
            await stepUntilTrue(() => node.submitted.length === 2, { what: 'private attempt 1', maxSteps: 20_000 });
            const p1 = must(node.submitted[1], 'p1');
            expect(p1.route).toBe('bundle');
            expect(decode(p1.raw).nonce).toBe(decode(p0.raw).nonce);
            expect(p1.targetBlocks).toEqual([head + 2, head + 3, head + 4]);
            await stepFor(12_000);
            expect(node.mine({ include: [] })).toBe(head + 2);
            // The private leg gives up, the guard reconciles attempt 1 (not landed), checks balanceOf and
            // `latest` (both unchanged), re-checks affordability, quotes, and starts the public buy.
            const publicSends = (): string[] =>
                node.callLog.filter((c) => c.method === 'eth_sendRawTransaction').map((c) => String((c.params as unknown[])[0]));
            await stepUntilTrue(() => publicNonceRead.parkedNow === 1 || publicSends().length > 0 || settled, {
                what: 'the public leg reading its nonce (or sending)',
                maxSteps: 30_000,
            });
            expect(opLogged('buy.private.not-landed')).toBe(true);
            expect(opLogged('buy.fallback.public.submit')).toBe(true);
            expect(node.minedCount(wallet.address)).toBe(startNonce);

            // The late landing: a builder includes private attempt 1 at a block it still targets.
            expect(node.mine({ include: [p1.hash] })).toBe(head + 3);
            expect(node.statusOf(p1.hash)).toBe('mined');
            expect(node.statusOf(p0.hash)).toBe('dropped');
            // A nonce read of the wallet is parked (the public leg's own, or the settle's chain-truth read), then released.
            await stepUntilTrue(() => publicNonceRead.parkedNow > 0 || settled, { what: 'a held nonce read of the wallet', maxSteps: 30_000 });
            publicNonceRead.release();

            // The public leg sends (or a fix refuses or skips it). A sent public buy still waiting in the
            // pool is mined; one at the private nonce was dropped by the private landing. The count of
            // landed buys is then fixed, whatever the deliberate buy goes on to do.
            await stepUntilTrue(() => publicSends().length > 0 || settled, {
                what: 'the public leg sending (or the deliberate buy settling)',
                maxSteps: 20_000,
            });
            const publicSub: Submitted | undefined = node.submitted.find((s) => s.route === 'public');
            if (publicSub && node.statusOf(publicSub.hash) === 'accepted') expect(node.mine({ include: [publicSub.hash] })).toBe(head + 4);

            const landedBuys = node.submitted.filter(
                (s) =>
                    node.statusOf(s.hash) === 'mined' &&
                    s.tx.from?.toLowerCase() === wallet.address.toLowerCase() &&
                    s.tx.to?.toLowerCase() === dex.routerAddress.toLowerCase(),
            );
            // closes-finding: AUD-BUY-030
            fixedBug(ctx, 'AUD-BUY-030', {
                claim: 'public-buy-not-pinned-to-private-nonce',
                correct: { buysLanded: 1 },
                actual: { buysLanded: landedBuys.length },
            });

            // Counterparts (old -> new): the public buy at N + 1 landing as a second buy, the deliberate buy
            // returning and recording the public hash -> the public buy signed at the private nonce N, never
            // mined; the private landing is the buy's outcome, recorded and armed.
            await stepUntilTrue(() => settled, { what: 'the deliberate buy settling', maxSteps: 30_000 });
            await stepUntilTrue(
                () =>
                    opLogged('exit.monitor.started') &&
                    node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
                    recordedLogs().some((l) => typeof l.obj?.op === 'string' && l.obj.op.startsWith('antirug.backfill.')),
                { what: 'the deliberate position being armed (exit monitor, anti-rug subscription on the pair, backfill)' },
            );
            // The two decoded nonces: the private buy and the public buy both at N (the public leg pinned).
            const priv = decode(p1.raw);
            const pub = decode(must(publicSends()[0], 'publicSends()[0]'));
            expect(priv).toMatchObject({ nonce: startNonce, name: 'swapExactETHForTokens', to: getAddress(dex.routerAddress), value: amountIn });
            expect(pub).toMatchObject({
                nonce: startNonce,
                name: 'swapExactETHForTokensSupportingFeeOnTransferTokens',
                to: getAddress(dex.routerAddress),
                value: amountIn,
            });
            expect(landedBuys.map((s) => s.hash)).toEqual([p1.hash]);
            expect(buyError).toBeUndefined();
            expect(buyResult).toBe(p1.hash);
            expect(opCount('buy.fallback.aborted.chain-truth')).toBe(0);
            expect(recordedAlerts().some((a) => a.message.startsWith('*[DELIBERATE BUY → PUBLIC]*'))).toBe(true);
            // The private landing's trades row is the only one, linked to the deliberate buy's intent.
            const rows = sc.graph.db.prepare('SELECT id, tx_hash FROM trades WHERE token = ?').all(sc.token.toLowerCase()) as Array<{
                id: number;
                tx_hash: string;
            }>;
            expect(rows.map((r) => r.tx_hash)).toEqual([p1.hash]);
            expect(sc.graph.db.prepare("SELECT state, trade_id AS tradeId FROM buy_intents WHERE source = 'deliberate'").all()).toEqual([
                { state: 'landed', tradeId: must(rows[0], 'rows[0]').id },
            ]);
        },
    );

    it(
        "late-private-landing-beats-antirug-takeover: a late private landing that races an anti-rug takeover of the settling public leg is the deliberate buy's own outcome, and the anti-rug sell signs on the next nonce",
        { timeout: 120_000 },
        async (ctx) => {
            // One private attempt and 5 s reconcile windows, so the held private attempt's landing still comes
            // within its 60 s swap deadline (a real buy, status 1).
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true', MEV_CONFIRM_WINDOW_MS: '5000', DELIBERATE_BUY_PRIVATE_ATTEMPTS: '1' },
            });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
            const pos = await heldPosition(sc);
            // T's router allowance is in place, so the anti-rug exit needs no approval.
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test) since T's buy: the deliberate buy runs the bot's guards.
            await driveChain(sc, { mode: 'land', until: () => false, what: 'past the cooldown', maxVirtualMs: 31_000 }).catch(() => undefined);
            // A second token B (its own DEX) for the deliberate buy, with the fee-on-transfer swap the public leg
            // calls (constant product, as the fixture's swapExactETHForTokens) and the factory's getPair.
            const b = secondLaunch(sc);
            node.setRead(b.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [b.pair]));
            node.setRead(b.dex.routerAddress, 'swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)', ({ args, value }) => {
                const p = args[1] as string[];
                if (p.length !== 2 || must(p[0], 'p[0]').toLowerCase() !== sc.weth.toLowerCase() || must(p[1], 'p[1]').toLowerCase() !== b.token.toLowerCase())
                    return revertReason('UniswapV2Router: INVALID_PATH');
                if ((args[3] as bigint) < BigInt(Math.floor(Date.now() / 1000))) return revertReason('UniswapV2Router: EXPIRED');
                const out = (value * 997n * b.reserves.token) / (b.reserves.weth * 1000n + value * 997n);
                if (out < (args[0] as bigint)) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
                return '0x';
            });
            const wallet = sc.wallet.address.toLowerCase();
            const head = node.head;
            const pinned = node.minedCount(sc.wallet.address);
            const fromSubmit = node.submitted.length;
            const bBundles = (): Submitted[] =>
                node.submitted.slice(fromSubmit).filter((s) => s.route === 'bundle' && s.tx.to?.toLowerCase() === b.dex.routerAddress.toLowerCase());
            const publicSends = (): Submitted[] =>
                node.submitted.slice(fromSubmit).filter((s) => s.route === 'public' && (s.tx.from ?? '').toLowerCase() === wallet);

            let buyResult: string | null | undefined;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, b.token, parseEther('0.01'), b.dex).then(
                (v: string | null) => (buyResult = v),
                () => (buyResult = 'threw'),
            );
            // The one private attempt at nonce N, not included at its first target block.
            await stepUntilTrue(() => bBundles().length === 1, { what: 'the private attempt', maxSteps: 20_000 });
            const p1 = must(bBundles()[0], 'p1');
            expect(p1.tx.nonce).toBe(pinned);
            await stepFor(12_000);
            node.mine({ include: [] });
            // The public leg is sent and left unmined (settling).
            await stepUntilTrue(() => publicSends().length > 0 || buyResult !== undefined, { what: 'the deliberate public send', maxSteps: 30_000 });
            expect(publicSends()).toHaveLength(1);
            const publicSend = must(publicSends()[0], 'publicSend');

            // T's anti-rug exit through the real dispatch; it is lent the settling nonce (D-58).
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            const alertFrom = recordedAlerts().length;
            const relayFrom = node.relay.length;
            const dispatchFrom = node.submitted.length;
            let exitResult: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: pos.tradeId }, RUG).then(
                (v: boolean) => (exitResult = v),
                () => (exitResult = 'threw'),
            );
            await stepUntilTrue(() => node.relay.slice(relayFrom).some((r) => r.method === 'eth_sendBundle') || exitResult !== undefined, {
                what: "the anti-rug taker's bundle reaching the relay",
                maxSteps: 30_000,
            });
            // Before the taker's bundle is included, a builder includes the held private attempt.
            expect(p1.targetBlocks).toContain(node.head + 1);
            node.mine({ include: [p1.hash] });
            expect(node.statusOf(p1.hash)).toBe('mined');
            await driveChain(sc, {
                mode: 'land',
                until: () => buyResult !== undefined && exitResult !== undefined,
                what: 'the deliberate buy and the anti-rug exit settling',
                maxVirtualMs: 300_000,
            });
            await settleAntiRugArming(sc, 2);

            const intent = sc.graph.db.prepare("SELECT state FROM buy_intents WHERE source = 'deliberate'").get() as { state: string } | undefined;
            const tracked = (
                sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades WHERE token = ? AND action = ?').get(b.token.toLowerCase(), 'buy') as { n: number }
            ).n;
            const sells = sellsSince(sc, dispatchFrom).filter((s) => node.statusOf(s.hash) === 'mined');
            const alerts = recordedAlerts()
                .slice(alertFrom)
                .map((a) => a.message);
            // closes-finding: AUD-BUY-030
            fixedBug(ctx, 'AUD-BUY-030', {
                claim: 'late-private-landing-beats-antirug-takeover',
                // prettier-ignore
                correct: { intentState: 'landed', trackedPositions: 1, deliberateOutcome: 'landed-private', antiRugSellNonce: pinned + 1, antiRugSold: true, preemptedAlerts: 0, landedNotOursAlerts: 0 },
                // prettier-ignore
                actual: {
                    intentState: intent?.state ?? null,
                    trackedPositions: tracked,
                    deliberateOutcome: buyResult === p1.hash ? 'landed-private' : buyResult === publicSend.hash ? 'landed-public' : String(buyResult),
                    // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- @ts-expect-error would be unused until the root noUncheckedIndexedAccess flip (28-42); the reason is on the next line
                    // @ts-ignore TS2532: proof text is fixed (PROTOCOL.md section 10); the last mined sell, read after the proof's own sells.length > 0 check
                    antiRugSellNonce: sells.length > 0 ? sells[sells.length - 1].tx.nonce : null,
                    antiRugSold: exitResult === true,
                    preemptedAlerts: alerts.filter((m) => m.startsWith('*[TX TAKEN OVER BY ANTI-RUG]*')).length,
                    landedNotOursAlerts: alerts.filter((m) => m.startsWith('*[DELIBERATE BUY → PUBLIC NOT CONFIRMED]*') || m.startsWith('*[BUY NONCE USED]*')).length,
                },
            });
            // The public send was at the pinned nonce and never mined.
            expect(publicSend.tx.nonce).toBe(pinned);
            expect(node.statusOf(publicSend.hash)).not.toBe('mined');
            expect(head).toBeLessThan(node.head);
        },
    );
});
