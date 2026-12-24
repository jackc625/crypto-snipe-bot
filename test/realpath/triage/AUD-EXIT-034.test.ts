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
// the wallet is mined in the next step. While the exit's last private attempt is out, B launches (plan
// 24-31, AUD-EXIT-050, D-625: the guard no longer holds the lock for a second confirm window, so a buy
// launched after the escalation gives up could sign after the fallback instead of on the freed nonce, as
// AUD-EXIT-042's setup found, bcd6c462). The chain is driven until the exit returns, then two more
// minutes. Correct: the public fallback sells the position, no failure is counted, and the private exit
// attempt is resolved.
//
// Converted to fixedBug with the fix: the guard's reconcile and balance re-read run inside the private
// sell's wallet-lock hold (submitPrivateSell's afterMiss), and decideExitAttempt resolves the private attempt
// not-landed (nonce-used-by-other) from the transaction found on chain at its nonce, B's buy (plan 24-30, D-599:
// never from the missing receipt alone, AUD-EXIT-048).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { driveChain, exitStatusOf, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opLogged, subscribedTo } from './fixtures/AUD-EXIT-002-position.ts';
import { secondLaunch } from './fixtures/AUD-TX-003-second-launch.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-EXIT-034: a buy on the nonce freed during the no-double-sell guard skips the public fallback', () => {
    it(
        'buy-on-freed-nonce-skips-fallback: a snipe buy that takes the freed nonce during the guard reconcile makes the exit skip its fallback, count a failure and leave its attempt open',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            const b = secondLaunch(sc);
            const pos = await heldPosition(sc);
            node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            await sc.graph.bot.startDexListener(sc.ctx, b.dex);
            await stepUntilTrue(() => subscribedTo(sc, b.dex.factoryAddress), { what: "B's listener subscribing to PairCreated" });

            const router = sellRouterOf(sc);
            const isPositionSell = (raw: string): boolean => decodeSellRaw(raw, router, sc.token) !== null;
            const bRouter = getAddress(b.dex.routerAddress);
            const bBuys = (): string[] => node.submitted.filter((s) => s.tx.to !== null && getAddress(s.tx.to) === bRouter).map((s) => s.hash);
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            let result: boolean | 'threw' | undefined;
            sc.graph.exitEngine
                .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'triage AUD-EXIT-034')
                .then(
                    (v) => (result = v),
                    () => (result = 'threw'),
                );
            const landIf = (s: { raw: string }): boolean => !isPositionSell(s.raw);
            const privateSells = (): number => node.submitted.filter((s) => s.route === 'bundle' && isPositionSell(s.raw)).length;
            await driveChain(sc, { mode: 'land', landIf, until: () => privateSells() === 2, what: "the exit's last private attempt sent" });
            expect(opLogged('exit.private.not-landed', fromLog)).toBe(false);
            await b.fire();
            await driveChain(sc, { mode: 'land', landIf, until: () => result !== undefined, what: 'the exit returning' });
            const end = Date.now() + 120_000;
            await driveChain(sc, { mode: 'land', landIf, until: () => Date.now() >= end, what: 'two more minutes' });

            // Precondition: B's buy was signed and mined.
            expect(bBuys().some((h) => node.isMined(h))).toBe(true);
            const fallbackMined = sellsSince(sc, fromSubmit).some((s) => s.route === 'public' && isPositionSell(s.raw) && node.succeeded(s.hash));
            const privateAttempt = sc.graph.db
                .prepare("SELECT state, resolved_at FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1")
                .get(pos.tradeId) as { state: string; resolved_at: number | null } | undefined;

            // closes-finding: AUD-EXIT-034
            fixedBug(ctx, 'AUD-EXIT-034', {
                claim: 'buy-on-freed-nonce-skips-fallback',
                correct: { fallbackMined: true, failureCount: 0, privateAttemptResolved: true },
                actual: {
                    fallbackMined,
                    failureCount: exitStatusOf(sc, pos.tradeId)?.exit_failure_count ?? 0,
                    privateAttemptResolved: privateAttempt !== undefined && privateAttempt.resolved_at !== null,
                },
            });
            // The guard decided under the private sell's lock hold: not inconclusive, the exit sold, and the private
            // attempt resolved not-landed from the transaction found on chain at its nonce (plan 24-30, D-599).
            expect(opLogged('exit.fallback.failsafe.inconclusive', fromLog)).toBe(false);
            expect(result).toBe(true);
            expect(privateAttempt?.state).toBe('not-landed');
            const attemptRow = sc.graph.db
                .prepare("SELECT nonce, outcome_json FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1")
                .get(pos.tradeId) as { nonce: number; outcome_json: string };
            const outcome = JSON.parse(attemptRow.outcome_json) as { reason: string; hash?: string };
            const bMined = must(
                node.submitted.find((x) => bBuys().includes(x.hash) && node.isMined(x.hash)),
                'node.submitted.find((x) => bBuys().includes(x.hash) && node.isMined(x.hash))',
            );
            const fallback = must(
                sellsSince(sc, fromSubmit).find((x) => x.route === 'public' && node.succeeded(x.hash)),
                "sellsSince(sc, fromSubmit).find((x) => x.route === 'public' && node.succeeded(x.hash))",
            );
            // The buy-first case this finding is about: B's buy signed at the nonce the missed private attempt left free,
            // the attempt is decided from B's buy (nonce-used-by-other), and the fallback signs at the next nonce.
            expect(bMined.tx.nonce).toBe(attemptRow.nonce);
            expect(outcome.reason).toBe('nonce-used-by-other');
            expect(outcome.hash?.toLowerCase()).toBe(bMined.hash.toLowerCase());
            expect(fallback.tx.nonce).toBe(bMined.tx.nonce + 1);
        },
    );
});
