// test/realpath/triage/AUD-EXIT-056.test.ts
// Phase 28 plan 28-52 (AUD-EXIT-056, found by the coverage-gap tests, NAC-7; TEST-10): a chain read that fails right after a
// landed sell was recorded from chain truth ends its finality check for good.
//
// The site: src/exit/attemptRecord.ts recordAttemptFromChain writes the sale row, sets the buy row sold and resolves the
// exit attempt in one transaction, then calls closeRecordedSale (src/exit/attemptRecord.steps.ts), which reads the head
// and the sale's transaction before it starts the finality re-check. When one of those reads fails, the error reaches
// decideExitAttempt's catch (src/exit/attempts.ts), which logs "left open, re-checked at the next block" and starts the
// per-block watch; but the attempt is resolved, so the watch finds no unresolved row and ends without a word. The
// close is never finished and no re-check runs: a reorg of that sale goes unnoticed.
//
// Proof on the real path (fixtures/AUD-EXIT-055-recorded-sale.ts), claim finality-check-lost-after-failed-read: the bot's
// sell landed while it was down; at the boot pass the head read after the sale was recorded fails once. The sale is then
// reorged out before the confirmation depth, for good (another transaction of the wallet takes its nonce). Correct, as
// when that read answers: the position the wallet still holds is pending and monitored again.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import type { FaultHandle } from '../harness/chain.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepFor, stepUntil } from '../harness/world.ts';
import { buyRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { saleRecordedAtRestart } from './fixtures/AUD-EXIT-055-recorded-sale.ts';

describe('AUD-EXIT-056: a failed read after a sale was recorded from chain truth ends its finality check', () => {
    it(
        'finality-check-lost-after-failed-read: the recorded sale is reorged out for good and the still-held position stays sold and unmonitored',
        { timeout: 180_000 },
        async (ctx) => {
            let headRead: FaultHandle | undefined;
            const { sc, sale } = await saleRecordedAtRestart({
                beforeBoot: (s) => {
                    headRead = s.node.failNext('eth_blockNumber', { after: () => opLogged('exit.attempt.recovered-sell') });
                },
            });
            expect(headRead?.fired).toBe(1);
            // The sale is recorded and its attempt resolved, although the pass calls it open.
            expect(opEntries('exit.attempt.open').map((e) => e.why)).toEqual(['inconclusive']);
            expect(sc.graph.db.prepare('SELECT state FROM exit_attempts').all()).toEqual([{ state: 'landed' }]);
            expect(buyRow(sc)?.status).toBe('sold');

            // Past ethers' 250 ms request cache, so the failed head read is not answered to the test's own send.
            await stepFor(500);
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: sc.node.chainId,
                nonce: sale.nonce,
                to: sc.wallet.address,
                value: 0n,
                gasLimit: 21_000n,
                maxFeePerGas: 400_000_000_000n,
                maxPriorityFeePerGas: 20_000_000_000n,
            });
            const other = (await stepUntil(sc.ctx.httpProvider.broadcastTransaction(raw))).hash;
            const fromLog = recordedLogs().length;
            sc.node.mine({ include: [other] });
            for (let i = 0; i < 6; i++) {
                await stepFor(12_000, 50);
                sc.node.mine({ include: [] });
            }
            await stepFor(1_000, 50);
            // The per-block watch of the attempt ended: nothing decided it again.
            expect(opLogged('exit.attempt.inconclusive', fromLog)).toBe(false);
            expect(opLogged('exit.attempt.watch-failed', fromLog)).toBe(false);
            knownBug(ctx, 'AUD-EXIT-056', {
                claim: 'finality-check-lost-after-failed-read',
                correct: { buyRow: 'pending', monitored: true },
                observed: { buyRow: 'sold', monitored: false },
                actual: { buyRow: buyRow(sc)?.status, monitored: sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token) },
                expectedPlain: 'A sale that a reorg undid leaves the position held, and the bot monitors it again.',
                actualPlain: 'One failed node read after the sale was recorded stops the check, so the held position stays marked sold and unwatched.',
            });
        },
    );
});
