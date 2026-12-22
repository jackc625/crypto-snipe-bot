// test/realpath/triage/AUD-TX-052.test.ts
// Phase 24 plan 24-30 Task 2 (AUD-TX-052; threat T-24-11214; ruling D-600): the bloXroute nonce cancel records
// neither a D-57 taker's hash nor its own transfer in the buy intent, so the buy is resolved landed-not-ours.
//
// The site: src/utils/mevStrategies/bloxroute.ts settleOpenNonce (AUD-TX-039, 3ac51573). When the shared helper
// throws with a relayed buy still open at its nonce, the nonce is cancelled through settleUnderLock with no
// onSigned: an anti-rug op queued for the wallet takes that nonce over (D-57/D-58) and its tagged hash never
// reaches the buy's write-ahead record; the cancel's own 0-value transfer is not recorded either. decideIntent
// (src/bot.ts, live after the throw and in the boot reconcile) then finds the wallet's transaction at the buy's
// nonce, not one of the intent's hashes, with no token held, and resolves the intent landed-not-ours with a
// [BUY NONCE USED] alert that calls the bot's own transaction "another transaction".
//
// Proof on the real path (BSC, the bloXroute route; a temp-file database): a V3 position T, bought and armed by
// the running bot (anti-rug live execution on), and a second token U on the chain's V2 DEX whose launch the
// bot's real listener snipes. U's buy is relayed through bloXroute and no relayed attempt of it is ever mined;
// every other transaction of the wallet is mined in the next block (3 s).
//   - takeover-read-landed-not-ours: once U's last relayed attempt is accepted, T's anti-rug exit is dispatched
//     through the real exitTrigger and queues for the wallet; the helper gives up, the cancel's settle lends the
//     nonce (D-58) and T's anti-rug transaction is signed on it and mined. The live outcome routine decides the intent. Correct (D-57,
//     D-600): not-landed, preempted-by-antirug with the taker's hash, no [BUY NONCE USED] alert.
//   - takeover-read-landed-not-ours-at-boot: the same, with the bot replaced (restartGraph) at the first
//     receipt read after the taker's transaction reached the node, before the live routine decides; the boot
//     reconcile (reconcileBuyIntents) and its per-block re-checks (startBuyIntentWatchers) decide it. Correct:
//     the same outcome.
//   - cancel-read-landed-not-ours: no anti-rug op; the helper runs out of attempts with the relayed buy open
//     and the cancel transfer is mined. Correct (D-600): the cancel is recorded in the intent tagged as a
//     cancel (never as a plain buy hash) and the intent resolves not-landed as cancelled, with no
//     [BUY NONCE USED] alert.
//
// Converted to fixedBug with the fix (plan 24-30, D-600): the cancel's settle gets an onSigned
// (bloxroute.ts cancelOnSigned) that forwards a takeover-tagged hash to the send's write-ahead record, as the
// passthrough route does, and records each cancel transfer tagged cancel; decideIntent resolves a receipt of a
// cancel not-landed (cancelled) and counts every recorded hash as ours in its nonce-identity scan.
//
// Plain cases, the exit-sell side (plan 24-31 Task 3, V5 NEW-1, D-609; the decision code is plan 24-30's,
// src/exitEngine.ts decideExitAttempt's takeover and cancel branches and the recorder's cancel tag), in the world of
// AUD-TX-051.test.ts (BSC, T held, U on the V2 DEX):
//   - exit-sell-cancel-resolves-cancelled: T's routine stop-loss exit; every relayed private sell of T is kept out
//     of blocks, so settleOpenNonce cancels each open nonce with a public 0-value transfer, which mines. The private
//     exit attempt resolves not-landed, reason cancelled, from a mined cancel at its nonce, and no sell or partial
//     row of T carries a cancel's hash.
//   - exit-sell-takeover-resolves-preempted: U's routine stop-loss exit, its relayed private sells kept out of
//     blocks; T's anti-rug exit is dispatched once U's last private attempt is relayed and takes the nonce U's
//     cancel settles over (D-57/D-58). U's private exit attempt resolves preempted-by-antirug with T's transaction,
//     and no row of U carries it.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { recordedAlerts } from '../harness/capture.ts';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { decodeSellRaw, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { secondV2Launch, type SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import { RUG, dispatchExit, driveWallet, heldT, heldU, seenAt, senderOf, uBuySends } from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

interface IntentRow {
    id: number;
    state: string;
    resolution_reason: string | null;
    nonce: number | null;
    signed_hashes: string;
}

interface World {
    sc: Scenario<'v3'>;
    tradeId: number;
    u: SecondV2Launch;
}

/** T bought and armed on BSC (bloXroute), its sell side installed; U launched on the V2 DEX and listened to. */
async function bscWorld(): Promise<World> {
    seenAt.clear();
    const sc = await createScenario({
        chain: 'bsc',
        dexType: 'v3',
        db: { file: createTempDbFile() },
        overrides: { BSC_ANTIRUG_LIVE_EXECUTE: 'true' },
    });
    expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // T's exits approve first (fixtures/AUD-EXIT-002-position.ts refuseApproveAtBuy), as in AUD-TX-051's world.
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`bscWorld: no pending buy row for T (${JSON.stringify(row)})`);
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    const u = secondV2Launch(sc);
    await u.listen();
    // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
    await driveWallet(sc, { forMs: 31_000, held: new Set() });
    return { sc, tradeId: row.id, u };
}

/** U's snipe buy fired, its first relayed attempt accepted; every relayed attempt of it is held out of blocks. */
async function uBuyRelayed(w: World): Promise<{ first: Submitted; held: Set<string>; holdIf: (s: Submitted) => boolean; from: number }> {
    const from = w.sc.node.submitted.length;
    await w.u.fire();
    await stepUntilTrue(() => uBuySends(w.sc, w.u, from).length >= 1, { what: 'the bot relaying its snipe buy of U', maxSteps: 20_000 });
    const first = must(uBuySends(w.sc, w.u, from)[0], 'first');
    expect(first.route).toBe('bloxroute');
    const router = w.u.dex.routerAddress.toLowerCase();
    const held = new Set<string>([first.hash]);
    return { first, held, holdIf: (s) => (s.tx.to ?? '').toLowerCase() === router, from };
}

function uIntent(sc: Scenario, nonce: number): IntentRow | undefined {
    return sc.graph.db
        .prepare('SELECT id, state, resolution_reason, nonce, signed_hashes FROM buy_intents WHERE nonce = ? ORDER BY id DESC LIMIT 1')
        .get(nonce) as IntentRow | undefined;
}

/** The wallet's transaction at `nonce` that is not a U buy (the taker's, or the cancel). */
function otherAtNonce(sc: Scenario, u: SecondV2Launch, nonce: number): Submitted | undefined {
    const w = sc.wallet.address.toLowerCase();
    const router = u.dex.routerAddress.toLowerCase();
    return sc.node.submitted.find((s) => senderOf(s) === w && s.tx.nonce === nonce && (s.tx.to ?? '').toLowerCase() !== router);
}

function nonceUsedAlerts(fromAlert: number): number {
    return recordedAlerts()
        .slice(fromAlert)
        .filter((a) => a.message.includes('BUY NONCE USED')).length;
}

/**
 * The buy's relayed attempts: the snipe's helper budget (buildReconcileConfig's maxRetries 3: attempts 0..3), one
 * every 48 s of fake time in this world. The anti-rug exit waits at most NONCE_LOCK_PRIORITY_WAIT_MS (150 s in
 * test/.env.test) for the wallet, so it is dispatched once the last attempt is relayed: it is still queued when
 * the helper gives up and the cancel's settle runs.
 */
const RELAYED_ATTEMPTS = 4;

/** Drive until the buy's last relayed attempt is accepted, then dispatch T's anti-rug exit. */
async function dispatchAtLastAttempt(w: World, r: { held: Set<string>; holdIf: (s: Submitted) => boolean; from: number }): Promise<void> {
    await driveWallet(w.sc, { forMs: 5 * 60_000, held: r.held, holdIf: r.holdIf, until: () => uBuySends(w.sc, w.u, r.from).length >= RELAYED_ATTEMPTS });
    expect(uBuySends(w.sc, w.u, r.from).map((s) => s.route)).toEqual(Array(RELAYED_ATTEMPTS).fill('bloxroute'));
    await dispatchTAntiRug(w);
}

async function dispatchTAntiRug(w: World): Promise<void> {
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
    void triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, w.sc.feeTier, { kind: 'trade', tradeId: w.tradeId }, RUG).catch(() => undefined);
}

describe('AUD-TX-052: the bloXroute nonce cancel records neither the taker nor its own transfer in the buy intent', () => {
    it(
        'takeover-read-landed-not-ours: an anti-rug sell takes the cancelled buy nonce over; the live routine reads the buy intent landed-not-ours',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await bscWorld();
            const { sc } = w;
            const fromAlert = recordedAlerts().length;
            const r = await uBuyRelayed(w);
            const nonce = r.first.tx.nonce;
            await dispatchAtLastAttempt(w, r);
            await driveWallet(sc, { forMs: 5 * 60_000, held: r.held, holdIf: r.holdIf, until: () => uIntent(sc, nonce)?.state !== 'signed' });
            const taker = otherAtNonce(sc, w.u, nonce);
            // Preconditions: T's anti-rug transaction (not a transfer to the wallet) is mined at the buy's nonce and no
            // relayed U buy is.
            expect(taker).toBeDefined();
            expect(must(taker, 'taker').tx.to?.toLowerCase()).not.toBe(sc.wallet.address.toLowerCase());
            expect(sc.node.statusOf(must(taker, 'taker').hash)).toBe('mined');
            expect(uBuySends(sc, w.u, r.from).every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
            const intent = must(uIntent(sc, nonce), 'uIntent(sc, nonce)');

            // closes-finding: AUD-TX-052
            fixedBug(ctx, 'AUD-TX-052', {
                claim: 'takeover-read-landed-not-ours',
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                correct: { state: 'not-landed', reason: `preempted-by-antirug: ${taker!.hash}`, nonceUsedAlerts: 0 },
                actual: { state: intent.state, reason: intent.resolution_reason, nonceUsedAlerts: nonceUsedAlerts(fromAlert) },
            });
        },
    );

    it(
        'takeover-read-landed-not-ours-at-boot: the same takeover, the bot replaced before the live routine decides; the boot reconcile reads the buy intent landed-not-ours',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await bscWorld();
            const { sc } = w;
            const r = await uBuyRelayed(w);
            const nonce = r.first.tx.nonce;
            // The kill point: the first receipt read once the taker's transaction reached the node.
            await dispatchAtLastAttempt(w, r);
            const hold = sc.node.hold('eth_getTransactionReceipt', { after: () => otherAtNonce(sc, w.u, nonce) !== undefined });
            await driveWallet(sc, { forMs: 5 * 60_000, held: r.held, holdIf: r.holdIf, until: () => hold.parkedNow > 0 });
            expect(hold.parkedNow).toBeGreaterThan(0);
            const taker = must(otherAtNonce(sc, w.u, nonce), 'otherAtNonce(sc, w.u, nonce)');
            expect(taker.tx.to?.toLowerCase()).not.toBe(sc.wallet.address.toLowerCase());
            if (sc.node.statusOf(taker.hash) !== 'mined') sc.node.mine({ include: [taker.hash] });
            expect(sc.node.statusOf(taker.hash)).toBe('mined');

            await restartGraph(sc);
            expect(uIntent(sc, nonce)?.state).toBe('signed');
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.reconcileBuyIntents([sc.ctx]), { maxSteps: 20_000 });
            // The boot's per-block re-checks of the intents it left open (its nonce-identity scan reads 64 blocks per
            // check), as startMultiChainBot starts them.
            sc.graph.bot.startBuyIntentWatchers();
            await driveWallet(sc, { forMs: 5 * 60_000, held: r.held, holdIf: r.holdIf, until: () => uIntent(sc, nonce)?.state !== 'signed' });
            const intent = must(uIntent(sc, nonce), 'uIntent(sc, nonce)');

            // closes-finding: AUD-TX-052
            fixedBug(ctx, 'AUD-TX-052', {
                claim: 'takeover-read-landed-not-ours-at-boot',
                correct: { state: 'not-landed', reason: `preempted-by-antirug: ${taker.hash}`, nonceUsedAlerts: 0 },
                actual: { state: intent.state, reason: intent.resolution_reason, nonceUsedAlerts: nonceUsedAlerts(fromAlert) },
            });
        },
    );

    it(
        'cancel-read-landed-not-ours: the helper runs out with the relayed buy open and the cancel transfer mines; the live routine reads the buy intent landed-not-ours',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await bscWorld();
            const { sc } = w;
            const fromAlert = recordedAlerts().length;
            const r = await uBuyRelayed(w);
            const nonce = r.first.tx.nonce;
            await driveWallet(sc, { forMs: 8 * 60_000, held: r.held, holdIf: r.holdIf, until: () => uIntent(sc, nonce)?.state !== 'signed' });
            const cancel = otherAtNonce(sc, w.u, nonce);
            // Preconditions: the cancel is a 0-value transfer to the wallet itself, mined at the buy's nonce.
            expect(cancel).toBeDefined();
            expect(must(cancel, 'cancel').tx.to?.toLowerCase()).toBe(sc.wallet.address.toLowerCase());
            expect(must(cancel, 'cancel').tx.value).toBe(0n);
            expect(sc.node.statusOf(must(cancel, 'cancel').hash)).toBe('mined');
            const intent = must(uIntent(sc, nonce), 'uIntent(sc, nonce)');
            const recorded = (JSON.parse(intent.signed_hashes) as Array<{ hash: string; cancel?: true }>).find(
                (h) => h.hash.toLowerCase() === must(cancel, 'cancel').hash.toLowerCase(),
            );

            // closes-finding: AUD-TX-052
            fixedBug(ctx, 'AUD-TX-052', {
                claim: 'cancel-read-landed-not-ours',
                // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
                correct: { state: 'not-landed', reason: `cancelled: ${cancel!.hash}`, cancelRecordedAsCancel: true, nonceUsedAlerts: 0 },
                actual: {
                    state: intent.state,
                    reason: intent.resolution_reason,
                    cancelRecordedAsCancel: recorded?.cancel === true,
                    nonceUsedAlerts: nonceUsedAlerts(fromAlert),
                },
            });
            // The cancel's status-1 receipt is never read as a landed buy: no trades row for U.
            expect((sc.graph.db.prepare('SELECT COUNT(*) AS n FROM trades WHERE token = ?').get(w.u.token.toLowerCase()) as { n: number }).n).toBe(0);
        },
    );
});

interface AttemptRow {
    id: number;
    state: string;
    nonce: number;
    signed_hashes: string;
    outcome_json: string | null;
    resolved_at: number | null;
}

/** The position's first private exit attempt (kind full: a routine exit's private escalation). */
function privateAttempt(sc: Scenario, tradeId: number): AttemptRow | undefined {
    return sc.graph.db
        .prepare(
            "SELECT id, state, nonce, signed_hashes, outcome_json, resolved_at FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1",
        )
        .get(tradeId) as AttemptRow | undefined;
}

/** The sell and partial_sell rows of a token. */
function sellRows(sc: Scenario, token: string): Array<{ action: string; tx_hash: string }> {
    return sc.graph.db.prepare("SELECT action, tx_hash FROM trades WHERE token = ? AND action IN ('sell', 'partial_sell')").all(token.toLowerCase()) as Array<{
        action: string;
        tx_hash: string;
    }>;
}

describe("AUD-TX-052 plain cases: the bloXroute nonce cancel and an anti-rug takeover on an exit sell's nonce (V5 NEW-1, D-609)", () => {
    it(
        'exit-sell-cancel-resolves-cancelled: a routine private sell whose relayed transactions never mine is cancelled; its exit attempt resolves not-landed as cancelled and no sell row is written for a cancel',
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId } = await heldT('bsc');
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
            // T's router allowance is in place, so the exit's first transaction is its sell.
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const wallet = sc.wallet.address.toLowerCase();
            const router = sellRouterOf(sc);
            const isRelayedSell = (s: Submitted): boolean => s.route === 'bloxroute' && decodeSellRaw(s.raw, router, sc.token) !== null;
            const held = new Set<string>();
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'triage AUD-TX-052 exit-sell cancel')
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            await driveWallet(sc, {
                forMs: 8 * 60_000,
                held,
                holdIf: isRelayedSell,
                until: () => result !== undefined && privateAttempt(sc, tradeId)?.resolved_at != null,
            });
            const row = must(privateAttempt(sc, tradeId), 'privateAttempt(sc, tradeId)');
            const cancels = node.submitted.filter((s) => senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === wallet && s.tx.value === 0n);
            // Preconditions: T's private sells were relayed and none mined; a cancel mined at the attempt's nonce.
            expect(node.submitted.filter(isRelayedSell).length).toBeGreaterThanOrEqual(1);
            expect(node.submitted.filter(isRelayedSell).every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);
            const minedCancel = cancels.find((c) => c.tx.nonce === row.nonce && node.statusOf(c.hash) === 'mined');
            expect(minedCancel).toBeDefined();
            // The cancels are on the attempt, tagged cancel.
            const recorded = JSON.parse(row.signed_hashes) as Array<{ hash: string; cancel?: true }>;
            expect(recorded.find((h) => h.hash.toLowerCase() === must(minedCancel, 'minedCancel').hash.toLowerCase())?.cancel).toBe(true);
            // The attempt resolves not-landed as cancelled, decided from the mined cancel.
            expect(row.state).toBe('not-landed');
            const outcome = JSON.parse(must(row.outcome_json, 'row.outcome_json')) as { reason: string; cancelHash?: string };
            expect(outcome.reason).toBe('cancelled');
            expect(cancels.some((c) => c.hash.toLowerCase() === outcome.cancelHash?.toLowerCase() && node.statusOf(c.hash) === 'mined')).toBe(true);
            // No sell or partial row carries a cancel's hash: T's only sale rows are its public fallback's.
            const cancelHashes = new Set(cancels.map((c) => c.hash.toLowerCase()));
            const rows = sellRows(sc, sc.token);
            expect(rows.some((r) => cancelHashes.has(r.tx_hash.toLowerCase()))).toBe(false);
            for (const r of rows) expect(node.submitted.find((s) => s.hash.toLowerCase() === r.tx_hash.toLowerCase())?.route).toBe('public');
        },
    );

    it(
        'exit-sell-takeover-resolves-preempted: an anti-rug sell takes the nonce of a routine private sell over at its cancel; the exit attempt resolves preempted-by-antirug',
        { timeout: 300_000 },
        async () => {
            const { sc, tradeId: tTradeId } = await heldT('bsc');
            const { node } = sc;
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            const { u, tradeId: uTradeId } = await heldU(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const uRouter = u.dex.routerAddress.toLowerCase();
            const isURelayedSell = (s: Submitted): boolean => s.route === 'bloxroute' && decodeSellRaw(s.raw, u.dex.routerAddress, u.token) !== null;
            const held = new Set<string>();
            let uResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, u.dex, u.token, null, 'stop-loss', { kind: 'trade', tradeId: uTradeId }, 'triage AUD-TX-052 exit-sell takeover')
                .then(
                    (v) => (uResult = v),
                    () => (uResult = 'threw'),
                );
            // U's private escalation makes MEV_SELL_FALLBACK_ATTEMPTS (2) relayed attempts; T's anti-rug exit is dispatched
            // once the last one is relayed, so it is queued when the helper gives up and the cancel's settle runs.
            await driveWallet(sc, { forMs: 5 * 60_000, held, holdIf: isURelayedSell, until: () => node.submitted.filter(isURelayedSell).length >= 2 });
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tTradeId);
            await driveWallet(sc, {
                forMs: 8 * 60_000,
                held,
                holdIf: isURelayedSell,
                until: () => privateAttempt(sc, uTradeId)?.resolved_at != null && d.settled() && uResult !== undefined,
            });
            const row = must(privateAttempt(sc, uTradeId), 'privateAttempt(sc, uTradeId)');
            // Preconditions: no relayed sell of U mined; T's transaction (not a transfer to the wallet, not a U sell) mined
            // at a nonce of U's attempt.
            expect(node.submitted.filter(isURelayedSell).every((s) => node.statusOf(s.hash) !== 'mined')).toBe(true);
            const recorded = JSON.parse(row.signed_hashes) as Array<{ hash: string; nonce: number; takeover?: { by: string } }>;
            const taker = recorded.find((h) => h.takeover !== undefined);
            expect(taker).toBeDefined();
            const takerTx = must(
                node.submitted.find((s) => s.hash.toLowerCase() === must(taker, 'taker').hash.toLowerCase()),
                'node.submitted.find((s) => s.hash.toLowerCase() === taker.hash.toLowerCase())',
            );
            expect(senderOf(takerTx)).toBe(wallet);
            expect((takerTx.tx.to ?? '').toLowerCase()).not.toBe(wallet);
            expect((takerTx.tx.to ?? '').toLowerCase()).not.toBe(uRouter);
            expect(node.statusOf(takerTx.hash)).toBe('mined');
            // The attempt resolves preempted-by-antirug with T's transaction.
            expect(row.state).toBe('preempted-by-antirug');
            const outcome = JSON.parse(must(row.outcome_json, 'row.outcome_json')) as { takeoverHash?: string };
            expect(outcome.takeoverHash?.toLowerCase()).toBe(takerTx.hash.toLowerCase());
            // No row of U carries T's transaction.
            expect(sellRows(sc, u.token).some((r) => r.tx_hash.toLowerCase() === takerTx.hash.toLowerCase())).toBe(false);
        },
    );
});
