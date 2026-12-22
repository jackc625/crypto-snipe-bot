// test/realpath/triage/AUD-EXIT-051.test.ts
// Phase 24 plan 24-31 Task 4 (AUD-EXIT-051, 24-REVIEW.md WR-67; ruling D-599, card OD-54, ruling D-04): an exit
// attempt is decided from its first nonce only, so a sale that landed at a later nonce is closed not-landed.
//
// The sites: src/exitEngine.ts ExitAttemptRecorder.record appends every later attempt's hash to the attempt row,
// whose nonce stays the first attempt's N; after a step-aside (AUD-EXIT-014, D-03) the escalation resumes at a
// re-read nonce N+1. decideExitAttempt then checks only N: it finds the priority op's transaction there (none of the
// row's hashes) and resolves the row not-landed (nonce-used-by-other), although attempt 2 landed at N+1 and only
// its receipt lags. The sale is never recorded (the position is sold with no proceeds written).
//
// Proof on the real path, claim later-nonce-sale-closed-not-landed (ETH, the world of AUD-TX-032.test.ts): token A
// (the second token, sushiswap-v2, fixtures/AUD-TX-003-second-launch.ts) and token B (the scenario token) held and
// armed, router allowances in place. A's routine stop-loss exit runs; its first private attempt (nonce N) is never
// included; two of its target blocks in, B's anti-rug exit is dispatched through the real exitTrigger. A steps
// aside at its attempt boundary, B's anti-rug sell signs at N and lands, and A resumes at N+1: its second attempt
// lands one slot later, but every receipt read of it answers null (FakeNode.hideReceipt). The chain is driven until
// A's exit returns and two more minutes, then the receipt appears and it is driven one more minute. Correct (D-599):
// the row stays open while A's own transaction at N+1 has no visible receipt, and once the receipt is visible the
// landed sale is recorded (a sell row with its hash).
//
// Converted to fixedBug with the fix (D-599): decideExitAttempt decides per own nonce. It resolves not-landed only when
// every nonce that carries an own hash is used by an identified transaction that is none of the row's hashes, or is
// unused with every own hash's window passed; our own transaction at a nonce with no receipt keeps the row open.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256 } from 'ethers';
import { encodeResult, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { liveGates, liveOverrides } from './fixtures/AUD-ANTIRUG-003-live.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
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

interface AttemptRow {
    id: number;
    nonce: number;
    state: string;
    signed_hashes: string;
    outcome_json: string | null;
}

describe('AUD-EXIT-051: an exit attempt decided from its first nonce only closes a sale that landed at a later nonce', () => {
    it(
        "later-nonce-sale-closed-not-landed: A steps aside for B's anti-rug sell and its second attempt lands at the next nonce with its receipt lagging; the attempt is closed not-landed and the sale never recorded",
        { timeout: 600_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: liveOverrides(10) });
            const { node } = sc;
            liveGates(sc, 10);
            const wallet = sc.wallet.address.toLowerCase();
            const a = secondLaunch(sc);
            const b = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            node.setRead(a.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            await sc.graph.bot.startDexListener(sc.ctx, a.dex);
            await stepUntilTrue(() => subscribedTo(sc, a.dex.factoryAddress), { what: 'the second listener subscribing to PairCreated' });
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
            await driveChain(sc, {
                mode: 'land',
                until: () => opEntries('antirug.register').length >= 2,
                what: "A's anti-rug registration",
                maxVirtualMs: 60_000,
            });
            const aTradeId = must(aRow(), 'aRow()').id;

            const aSells = (): Submitted[] =>
                node.submitted.filter(
                    (s) => (s.tx.from ?? '').toLowerCase() === wallet && s.route === 'bundle' && decodeSellRaw(s.raw, a.dex.routerAddress, a.token) !== null,
                );
            const bSells = (): Submitted[] => {
                const hashes = new Set(sellsSubmitted(sc).map((x) => x.hash));
                return node.submitted.filter((s) => hashes.has(s.hash));
            };
            const fromLog = recordedLogs().length;
            let aResult: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, a.dex, a.token, null, 'stop-loss', { kind: 'trade', tradeId: aTradeId }, 'triage AUD-EXIT-051 routine exit')
                .then(
                    (v) => (aResult = v),
                    () => (aResult = 'threw'),
                );
            // A's first attempt (nonce N) is never included; a later attempt of A lands, its receipt withheld.
            let firstNonce: number | null = null;
            /** firstNonce as set by the submit loop below (a read through a call, so tsc does not narrow it to null). */
            const firstNonceSeen = (): number | null => firstNonce;
            const hidden = new Set<string>();
            const landIf = (s: Submitted): boolean => !(aSells().includes(s) && s.tx.nonce === firstNonce);
            const hideLater = (): void => {
                for (const s of aSells()) {
                    firstNonce ??= s.tx.nonce;
                    if (s.tx.nonce === firstNonce || hidden.has(s.hash)) continue;
                    node.hideReceipt(s.hash, 1_000_000);
                    hidden.add(s.hash);
                }
            };
            await driveChain(sc, {
                mode: 'land',
                landIf,
                until: () => (hideLater(), aSells().length === 1),
                what: "A's first private sell attempt",
                maxVirtualMs: 60_000,
            });
            const aFirst = must(aSells()[0], 'aFirst');
            await driveChain(sc, {
                mode: 'land',
                landIf,
                until: () => (hideLater(), node.head >= must(aFirst.targetBlocks[1], 'aFirst.targetBlocks[1]')),
                what: "two of A's first attempt's target blocks passing",
                maxVirtualMs: 60_000,
            });

            // B's anti-rug exit, queued behind A's escalation.
            const { triggerAntiRugExit } = await import('../../../src/anti-rug/exitTrigger.ts');
            let bResult: boolean | 'threw' | undefined;
            triggerAntiRugExit(sc.ctx, sc.dex, sc.token, null, { kind: 'trade', tradeId: b.tradeId }, RUG).then(
                (v) => (bResult = v),
                () => (bResult = 'threw'),
            );
            await driveChain(sc, {
                mode: 'land',
                landIf,
                until: () => (hideLater(), aResult !== undefined && bResult !== undefined),
                what: "A's and B's exits ending",
                maxVirtualMs: 300_000,
            });
            let end = Date.now() + 120_000;
            await driveChain(sc, { mode: 'land', landIf, until: () => (hideLater(), Date.now() >= end), what: 'two more minutes with the receipt lagging' });

            // Preconditions: A stepped aside, B's anti-rug sell was mined at N, and A's second attempt was mined at N+1.
            expect(opLogged('mev.escalation.step-aside', fromLog)).toBe(true);
            const bMined = bSells().find((s) => node.isMined(s.hash));
            expect(bMined?.tx.nonce).toBe(firstNonce);
            const aLanded = aSells().find((s) => node.isMined(s.hash));
            expect(aLanded).toBeDefined();
            expect(must(aLanded, 'aLanded').tx.nonce).toBe(must(firstNonceSeen(), "A's first attempt nonce") + 1);
            expect(hidden.has(must(aLanded, 'aLanded').hash)).toBe(true);
            const row = (): AttemptRow =>
                sc.graph.db
                    .prepare("SELECT id, nonce, state, signed_hashes, outcome_json FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1")
                    .get(aTradeId) as AttemptRow;
            // The row holds both attempts' hashes and keeps the first attempt's nonce.
            expect(row().nonce).toBe(firstNonce);
            expect(
                (JSON.parse(row().signed_hashes) as Array<{ hash: string }>).some((h) => h.hash.toLowerCase() === must(aLanded, 'aLanded').hash.toLowerCase()),
            ).toBe(true);
            const closedNotLandedWhileLagging = row().state === 'not-landed';

            // The receipt appears (one more lagging read each, then served).
            for (const h of hidden) node.hideReceipt(h, 1);
            end = Date.now() + 60_000;
            await driveChain(sc, { mode: 'land', landIf, until: () => Date.now() >= end, what: 'one minute with the receipt visible' });
            const saleRecorded =
                (
                    sc.graph.db
                        .prepare("SELECT COUNT(*) AS n FROM trades WHERE action IN ('sell', 'partial_sell') AND lower(tx_hash) = ?")
                        .get(must(aLanded, 'aLanded').hash.toLowerCase()) as { n: number }
                ).n === 1;

            // closes-finding: AUD-EXIT-051
            fixedBug(ctx, 'AUD-EXIT-051', {
                claim: 'later-nonce-sale-closed-not-landed',
                correct: { closedNotLandedWhileLagging: false, saleRecorded: true },
                actual: { closedNotLandedWhileLagging, saleRecorded },
            });
        },
    );
});
