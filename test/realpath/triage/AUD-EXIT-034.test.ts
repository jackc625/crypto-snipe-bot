// test/realpath/triage/AUD-EXIT-034.test.ts
// Phase 24 plan 24-27 Task 4 (AUD-EXIT-034, 24-REVIEW.md CR-09): the no-double-sell guard runs outside the
// wallet lock, so a buy on the freed nonce skips the public fallback and leaves the exit attempt
// unresolvable.
//
// The sites: src/exitEngine.ts submitPrivateSell releases the wallet nonce lock as soon as the private
// escalation returns; fullSellLocked's guard then reconciles the last private attempt for the confirm
// window (45 s) with no lock held. The private sell did not land, so the wallet's next nonce is still N:
// a snipe buy that takes the lock in that window signs at N. When it mines, the guard reads latest > N
// with no receipt of ours as landed-not-ours: no public fallback, a counted failure ('private-
// inconclusive'). decideExitAttempt only knows our own exit hashes as nonce consumers, so the private
// exit attempt stays open every block (and blocks every partial take-profit of the position).
//
// Proof on the real path, claim buy-on-freed-nonce-skips-fallback: a real ETH V2 position, bought and
// armed by the running bot, its router allowance in place, and a second token B on the chain's other V2
// DEX (fixtures/AUD-TX-003-second-launch.ts) whose launch the bot's real listener snipes. A routine
// stop-loss exit (executeFullSell, two private attempts) runs; every private sell bundle of the position
// misses its blocks; every other bundle of the wallet (B's buy) lands, and every public transaction of
// the wallet is mined in the next step. Right after the private escalation gives up
// (exit.private.not-landed), B launches. The chain is driven until the exit returns, then two more
// minutes. Correct: the public fallback sells the position, no failure is counted, and the private exit
// attempt is resolved.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntilTrue } from '../harness/world';
import { driveChain, exitStatusOf, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path';
import { opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch';

describe('AUD-EXIT-034: a buy on the nonce freed during the no-double-sell guard skips the public fallback', () => {
    it('buy-on-freed-nonce-skips-fallback: a snipe buy that takes the freed nonce during the guard reconcile makes the exit skip its fallback, count a failure and leave its attempt open', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        const b = secondLaunch(sc);
        const pos = await heldPosition(sc);
        node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
        await sc.graph.bot.startDexListener(sc.ctx, b.dex, sc.registry);
        await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: "B's listener subscribing to PairCreated" });

        const router = sellRouterOf(sc);
        const isPositionSell = (raw: string): boolean => decodeSellRaw(raw, router, sc.token) !== null;
        const bRouter = getAddress(b.dex.routerAddress);
        const bBuys = (): string[] => node.submitted.filter((s) => s.tx.to !== null && getAddress(s.tx.to) === bRouter).map((s) => s.hash);
        const fromSubmit = node.submitted.length;
        const fromLog = recordedLogs().length;
        let result: boolean | 'threw' | undefined;
        sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-034').then(
            (v) => (result = v),
            () => (result = 'threw'),
        );
        const landIf = (s: { raw: string }): boolean => !isPositionSell(s.raw);
        await driveChain(sc, { mode: 'land', landIf, until: () => opLogged('exit.private.not-landed', fromLog), what: 'the private escalation giving up' });
        await b.fire();
        await driveChain(sc, { mode: 'land', landIf, until: () => result !== undefined, what: 'the exit returning' });
        const end = Date.now() + 120_000;
        await driveChain(sc, { mode: 'land', landIf, until: () => Date.now() >= end, what: 'two more minutes' });

        // Precondition: B's buy was signed and mined.
        expect(bBuys().some((h) => node.isMined(h))).toBe(true);
        const fallbackMined = sellsSince(sc, fromSubmit).some((s) => s.route === 'public' && isPositionSell(s.raw) && node.succeeded(s.hash));
        const privateAttempt = sc.graph.db.prepare("SELECT state, resolved_at FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1").get(pos.tradeId) as { state: string; resolved_at: number | null } | undefined;

        knownBug(ctx, 'AUD-EXIT-034', {
            claim: 'buy-on-freed-nonce-skips-fallback',
            correct: { fallbackMined: true, failureCount: 0, privateAttemptResolved: true },
            observed: { fallbackMined: false, failureCount: 1, privateAttemptResolved: false },
            actual: {
                fallbackMined,
                failureCount: exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? 0,
                privateAttemptResolved: privateAttempt !== undefined && privateAttempt.resolved_at !== null,
            },
            expectedPlain: 'A buy that takes the next nonce while the guard reconciles never makes the exit skip its public fallback: the position is sold and the private attempt is resolved.',
            actualPlain: 'The guard reads the buy at the freed nonce as our sell maybe landing: no public fallback, a counted failure, and the private exit attempt stays open for good.',
        });
    });
});
