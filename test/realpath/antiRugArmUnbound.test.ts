// test/realpath/antiRugArmUnbound.test.ts
// Phase 25 plan 25-17 Task 2 (CLEAN-03, T-25-39): the reorg restore with the anti-rug arm unbound fails
// loudly, never silently.
//
// Since plan 25-17 the exit engine imports anti-rug code only from src/anti-rug/registry.ts (import
// cycle 1 removed). restoreHeldAfterReorg re-registers a still-held position through the registry's
// armAntiRugPosition, which calls the registerAntiRugPosition the detector binds when it loads. In the
// running bot it is always bound (the bot imports the detector statically); this pins what happens if
// it is not: the arm rejects (ANTIRUG_ARM_UNBOUND) into the restore's existing catch, which logs
// exit.sell.reorged-restore-antirug-failed, and the restore's one alert says anti-rug NOT re-armed,
// exactly as any failed re-registration does, with the caught error's code as the reason
// (25-REVIEW IN-07/IN-90, OD-78, D-14).
//
// The scenario is AUD-EXIT-020's (test/realpath/triage/AUD-EXIT-020.test.ts): a real ETH V2 snipe,
// bought and armed; another wallet dumps 30 percent of the pool's tokens and the real stop-loss sells
// the whole position; its sell lands in block N, then block N is reorged out with the sell dropped and
// five blocks are mined 12 s apart, so the confirmation-depth re-check restores the position as held.
// The one difference: just before the reorg the arm is unbound, and it is bound again afterwards.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything, and no recording
// is compared.

import { describe, expect, it } from 'vitest';
import { harnessState } from './harness/chain.ts';
import { recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, type Scenario } from './harness/world.ts';
import { driveChain, heldPosition } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade, sellsSubmitted } from './triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opLogged } from './triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../helpers/must.ts';

function registeredWithAntiRug(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId);
}

/** Alert texts sent since `from`. */
function alertsSince(from: number): string[] {
    return harnessState()
        .alerts.slice(from)
        .map((a) => a.message);
}

describe('anti-rug arm unbound at a reorg restore (plan 25-17)', () => {
    it(
        'a sell reorged out with the arm unbound restores the held position without anti-rug, logs the failed re-registration and alerts anti-rug NOT re-armed',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const pos = await heldPosition(sc);
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await driveChain(sc, { mode: 'land', until: () => sellsSubmitted(sc).some((s) => node.isMined(s.hash)), what: 'the stop-loss sell landing' });
            const [sell] = sellsSubmitted(sc).filter((s) => node.isMined(s.hash));
            const sellBlock = must(
                must(
                    node.submitted.find((s) => s.hash === must(sell, 'sell').hash),
                    'node.submitted.find((s) => s.hash === sell.hash)',
                ).block,
                'node.submitted.find((s) => s.hash === sell.hash).block',
            );
            expect(sellBlock).toBe(node.head);
            await stepFor(10_000);
            expect(node.head).toBe(sellBlock);
            // Setup fact: the close is pending at depth 1 and anti-rug has let the position go.
            expect(registeredWithAntiRug(sc, pos.tradeId)).toBe(false);

            const fromAlert = harnessState().alerts.length;
            sc.graph.registry.bindAntiRugArm(undefined as never);
            try {
                node.reorg({ fromBlock: sellBlock, drop: [must(sell, 'sell').hash] });
                expect(node.isMined(must(sell, 'sell').hash)).toBe(false);
                for (let i = 0; i < 5; i++) {
                    await stepFor(12_000);
                    node.mine({ include: [] });
                }
                await stepFor(12_000);
            } finally {
                sc.graph.registry.bindAntiRugArm(sc.graph.detector.registerAntiRugPosition);
            }

            // The restore ran (the position is held again: buy row pending, exit monitor state back) ...
            expect(buyRow(sc)?.status).toBe('pending');
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            // ... and the unbound arm failed loudly into the existing not-re-armed path, never silently.
            expect(opLogged('exit.sell.reorged-restore-antirug-failed', fromLog)).toBe(true);
            // 25-REVIEW IN-90: the failure logged is the unbound arm itself, not any re-registration error.
            const failed = recordedLogs()
                .slice(fromLog)
                .find((l) => l.obj?.op === 'exit.sell.reorged-restore-antirug-failed');
            expect((failed?.obj?.err as { code?: unknown } | undefined)?.code, 'the logged error is the unbound arm').toBe('ANTIRUG_ARM_UNBOUND');
            // 25-REVIEW IN-07/IN-90 (OD-78, D-14): the alert gives the caught error's code as the reason.
            // The LP baseline exists here, so "no LP baseline" would name the wrong cause. The reason is
            // escaped for Telegram's legacy Markdown (escapeTelegramMarkdown, AUD-DB-027), so the raw text
            // carries ANTIRUG\_ARM\_UNBOUND and Telegram shows ANTIRUG_ARM_UNBOUND.
            const reorgAlerts = alertsSince(fromAlert).filter((t) => t.includes('anti-rug NOT re-armed'));
            expect(reorgAlerts, 'one restore alert, saying anti-rug NOT re-armed').toHaveLength(1);
            expect(reorgAlerts[0]).toContain('anti-rug NOT re-armed (re-registration failed: ANTIRUG\\_ARM\\_UNBOUND; inspect by hand)');
            expect(reorgAlerts[0]).not.toContain('no LP baseline');
            expect(registeredWithAntiRug(sc, pos.tradeId)).toBe(false);
        },
    );
});
