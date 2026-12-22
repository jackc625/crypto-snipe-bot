// test/realpath/triage/AUD-EXIT-020.test.ts
// Phase 24 plan 24-03 Task 12 (R3, AC-16; card OD-42 / D-36): AUD-EXIT-020, exit teardown trusts one
// balance read at one confirmation, so a reorg of the sell block leaves a held position torn down.
//
// The sites (re-read at HEAD): src/exitEngine.ts executeFullSell, once the sell landed (on ETH the
// Flashbots bundle wait answers BundleIncluded as soon as its target block holds it, one
// confirmation), reads balanceOf at the node's head and, at or under dust, runs teardownGenuineClose
// at once: the buy row 'sold', the token's timers cleared, exit_state deleted, the anti-rug
// subscription removed. Nothing re-checks the balance later or waits for a confirmation depth.
//
// The reorg is driven at the RPC surface with the harness capability added for this triage
// (FakeNode.reorg, test/realpath/harnessReorg.test.ts): the sell block is replaced by one without
// the sell (new block hash, the sell's receipt and logs gone, the wallet's nonce back). The token's
// balanceOf read (fixtures/AUD-EXIT-001-sell-path.ts installSellPath: bought minus every MINED sell)
// follows the reorged chain by construction, so the wallet holds the whole position again.
//
// Proof on the real path, claim teardown-after-one-confirmation: a real ETH V2 snipe, bought and
// armed; another wallet dumps 30 percent of the pool's tokens and the real stop-loss sells the whole
// position privately; its bundle lands in block N and the bot tears the position down. Then block N
// is reorged out with the sell dropped (no block above N had been mined yet: the reorg is at depth
// 1), and five more blocks are mined, one per 12 s of fake time.
// Correct (D-36, D-04): a position the wallet still holds is still monitored: teardown waits for the
// confirmation depth, or re-checks the balance a few blocks later and re-arms. Today: the exit
// monitor's state is gone, anti-rug has unregistered the position and the buy row says sold, while the
// wallet holds every token it bought.
//
// Phase 24 plan 24-05 (OD-42, D-36; OD-54, D-04): converted to fixedBug. The full sell's inclusion is
// re-checked at <PREFIX>_CONFIRM_DEPTH (AUD-TX-012's re-check, src/utils/mevStrategies/
// reconciliation.ts startInclusionRecheck); a sell reorged out while the wallet still holds the
// position restores it as held (src/exitEngine.ts restoreHeldAfterReorg). The 24-05 contingency for
// AUD-EXIT-020 fired on that commit (the flip gate reported this test flipping), so the fix commit
// names AUD-EXIT-020, and the rest of its ruled fix (D-36: the balance re-checked a few blocks later
// before the teardown) is the next commit: a landed sell that closes the position deletes its
// exit_state only once the sell is final at the confirmation depth and a re-read balance is still at
// or below dust.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

function registeredWithAntiRug(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId);
}

describe('AUD-EXIT-020: teardown on one confirmation', () => {
    it(
        'teardown-after-one-confirmation: a sell block reorged out after the bot tore the position down leaves the still-held position unmonitored',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            // The sell bundle lands in block N (the head), then 10 s pass with no new block: today the bot
            // learns of the inclusion on its next block poll and tears down at depth 1 within them; a bot
            // that waits for a confirmation depth is still waiting.
            await driveChain(sc, { mode: 'land', until: () => sellsSubmitted(sc).some((s) => node.isMined(s.hash)), what: 'the stop-loss sell landing' });
            const sell = must(sellsSubmitted(sc).filter((s) => node.isMined(s.hash))[0], 'the mined sell');
            const sellBlock = must(
                must(
                    node.submitted.find((s) => s.hash === sell.hash),
                    'node.submitted.find((s) => s.hash === sell.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === sell.hash).block',
            );
            expect(sellBlock).toBe(node.head);
            await stepFor(10_000);
            expect(node.head).toBe(sellBlock);
            const tornDownAtDepth1 = exitStateRow(sc, pos.tradeId) === undefined;
            const closePendingAtDepth1 = !tornDownAtDepth1 && buyRow(sc)?.status === 'sold' && !registeredWithAntiRug(sc, pos.tradeId);

            // The reorg: block N is replaced by one without the sell; the wallet holds the position again.
            node.reorg({ fromBlock: sellBlock, drop: [sell.hash] });
            expect(node.isMined(sell.hash)).toBe(false);
            for (let i = 0; i < 5; i++) {
                await stepFor(12_000);
                node.mine({ include: [] });
            }
            await stepFor(12_000);
            const monitored = exitStateRow(sc, pos.tradeId) !== undefined || registeredWithAntiRug(sc, pos.tradeId);

            // closes-finding: AUD-EXIT-020
            fixedBug(ctx, 'AUD-EXIT-020', {
                claim: 'teardown-after-one-confirmation',
                correct: { heldPositionMonitoredAfterReorg: true },
                actual: { heldPositionMonitoredAfterReorg: monitored },
            });
            // Correct-behavior detail (each replaces a pin of the buggy shape): the sell was executed
            // (exit.full.executed); at depth 1 the close was pending (buy row sold, poll and anti-rug
            // stopped, exit_state kept until the sell is final at the confirmation depth, D-36), then
            // restored once the re-check at depth found the sell gone: exit_state exists, the position is
            // registered with anti-rug again and the buy row is pending.
            expect(tornDownAtDepth1).toBe(false);
            expect(closePendingAtDepth1).toBe(true);
            expect(opLogged('exit.full.close-pending', fromLog)).toBe(true);
            expect(opLogged('exit.full.executed', fromLog)).toBe(true);
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            expect(registeredWithAntiRug(sc, pos.tradeId)).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );
});
