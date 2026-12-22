// test/realpath/triage/AUD-BUY-057.test.ts
// Phase 24 plan 24-25 Task 4 (D-120): AUD-BUY-057 (24-REVIEW.md IN-08).
//
// The finding: src/bot.ts emitSnipeFailClean logs `attempts: 4` for every fail-clean snipe (a constant:
// "the genuine snipe path passes no explicit retries"), whatever the escalation actually ran, so an
// escalation that ended after its first attempt is reported as four attempts.
//
// How (on the real mechanism): the real V2 snipe handler on the ETH harness chain (Flashbots). Its first
// private attempt reaches the relay, then the global pause is set (the pause_state row the dashboard's
// Pause writes), so the escalation ends at the next attempt's build (plan 24-25 slice 1, AUD-BUY-047);
// every bundle misses its slot (fixtures driveChain 'miss'), so the sent attempt is decided not landed
// and the snipe fails clean (op buy.snipe.fail-clean).
//   - fail-clean-attempts-hard-coded: correct: the fail-clean line reports the attempts the escalation
//     signed (1, the bundles sent). Observed before the fix: it reported 4. Since the fix the count is
//     read from the buy intent's recorded hashes (signedAttempts).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries as logEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/**
 * The log entries of `op`, at least one (plan 28-41): the proof reads opEntries(...)[0] in its fixed text, so the
 * list is typed non-empty and an empty one throws naming what is missing. The test waits for the line first.
 */
function opEntries(op: string): [Record<string, unknown>, ...Record<string, unknown>[]] {
    const [first, ...rest] = logEntries(op);
    return [must(first, `a ${op} log line`), ...rest];
}

function walletBundles(sc: Scenario<'v2'>): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).length;
}

describe('AUD-BUY-057: the fail-clean snipe log hard-codes four attempts', () => {
    it(
        'fail-clean-attempts-hard-coded: a snipe whose escalation ended after one signed attempt is logged as four attempts',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const launch = await sc.fireNewPair();
            const token0 = getAddress('0x' + must(launch.log.topics[1], 'the token0 topic').slice(26));
            const token1 = getAddress('0x' + must(launch.log.topics[2], 'the token1 topic').slice(26));
            let settled = false;
            const snipe = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, token0, token1, sc.pair).finally(() => (settled = true));
            await stepUntilTrue(() => walletBundles(sc) === 1, { what: 'the first buy attempt reaching the relay', maxSteps: 20_000 });
            sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', 'aud-buy-057 pause while the snipe escalates');
            await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the snipe settling', maxVirtualMs: 600_000 });
            await snipe;
            await stepUntilTrue(() => logEntries('buy.snipe.fail-clean').length === 1, { what: 'the fail-clean line', maxSteps: 20_000 });
            // Setup fact: one attempt was signed and sent.
            expect(walletBundles(sc)).toBe(1);

            // closes-finding: AUD-BUY-057
            fixedBug(ctx, 'AUD-BUY-057', {
                claim: 'fail-clean-attempts-hard-coded',
                correct: { attempts: 1 },
                actual: { attempts: opEntries('buy.snipe.fail-clean')[0].attempts },
            });
        },
    );
});
