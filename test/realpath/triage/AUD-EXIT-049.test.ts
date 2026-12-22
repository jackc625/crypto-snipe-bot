// test/realpath/triage/AUD-EXIT-049.test.ts
// Phase 24 plan 24-31 Task 1 (AUD-EXIT-049; 24-REVIEW.md WR-66, WR-75; threat T-24-11213; card OD-54; rulings D-57,
// D-58, D-600, D-623, D-635): a D-57 anti-rug taker sends nothing when its lender's write-ahead record cannot take
// the taker's hash.
//
// When an anti-rug op takes a settling nonce over (D-57), its strategy signs on the lent nonce and reports the hash
// through the grant's recordSigned before any send (src/utils/txSettle.ts payloadFor; bloxroute.ts cancelOnSigned
// forwards it). That reaches the lender's own write-ahead hook, tagged takeover. Two lender hooks rethrow a failed
// write: the partial take-profit's exit attempt (ExitAttemptRecorder failClosed, src/exitEngine.ts:3896) and a buy
// intent's appendIntentHash (src/bot.ts:487-499, the deliberate buy's intentHook). Nothing on the way catches it, so
// a database that is busy at that moment stops the anti-rug sell of ANOTHER token.
//
// Step 0, the lender routes, re-checked by grep at execution HEAD 5f58bca1 (plan 24-31 Task 1):
//   - Budgeted lender: only Emergency Sell All creates an exit budget (src/api/emergencyJob.ts:207
//     createExitBudget(dashboardSellBudgetMs(ctx, 1)); `createExitBudget(` has no other caller in src/, scripts/ or
//     dashboard/src). The other executeFullSell callers pass none: force-sell `{ report }` (src/api/routes/controls.ts:141-150,
//     D-628), the anti-rug dispatch `{ signal }` (src/anti-rug/exitTrigger.ts:340), the poll `{ signal, monitor }`
//     (src/exitEngine.ts:4328). Its reason operator-emergency maps to the 'antirug-sell' leg (exitLegForReason,
//     src/exitEngine.ts:680-684), and every settle of it carries that leg: the private sell's handle
//     (src/utils/txManager.ts:223), hence the bloXroute cancel (bloxroute.ts:437) and a passthrough settle
//     (passthrough.ts:276); the public fallback and exit approvals (exitSettleLeg, src/exitEngine.ts:690-692).
//     settleUnderLock never lends an 'antirug-sell' settle (src/utils/txSettle.ts:308, D-58), so no taker reaches a
//     budgeted lender's hook: NOT REACHABLE at HEAD (T-24-11213 as recorded; D-635 backstop in
//     test/realpath/exitTakeoverBackstop.test.ts).
//   - The public fallback's sellSigned with beforeSend (src/exitEngine.ts:1298-1301, :1504-1508) runs on its own
//     signature (:1443, :1622) and as the taker (sendAsTakeover :1423, :1607, a plain record: the taker's own
//     budget, D-48); as a lender it settles with rec?.onSettleSigned (:1463, :1637), no beforeSend: NOT REACHABLE as
//     a lender hook.
//   - The full private sell's hook (src/exitEngine.ts:3275-3291) as a lender: reachable for routine reasons through
//     the bloXroute cancel (leg 'sell') or a passthrough settle, but no routine exit carries a budget
//     (budget?.check() is a no-op): no refusal at HEAD.
//   - The partial take-profit's recorder (failClosed, src/exitEngine.ts:4743), lent through its bloXroute cancel
//     (leg 'sell', :4755 into settleOpenNonce) or a passthrough settle: REACHABLE (WR-66, claim (e)).
//   - A buy intent's hook (appendIntentHash, src/bot.ts:487-499, no catch), lent through a snipe's bloXroute cancel
//     (leg 'buy'), a passthrough buy settle, or the deliberate public buy's settle (src/bot.ts:1914-1921):
//     REACHABLE (WR-75, claims (f) and (g)).
//   - The forwarding both reachable routes use: payloadFor().recordSigned calls opts.onSigned with no catch
//     (src/utils/txSettle.ts:569-573), and cancelOnSigned forwards a takeover record unguarded (bloxroute.ts:64-66).
//     Every taker (Flashbots, bloXroute, passthrough) reports through the same recordSigned.
//
// Proof on the real path, one claim per reachable route. The database is a temp file and the failure is the real
// one: test/realpath/harness/dbWriteLock.ts takes the database's write lock on a second SQLite connection at the
// taker's last read before it signs (its strategy's eth_getBalance on bloXroute, eth_getTransactionCount on
// Flashbots, parked by a node hold while a lend is outstanding), so every write of the bot from then on waits its
// 5 s busy timeout and throws SQLITE_BUSY, the taker's own attempt row and the lender's record of the taker's hash
// among them. The lock is released once the taker's transaction reaches a relay or the node, or the exit has
// otherwise moved on. Nothing of the bot is mocked.
//   (e) WR-66, BSC (bloXroute): T's 2x take-profit partial sell is relayed and never mined; the helper gives up and
//       its bloXroute cancel settles (leg 'sell'); U's anti-rug exit is lent the nonce while the database is locked.
//   (f) WR-75, BSC: U's snipe is relayed and never mined; its bloXroute cancel settles (leg 'buy'); T's anti-rug exit
//       is lent the nonce while the database is locked.
//   (g) WR-75, ETH (Flashbots): a deliberate buy's public leg settles (src/bot.ts:1914); T's anti-rug exit is lent
//       the nonce while the database is locked.
// Correct in each (D-57: a taker must still sell): the anti-rug sell is signed on the lent nonce and sent, the
// exit reports the sale, and the lender's lost record of the taker's hash is logged. Today the lender's hook throws
// into the taker's recordSigned: the private takeover sends nothing, its public fallback's takeover fails the same
// way, and the anti-rug exit ends without a sale.
//
// Converted to fixedBug with the fix: ExitAttemptRecorder.record never rethrows a takeover-tagged record (logged
// exit.attempt.write-failed, alerted once); the buy intent hooks (src/bot.ts takeoverAppendFailed), the settle's
// payloadFor().recordSigned and bloxroute.ts cancelOnSigned catch a lender failure on a takeover record, log
// tx.takeover.record-failed and alert once without awaiting it; the taker sends.
//
// Letters (a)-(d) are T-24-11213's direct hook cases in test/realpath/exitTakeoverBackstop.test.ts (D-635).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { recordedLogs } from '../harness/capture.ts';
import { encodeResult, type HoldHandle, type Submitted } from '../harness/chain.ts';
import { holdDbWriteLock } from '../harness/dbWriteLock.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, stepFor, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, installSellPath } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { secondV2Launch } from './fixtures/AUD-TX-002-two-tokens.ts';
import {
    TAKEOVER_WINDOW_MS,
    deliberatePublicSent,
    deliberateTokenB,
    dispatchExit,
    driveEth,
    driveWallet,
    heldU,
    seenAt,
    senderOf,
    uBuySends,
} from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

/** A held, armed V3 position of the scenario token T on BSC, on a temp database file (its router allowance in place). */
async function heldTOnFile(file: string, overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v3'>; tradeId: number }> {
    seenAt.clear();
    const sc = await createScenario({
        chain: 'bsc',
        dexType: 'v3',
        db: { file },
        overrides: { BSC_ANTIRUG_LIVE_EXECUTE: 'true', ...overrides },
    });
    expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
    expect(sc.ctx.chain.antiRug.liveExecute).toBe(true);
    // T's approve answers true to an eth_call, as a real ERC-20 does (bloXroute simulates approve-at-buy before it sends it).
    sc.node.setRead(sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    await listen(sc);
    await buyAndMine(sc, {
        beforeMine: (b) => {
            installSellPath(sc, { bought: v3AmountOut(b.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
        },
    });
    sc.node.mine({ include: [] });
    sc.node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const row = buyRow(sc);
    if (!row || row.status !== 'pending') throw new Error(`heldTOnFile: no pending buy row for T (${JSON.stringify(row)})`);
    // T's router allowance is in place, so an exit's first transaction is its sell.
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    return { sc, tradeId: row.id };
}

interface LockedSign {
    /** The taker's own exit attempt row failed to write under the lock (proof the lock was in force at its signature). */
    takerOwnWriteFailed: boolean;
}

/**
 * Park the taker's last read before it signs (`method`, the wallet's, while a lend is outstanding and the taker's
 * full sell has started), take the database's write lock, let the read answer, and step until the taker's
 * transaction reaches the node or a relay (or 20 s of fake time pass); then release the lock.
 */
async function lockAtTakerSign(
    sc: Scenario,
    file: string,
    method: 'eth_getBalance' | 'eth_getTransactionCount',
    logFrom: number,
    drive: (until: () => boolean) => Promise<boolean>,
): Promise<LockedSign> {
    const wallet = sc.wallet.address.toLowerCase();
    const count = (op: string): number =>
        recordedLogs()
            .slice(logFrom)
            .filter((l) => l.obj?.op === op).length;
    const hold: HoldHandle = sc.node.hold(method, {
        to: wallet,
        after: () => count('exit.full.submitted') > 0 && count('tx.takeover.lend') > count('tx.takeover.returned'),
    });
    await drive(() => hold.parkedNow > 0);
    expect(hold.parkedNow).toBe(1);
    const lock = holdDbWriteLock(file);
    const subFrom = sc.node.submitted.length;
    const relayFrom = sc.node.relay.length;
    const failFrom = recordedLogs().length;
    hold.release();
    const t0 = Date.now();
    while (Date.now() - t0 < 20_000 && sc.node.submitted.length === subFrom && sc.node.relay.length === relayFrom) await stepFor(10, 10);
    lock.release();
    const takerOwnWriteFailed = recordedLogs()
        .slice(failFrom)
        .some(
            (l) =>
                l.obj?.op === 'exit.attempt.write-failed' &&
                (l.obj.takeover === undefined || l.obj.takeover === null) &&
                /database is locked/.test(String((l.obj.err as Error | undefined)?.message)),
        );
    return { takerOwnWriteFailed };
}

describe('AUD-EXIT-049: a D-57 takeover of a write-ahead or fail-closed lender sends nothing when the lender cannot record the taker', () => {
    it(
        "partial-recorder-refuses-taker: U's anti-rug sell lent T's partial take-profit cancel nonce, the database locked at its signature, is signed and sent",
        { timeout: 300_000 },
        async (ctx) => {
            const file = createTempDbFile();
            const { sc } = await heldTOnFile(file, { PARTIAL_SELL_TARGETS: '2x:25' });
            const { u, tradeId: uTradeId } = await heldU(sc);
            const wallet = sc.wallet.address.toLowerCase();
            const tRouter = sc.dex.swapRouterAddress.toLowerCase();
            // T's partial sell relays and the nonce cancel's transfers are kept out of blocks.
            const held = new Set<string>();
            const holdIf = (s: Submitted): boolean =>
                senderOf(s) === wallet && ((s.route === 'bloxroute' && (s.tx.to ?? '').toLowerCase() === tRouter) || (s.tx.to ?? '').toLowerCase() === wallet);
            const logFrom = recordedLogs().length;
            // Another wallet buys T with half the pool's ETH: about 2.25x, the 2x take-profit tier fires.
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await driveWallet(sc, { forMs: 8 * 60_000, held, holdIf, until: () => opEntries('bloxroute.cancel.start', logFrom).length > 0 });
            expect(opEntries('exit.partial.submitted', logFrom).length).toBe(1);
            const cancel = must(opEntries('bloxroute.cancel.start', logFrom)[0], 'cancel');
            expect(cancel?.leg).toBe('sell');
            const lentNonce = Number(cancel.nonce);
            const fromDispatch = recordedLogs().length;
            const d = await dispatchExit(sc, u.dex, u.token, null, uTradeId);
            const locked = await lockAtTakerSign(sc, file, 'eth_getBalance', fromDispatch, (until) =>
                driveWallet(sc, { forMs: 3 * 60_000, held, holdIf, until }),
            );
            expect(locked.takerOwnWriteFailed).toBe(true);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held, holdIf, until: () => d.settled() });
            const uRouter = u.dex.routerAddress.toLowerCase();
            const soldOnLentNonce = sc.node.submitted
                .slice(d.from)
                .some((s) => senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === uRouter && s.tx.nonce === lentNonce);

            // closes-finding: AUD-EXIT-049
            fixedBug(ctx, 'AUD-EXIT-049', {
                claim: 'partial-recorder-refuses-taker',
                correct: { soldOnLentNonce: true, exitResult: true, lenderRecordFailureLogged: true },
                actual: {
                    soldOnLentNonce,
                    exitResult: d.result() === true,
                    lenderRecordFailureLogged: opEntries('exit.attempt.write-failed', fromDispatch).some(
                        (e) => e.takeover !== undefined && e.takeover !== null,
                    ),
                },
            });
        },
    );

    it(
        "snipe-intent-refuses-taker: T's anti-rug sell lent a snipe buy's bloXroute cancel nonce, the database locked at its signature, is signed and sent",
        { timeout: 300_000 },
        async (ctx) => {
            const file = createTempDbFile();
            const { sc, tradeId } = await heldTOnFile(file);
            const u = secondV2Launch(sc);
            await u.listen();
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test), so U's snipe is not refused by the cooldown.
            await driveWallet(sc, { forMs: 31_000, held: new Set() });
            const from = sc.node.submitted.length;
            await u.fire();
            await stepUntilTrue(() => uBuySends(sc, u, from).length >= 1, { what: 'the bot relaying its snipe buy of U', maxSteps: 20_000 });
            const first = must(uBuySends(sc, u, from)[0], 'first');
            expect(first.route).toBe('bloxroute');
            const lentNonce = first.tx.nonce;
            const uRouter = u.dex.routerAddress.toLowerCase();
            const wallet = sc.wallet.address.toLowerCase();
            // Every relayed attempt of U's buy, and the nonce cancel's transfers, are kept out of blocks.
            const held = new Set<string>([first.hash]);
            const holdIf = (s: Submitted): boolean =>
                (s.tx.to ?? '').toLowerCase() === uRouter || (senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === wallet);
            const logFrom = recordedLogs().length;
            await driveWallet(sc, { forMs: 8 * 60_000, held, holdIf, until: () => opEntries('bloxroute.cancel.start', logFrom).length > 0 });
            expect(opEntries('bloxroute.cancel.start', logFrom)[0]?.leg).toBe('buy');
            const fromDispatch = recordedLogs().length;
            const d = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tradeId);
            const locked = await lockAtTakerSign(sc, file, 'eth_getBalance', fromDispatch, (until) =>
                driveWallet(sc, { forMs: 3 * 60_000, held, holdIf, until }),
            );
            expect(locked.takerOwnWriteFailed).toBe(true);
            await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held, holdIf, until: () => d.settled() });
            const tRouter = sc.dex.swapRouterAddress.toLowerCase();
            const soldOnLentNonce = sc.node.submitted
                .slice(d.from)
                .some((s) => senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === tRouter && s.tx.nonce === lentNonce);

            // closes-finding: AUD-EXIT-049
            fixedBug(ctx, 'AUD-EXIT-049', {
                claim: 'snipe-intent-refuses-taker',
                correct: { soldOnLentNonce: true, exitResult: true, lenderRecordFailureLogged: true },
                actual: {
                    soldOnLentNonce,
                    exitResult: d.result() === true,
                    lenderRecordFailureLogged: opEntries('tx.takeover.record-failed', fromDispatch).length > 0,
                },
            });
        },
    );

    it(
        "deliberate-intent-refuses-taker: T's anti-rug sell lent a deliberate buy's public-leg nonce, the database locked at its signature, is signed and sent",
        { timeout: 300_000 },
        async (ctx) => {
            seenAt.clear();
            const file = createTempDbFile();
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file }, overrides: { ETH_ANTIRUG_LIVE_EXECUTE: 'true' } });
            expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
            const pos = await heldPosition(sc);
            // T's router allowance is in place, so the anti-rug exit's first transaction is its sell.
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            // T's router fills the public fallback's fee-on-transfer sell (its pre-send simulation executes).
            sc.node.setRead(sc.dex.routerAddress, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', '0x');
            // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test): the deliberate buy runs the bot's buy guards.
            await driveEth(sc, { forMs: 31_000, held: new Set(), mode: 'land' });
            const { publicSend } = await deliberatePublicSent(sc, deliberateTokenB(sc));
            const lentNonce = publicSend.tx.nonce;
            const held = new Set<string>([publicSend.hash]);
            const fromDispatch = recordedLogs().length;
            const d = await dispatchExit(sc, sc.dex, sc.token, null, pos.tradeId);
            const locked = await lockAtTakerSign(sc, file, 'eth_getTransactionCount', fromDispatch, (until) =>
                driveEth(sc, { forMs: 3 * 60_000, held, mode: 'land', until }),
            );
            expect(locked.takerOwnWriteFailed).toBe(true);
            await driveEth(sc, { forMs: TAKEOVER_WINDOW_MS, held, mode: 'land', until: () => d.settled() });
            const wallet = sc.wallet.address.toLowerCase();
            const tRouter = sc.dex.routerAddress.toLowerCase();
            const soldOnLentNonce = sc.node.submitted
                .slice(d.from)
                .some((s) => senderOf(s) === wallet && (s.tx.to ?? '').toLowerCase() === tRouter && s.tx.nonce === lentNonce);

            // closes-finding: AUD-EXIT-049
            fixedBug(ctx, 'AUD-EXIT-049', {
                claim: 'deliberate-intent-refuses-taker',
                correct: { soldOnLentNonce: true, exitResult: true, lenderRecordFailureLogged: true },
                actual: {
                    soldOnLentNonce,
                    exitResult: d.result() === true,
                    lenderRecordFailureLogged: opEntries('tx.takeover.record-failed', fromDispatch).length > 0,
                },
            });
        },
    );
});
