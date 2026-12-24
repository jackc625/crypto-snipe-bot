// test/realpath/modules/buy/snipeFailClean.test.ts
// Phase 28 plan 28-18 (TEST-06, D-07, D-08; AUD-TESTU-014): a snipe fails clean only when nothing it signed can
// land. The V2 pair handler (src/execution/snipeV2.ts) runs the real listener, safety checks and buy; its outcome
// routine (src/execution/snipeOutcome.ts settleSnipeAfterError) decides a throw after the intent row from chain truth
// (AUD-BUY-002, D-12). Rewritten from test/unit/bot/snipeFailClean.test.ts, which mocked the submit to reject and
// asserted "zero ETH spent, no trades row" without modelling whether anything was broadcast or landed, so it encoded
// the S1 AUD-BUY-002 (every error after the submit read as a zero-spend failure) as required behavior.
//
// Two cases, as the finding recommends: a genuine never-broadcast failure (the relay refuses every simulation, so
// the signed bundle never leaves the bot; the old structured fail-clean log case is merged into it,
// 28-PRUNE-LIST.md), and AUD-BUY-002's correct behavior (verified fixed in Phase 24): the strategy throws after the
// bundle for its first target block was sent, a builder includes that bundle, and the bot keeps one row and arms it.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { listen, opEntries, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

function buyRows(sc: Scenario): Array<{ tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT tx_hash, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        tx_hash: string;
        status: string;
    }>;
}

function intentRows(sc: Scenario): Array<{ state: string; resolution_reason: string | null }> {
    return sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents WHERE token = ?').all(sc.token.toLowerCase()) as Array<{
        state: string;
        resolution_reason: string | null;
    }>;
}

function claimHeld(sc: Scenario): boolean {
    return sc.graph.bot.buyClaims.has(sc.graph.bot.buyClaimKey(sc.chain, sc.token));
}

function sendBundles(sc: Scenario): number {
    return sc.node.relay.filter((r) => r.method === 'eth_sendBundle').length;
}

describe('AUD-TESTU-014: a snipe fails clean only when nothing it signed can land', () => {
    it(
        'never broadcast: the relay refuses every simulation, so nothing leaves the bot; the snipe fails clean (structured buy.snipe.fail-clean, no secret), no position row, the intent resolved never-sent and the claim released',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const minedBefore = sc.node.minedCount(sc.wallet.address);
            await listen(sc);
            const simulations = sc.node.failNext('eth_callBundle', { times: 100 });
            const fromLog = recordedLogs().length;
            await sc.fireNewPair();
            await stepUntilTrue(() => opEntries('buy.snipe.fail-clean', fromLog).length === 1, { what: 'the snipe failing clean', maxSteps: 40_000 });
            await stepFor(1_000);

            expect(simulations.fired).toBeGreaterThan(0);
            expect(sendBundles(sc)).toBe(0);
            expect(sc.node.submitted).toEqual([]);
            expect(sc.node.minedCount(sc.wallet.address)).toBe(minedBefore);
            expect(buyRows(sc)).toEqual([]);
            const [intent] = intentRows(sc);
            expect(intent?.state).toBe('not-landed');
            expect(intent?.resolution_reason?.startsWith('never-sent: ')).toBe(true);
            expect(claimHeld(sc)).toBe(false);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);

            const fields = must(opEntries('buy.snipe.fail-clean', fromLog)[0], 'the fail-clean log');
            expect(fields).toMatchObject({ token: sc.token, chain: 'eth', poolType: 'v2', feeTier: null, statsRef: 'op:flashbots.bundle.stats' });
            expect(typeof fields.attempts).toBe('number');
            expect(String(fields.reason)).toContain('injected fault on eth_callBundle');
            expect(typeof fields.remediation).toBe('string');
            // T-21.3-03-06: no secret in the structured alert (no FLASHBOTS_AUTH_KEY, no signed raw transaction).
            const serialized = JSON.stringify(fields);
            expect(serialized).not.toMatch(/FLASHBOTS_AUTH_KEY/i);
            expect(serialized).not.toMatch(/0x[0-9a-f]{200,}/i);
        },
    );

    it(
        'AUD-BUY-002: the strategy throws after its bundle for the first target block was sent, a builder includes that bundle, and the bot keeps one row and arms it (no fail-clean)',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            // Calls 1 and 2 are the library send and the raw send for the first target block; call 3, the raw send
            // for the second target block, is refused (src/submission/mev/flashbots.ts), so the strategy throws.
            const third = sc.node.failNext('eth_sendBundle', { after: () => sendBundles(sc) === 3 });
            const fromLog = recordedLogs().length;
            const launched = await sc.fireNewPair();
            await stepUntilTrue(() => third.fired === 1, { what: 'the relay refusing the fanout send for the second target block' });
            const buy = must(sc.node.submitted[0], 'the buy bundle');
            expect(sc.node.submitted).toHaveLength(1);
            expect(buy.targetBlocks).toEqual([launched.block + 1]);

            await stepFor(12_000);
            expect(sc.node.mine({ include: [buy.hash] })).toBe(launched.block + 1);
            await stepUntilTrue(() => buyRows(sc).length > 0, { what: 'the landed bundle being recorded', maxSteps: 20_000 });
            await waitAntiRugArmed(sc);

            expect(opEntries('buy.snipe.fail-clean', fromLog)).toEqual([]);
            expect(buyRows(sc)).toEqual([{ tx_hash: buy.hash, status: 'pending' }]);
            expect(intentRows(sc).map((r) => r.state)).toEqual(['landed']);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
            expect(sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.pairOrPoolAddress === sc.pair.toLowerCase())).toBe(true);
            expect(claimHeld(sc)).toBe(false);
        },
    );
});
