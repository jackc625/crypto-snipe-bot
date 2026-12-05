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
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts } from '../harness/capture';
import { encodeResult, type Submitted } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, restartGraph, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world';
import { installSellPath } from './fixtures/AUD-EXIT-001-sell-path';
import { buyAndMine, buyRow, listen, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';
import { secondV2Launch, type SecondV2Launch } from './fixtures/AUD-TX-002-two-tokens';
import { RUG, driveWallet, seenAt, senderOf, uBuySends } from './fixtures/AUD-TX-036-takeover';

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
    const sc = (await createScenario({ chain: 'bsc', dexType: 'v3', db: { file: createTempDbFile() }, overrides: { BSC_ANTIRUG_LIVE_EXECUTE: 'true' } })) as Scenario<'v3'>;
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
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, sc.feeTier!) });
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
    const first = uBuySends(w.sc, w.u, from)[0];
    expect(first.route).toBe('bloxroute');
    const router = w.u.dex.routerAddress.toLowerCase();
    const held = new Set<string>([first.hash]);
    return { first, held, holdIf: (s) => (s.tx.to ?? '').toLowerCase() === router, from };
}

function uIntent(sc: Scenario, nonce: number): IntentRow | undefined {
    return sc.graph.db.prepare('SELECT id, state, resolution_reason, nonce, signed_hashes FROM buy_intents WHERE nonce = ? ORDER BY id DESC LIMIT 1').get(nonce) as IntentRow | undefined;
}

/** The wallet's transaction at `nonce` that is not a U buy (the taker's, or the cancel). */
function otherAtNonce(sc: Scenario, u: SecondV2Launch, nonce: number): Submitted | undefined {
    const w = sc.wallet.address.toLowerCase();
    const router = u.dex.routerAddress.toLowerCase();
    return sc.node.submitted.find((s) => senderOf(s) === w && s.tx.nonce === nonce && (s.tx.to ?? '').toLowerCase() !== router);
}

function nonceUsedAlerts(fromAlert: number): number {
    return recordedAlerts().slice(fromAlert).filter((a) => String(a.message).includes('BUY NONCE USED')).length;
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
    const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger');
    void triggerAntiRugExit(w.sc.ctx, w.sc.dex, w.sc.token, w.sc.feeTier, { kind: 'trade', tradeId: w.tradeId }, RUG).catch(() => undefined);
}

describe('AUD-TX-052: the bloXroute nonce cancel records neither the taker nor its own transfer in the buy intent', () => {
    it('takeover-read-landed-not-ours: an anti-rug sell takes the cancelled buy nonce over; the live routine reads the buy intent landed-not-ours', { timeout: 300_000 }, async (ctx) => {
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
        expect(taker!.tx.to?.toLowerCase()).not.toBe(sc.wallet.address.toLowerCase());
        expect(sc.node.statusOf(taker!.hash)).toBe('mined');
        expect(uBuySends(sc, w.u, r.from).every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
        const intent = uIntent(sc, nonce)!;

        knownBug(ctx, 'AUD-TX-052', {
            claim: 'takeover-read-landed-not-ours',
            correct: { state: 'not-landed', reason: `preempted-by-antirug: ${taker!.hash}`, nonceUsedAlerts: 0 },
            observed: { state: 'landed-not-ours', reason: `landed-not-ours: ${taker!.hash}`, nonceUsedAlerts: 1 },
            actual: { state: intent.state, reason: intent.resolution_reason, nonceUsedAlerts: nonceUsedAlerts(fromAlert) },
            expectedPlain: 'A buy whose cancelled nonce an anti-rug sell took over resolves not-landed (preempted-by-antirug), with no nonce-used alert',
            actualPlain: 'The taker\'s hash never reaches the buy intent, so it resolves landed-not-ours and the operator is told another transaction used the nonce',
        });
    });

    it('takeover-read-landed-not-ours-at-boot: the same takeover, the bot replaced before the live routine decides; the boot reconcile reads the buy intent landed-not-ours', { timeout: 300_000 }, async (ctx) => {
        const w = await bscWorld();
        const { sc } = w;
        const r = await uBuyRelayed(w);
        const nonce = r.first.tx.nonce;
        // The kill point: the first receipt read once the taker's transaction reached the node.
        await dispatchAtLastAttempt(w, r);
        const hold = sc.node.hold('eth_getTransactionReceipt', { after: () => otherAtNonce(sc, w.u, nonce) !== undefined });
        await driveWallet(sc, { forMs: 5 * 60_000, held: r.held, holdIf: r.holdIf, until: () => hold.parkedNow > 0 });
        expect(hold.parkedNow).toBeGreaterThan(0);
        const taker = otherAtNonce(sc, w.u, nonce)!;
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
        const intent = uIntent(sc, nonce)!;

        knownBug(ctx, 'AUD-TX-052', {
            claim: 'takeover-read-landed-not-ours-at-boot',
            correct: { state: 'not-landed', reason: `preempted-by-antirug: ${taker.hash}`, nonceUsedAlerts: 0 },
            observed: { state: 'landed-not-ours', reason: `landed-not-ours: ${taker.hash}`, nonceUsedAlerts: 1 },
            actual: { state: intent.state, reason: intent.resolution_reason, nonceUsedAlerts: nonceUsedAlerts(fromAlert) },
            expectedPlain: 'After a restart the boot reconcile resolves the taken-over buy not-landed (preempted-by-antirug), with no nonce-used alert',
            actualPlain: 'After a restart the boot reconcile resolves the buy landed-not-ours with a nonce-used alert',
        });
    });

    it('cancel-read-landed-not-ours: the helper runs out with the relayed buy open and the cancel transfer mines; the live routine reads the buy intent landed-not-ours', { timeout: 300_000 }, async (ctx) => {
        const w = await bscWorld();
        const { sc } = w;
        const fromAlert = recordedAlerts().length;
        const r = await uBuyRelayed(w);
        const nonce = r.first.tx.nonce;
        await driveWallet(sc, { forMs: 8 * 60_000, held: r.held, holdIf: r.holdIf, until: () => uIntent(sc, nonce)?.state !== 'signed' });
        const cancel = otherAtNonce(sc, w.u, nonce);
        // Preconditions: the cancel is a 0-value transfer to the wallet itself, mined at the buy's nonce.
        expect(cancel).toBeDefined();
        expect(cancel!.tx.to?.toLowerCase()).toBe(sc.wallet.address.toLowerCase());
        expect(cancel!.tx.value).toBe(0n);
        expect(sc.node.statusOf(cancel!.hash)).toBe('mined');
        const intent = uIntent(sc, nonce)!;
        const recorded = (JSON.parse(intent.signed_hashes) as Array<{ hash: string; cancel?: true }>).find((h) => h.hash.toLowerCase() === cancel!.hash.toLowerCase());

        knownBug(ctx, 'AUD-TX-052', {
            claim: 'cancel-read-landed-not-ours',
            correct: { state: 'not-landed', reason: `cancelled: ${cancel!.hash}`, cancelRecordedAsCancel: true, nonceUsedAlerts: 0 },
            observed: { state: 'landed-not-ours', reason: `landed-not-ours: ${cancel!.hash}`, cancelRecordedAsCancel: false, nonceUsedAlerts: 1 },
            actual: { state: intent.state, reason: intent.resolution_reason, cancelRecordedAsCancel: recorded?.cancel === true, nonceUsedAlerts: nonceUsedAlerts(fromAlert) },
            expectedPlain: 'The cancel transfer is recorded in the buy intent tagged as a cancel and the intent resolves not-landed (cancelled), with no nonce-used alert',
            actualPlain: 'The cancel is not recorded, so the intent resolves landed-not-ours and the alert calls the bot\'s own cancel another transaction',
        });
    });
});
