// test/realpath/triage/AUD-BUY-047.test.ts
// Phase 24 plan 24-25 Task 2 (D-120): AUD-BUY-047 (24-REVIEW.md WR-02).
//
// The finding: src/bot.ts refuseIfStoppedOrPaused runs once, before the intent row and the first
// signature. The escalation then runs up to 4 attempts by default (src/utils/txManager.ts
// sendTxWithRetry), each rebuilt through the buy builder (cappedBuyBuilder, BroadcastHandle.rebuild) and
// re-signed over several blocks, and none re-checks the pause flag, the dashboard Stop or a shutdown.
// The deliberate buy's private attempt 2 is the same. An operator who presses Pause while a buy is
// escalating still gets further signed attempts of that buy.
//
// How (on the real mechanism), on the ETH harness chain (Flashbots); every private attempt misses its
// slot (fixtures driveChain 'miss'), and the global pause is set (the pause_state row the dashboard's
// Pause writes, through the bot's own db statement) once the first attempt reached the relay:
//   - snipe-attempts-after-pause: the real V2 snipe handler (handleNewPairForChain) on a mined launch.
//   - deliberate-attempt-after-pause: the real executeDeliberateBuy with its default 2 private attempts.
//   Correct:  no attempt is signed after the pause (one attempt reached the relay).
//   Observed: further attempts are signed and sent after the pause.
// An attempt already sent still settles under its own window either way.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { must } from '../../helpers/must.ts';

function walletBundles(sc: Scenario<'v2'>): number {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).length;
}

/** The buy intents' states: the attempt already sent is decided from chain truth, never left open. */
function intentStates(sc: Scenario<'v2'>): string[] {
    return (sc.graph.db.prepare('SELECT state FROM buy_intents ORDER BY id').all() as Array<{ state: string }>).map((r) => r.state);
}

function pause(sc: Scenario<'v2'>, why: string): void {
    sc.graph.dbModule.setPauseState.run(Math.floor(Date.now() / 1000), 'manual', why);
}

describe('AUD-BUY-047: buy escalation attempts after the first are signed without re-checking pause', () => {
    it('snipe-attempts-after-pause: Pause pressed while a snipe escalates does not stop its further attempts', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const launch = await sc.fireNewPair();
        const token0 = getAddress('0x' + must(launch.log.topics[1], 'the token0 topic').slice(26));
        const token1 = getAddress('0x' + must(launch.log.topics[2], 'the token1 topic').slice(26));
        let settled = false;
        const snipe = sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, token0, token1, sc.pair).finally(() => (settled = true));
        await stepUntilTrue(() => walletBundles(sc) === 1, { what: 'the first buy attempt reaching the relay', maxSteps: 20_000 });
        pause(sc, 'aud-buy-047 pause while the snipe escalates');
        await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the snipe settling', maxVirtualMs: 600_000 });
        await snipe;
        // closes-finding: AUD-BUY-047
        fixedBug(ctx, 'AUD-BUY-047', {
            claim: 'snipe-attempts-after-pause',
            correct: { attemptsSent: 1 },
            actual: { attemptsSent: walletBundles(sc) },
        });
        // The attempt sent before the pause missed its slot: decided not landed from chain truth.
        expect(intentStates(sc)).toEqual(['not-landed']);
    });

    it(
        "deliberate-attempt-after-pause: Pause pressed during the deliberate buy's first private attempt does not stop its second",
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_CONFIRM_WINDOW_MS: '5000' } });
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            let settled = false;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
                () => (settled = true),
                () => (settled = true),
            );
            await stepUntilTrue(() => walletBundles(sc) === 1, { what: 'the first private attempt reaching the relay', maxSteps: 20_000 });
            pause(sc, 'aud-buy-047 pause during the deliberate private leg');
            await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the deliberate buy settling', maxVirtualMs: 300_000 });
            // closes-finding: AUD-BUY-047
            fixedBug(ctx, 'AUD-BUY-047', {
                claim: 'deliberate-attempt-after-pause',
                correct: { attemptsSent: 1 },
                actual: { attemptsSent: walletBundles(sc) },
            });
            // The attempt sent before the pause can still land when the buy returns: it is re-checked each
            // block (watchIntent) and decided not landed once its slot passed.
            await driveChain(sc, {
                mode: 'miss',
                until: () => intentStates(sc)[0] !== 'signed',
                what: 'the sent private attempt being decided',
                maxVirtualMs: 120_000,
            });
            expect(intentStates(sc)).toEqual(['not-landed']);
        },
    );
});
