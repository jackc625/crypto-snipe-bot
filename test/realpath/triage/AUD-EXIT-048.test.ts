// test/realpath/triage/AUD-EXIT-048.test.ts
// Phase 24 plan 24-30 Task 1 (AUD-EXIT-048; threat T-24-11711; operator ruling D-599): a landed Flashbots
// partial exit sell whose receipt lags is closed as not landed, so its tier can be sold again.
//
// The site: src/exitEngine.ts decideExitAttempt, the branch plan 24-27 added for AUD-EXIT-034 (CR-09). When the
// wallet's nonce is used, no receipt of the attempt's own hashes is visible and the head is past every bundle's
// lastTargetBlock, it resolves the attempt not-landed (nonce-used-by-other) from the missing receipt alone. A
// node whose receipt index lags the blocks it serves (review L242@0b6e6a0) shows exactly that for a sell that
// landed: the tier is never recorded, the partial-sell gate (hasUnresolvedExitAttempt) reopens and the poll
// sells the same tier again, and the first sale is never written.
//
// Proof on the real path, claim lagging-receipt-flashbots-partial-resold: a real ETH V2 position, bought and
// armed by the running bot, PARTIAL_SELL_TARGETS 2x:25. Another wallet's buy lifts the price about 2.25x and
// the bot's 2x tier goes out as a Flashbots bundle, which a builder includes one slot later (driveChain
// 'land'); every receipt read of the wallet's sells at that first nonce answers null (FakeNode.hideReceipt)
// while the block holding the sell is served as mined. The chain is driven 180 s of fake time (past every
// target block and the per-block re-checks), then the receipt appears and it is driven 60 s more.
// Correct (24-17 rule, D-599): the attempt is not closed not-landed while its sell sits in a block, no second
// partial sell is signed, and once the receipt is visible the landed sale is recorded once (one partial_sell
// row with its hash, the tier completed).
//
// Converted to fixedBug with the fix (plan 24-30, D-599): decideExitAttempt identifies the transaction that used
// the nonce on chain (the bounded block scan decideIntent uses, src/utils/walletNonceScan.ts): one of the attempt's
// own hashes keeps it open until its receipt decides it; another transaction resolves it not-landed; a search
// that has not finished stays open.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

interface AttemptRow {
    id: number;
    kind: string;
    nonce: number | null;
    state: string;
    resolved_at: number | null;
    outcome_json: string | null;
}

describe('AUD-EXIT-048: a landed Flashbots partial sell whose receipt lags is closed not-landed', () => {
    it(
        'lagging-receipt-flashbots-partial-resold: the receipt of a landed Flashbots partial sell lags past every target block; the attempt is closed not-landed and the tier sold again',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
            const { node } = sc;
            expect(sc.ctx.chain.mevStrategy).toBe('flashbots');
            const pos = await heldPosition(sc);
            const fromSubmit = node.submitted.length;
            const attempts = (): AttemptRow[] =>
                sc.graph.db
                    .prepare("SELECT id, kind, nonce, state, resolved_at, outcome_json FROM exit_attempts WHERE trade_id = ? AND kind = 'partial' ORDER BY id")
                    .all(pos.tradeId) as AttemptRow[];
            const partialRows = (): Array<{ tx_hash: string | null }> =>
                sc.graph.db.prepare("SELECT tx_hash FROM trades WHERE action = 'partial_sell' AND buy_trade_id = ? ORDER BY id").all(pos.tradeId) as Array<{
                    tx_hash: string | null;
                }>;

            // Every sell of the wallet at the first partial's nonce has its receipt withheld from its first read.
            let firstNonce: number | null = null;
            const lagged = new Set<string>();
            const lagFirstNonce = (): void => {
                for (const s of sellsSince(sc, fromSubmit)) {
                    firstNonce ??= s.tx.nonce;
                    if (s.tx.nonce !== firstNonce || lagged.has(s.hash)) continue;
                    node.hideReceipt(s.hash, 1_000_000);
                    lagged.add(s.hash);
                }
            };

            // The chain keeps making blocks: an empty block every 12 s while no bundle of the wallet waits for a builder.
            let lastHead = node.head;
            let lastBlockAt = Date.now();
            const chainTicks = (): void => {
                if (node.head !== lastHead) {
                    lastHead = node.head;
                    lastBlockAt = Date.now();
                    return;
                }
                if (Date.now() - lastBlockAt < 12_000) return;
                if (node.submitted.some((s) => s.status === 'accepted' && s.route === 'bundle')) return;
                node.mine({ include: [] });
            };

            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            let end = Date.now() + 180_000;
            await driveChain(sc, {
                mode: 'land',
                what: 'three minutes with the receipt lagging',
                until: () => (lagFirstNonce(), chainTicks(), Date.now() >= end),
            });

            // Preconditions: the first partial went out as a bundle and its transaction is in a block.
            const first = sellsSince(sc, fromSubmit).filter((s) => s.tx.nonce === firstNonce);
            expect(first.length).toBeGreaterThanOrEqual(1);
            expect(first.every((s) => s.route === 'bundle')).toBe(true);
            const landed = first.find((s) => node.isMined(s.hash));
            expect(landed).toBeDefined();
            expect(opLogged('exit.partial.submitted')).toBe(true);

            const firstAttempt = attempts()[0];
            const closedNotLandedWhileLagging = firstAttempt?.state === 'not-landed';
            const secondPartialSigned = attempts().length > 1 || sellsSince(sc, fromSubmit).some((s) => s.tx.nonce !== firstNonce);

            // The receipt appears (one more lagging read each, then served).
            for (const h of lagged) node.hideReceipt(h, 1);
            end = Date.now() + 60_000;
            await driveChain(sc, { mode: 'land', what: 'one minute with the receipt visible', until: () => (chainTicks(), Date.now() >= end) });
            const rows = partialRows();
            const landedSaleRecordedOnce = rows.length === 1 && must(rows[0], 'rows[0]').tx_hash?.toLowerCase() === must(landed, 'landed').hash.toLowerCase();

            // closes-finding: AUD-EXIT-048
            fixedBug(ctx, 'AUD-EXIT-048', {
                claim: 'lagging-receipt-flashbots-partial-resold',
                correct: { closedNotLandedWhileLagging: false, secondPartialSigned: false, landedSaleRecordedOnce: true },
                actual: { closedNotLandedWhileLagging, secondPartialSigned, landedSaleRecordedOnce },
            });
        },
    );
});
