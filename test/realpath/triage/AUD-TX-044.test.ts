// test/realpath/triage/AUD-TX-044.test.ts
// Phase 24 plan 24-26 Task 2 (AUD-TX-044, 24-REVIEW.md IN-20): the wallet lock's release
// (src/utils/nonceAuthority.ts release) creates an exit run's hold (holdForRun, AUD-TX-032), which reads
// WATCHDOG_BUDGET_MS, before it clears the holder. If that read throws, the release throws from
// withNonceLock's finally with the holder still set, and the wallet is locked for good: no later op of
// the wallet ever runs. Boot validates the key, so today this needs the value to change at runtime.
//
// Claim release-throw-leaves-wallet-locked, on the graph's own nonce lock and the fake clock: a priority
// op of an exit run that has not finished (a ticket from createNonceLockTicket) sets WATCHDOG_BUDGET_MS
// to a malformed value in its body (restored once the op has settled), and a second op of the wallet
// queues behind it. Correct: the op's own result is returned, the second op runs, and the lock is free
// afterwards. Every outcome is read within 5 s of fake time.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { Wallet } from 'ethers';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor } from '../harness/world';

describe('AUD-TX-044: a throw in the wallet lock\'s release leaves the holder set', () => {
    it('release-throw-leaves-wallet-locked: a priority exit-run op whose release cannot read WATCHDOG_BUDGET_MS keeps the wallet locked, and the next op never runs', async (ctx) => {
        await createScenario({ chain: 'eth', dexType: 'v2' });
        const m = await import('../../../src/utils/nonceAuthority');
        const wallet = Wallet.createRandom().address;
        const ticket = m.createNonceLockTicket();
        const saved = process.env.WATCHDOG_BUDGET_MS;
        let firstOutcome: 'pending' | 'resolved' | 'rejected' = 'pending';
        let secondRan = false;
        let secondOutcome: 'pending' | 'resolved' | 'rejected' = 'pending';
        try {
            let entered!: () => void;
            const inBody = new Promise<void>((r) => (entered = r));
            let go!: () => void;
            const release = new Promise<void>((r) => (go = r));
            const first = m.withNonceLock(wallet, async () => {
                entered();
                await release;
                process.env.WATCHDOG_BUDGET_MS = 'sixty-seconds';
                return 'sold';
            }, { lane: 'priority', op: 'antirug.sell', ticket });
            first.then(
                (v) => (firstOutcome = v === 'sold' ? 'resolved' : 'rejected'),
                () => (firstOutcome = 'rejected'),
            );
            await inBody;
            const second = m.withNonceLock(wallet, async () => {
                secondRan = true;
            }, { lane: 'routine', op: 'test.next' });
            second.then(
                () => (secondOutcome = 'resolved'),
                () => (secondOutcome = 'rejected'),
            );
            go();
            await stepFor(100, 10);
            if (saved === undefined) delete process.env.WATCHDOG_BUDGET_MS;
            else process.env.WATCHDOG_BUDGET_MS = saved;
            await stepFor(4_900, 50);
        } finally {
            if (saved === undefined) delete process.env.WATCHDOG_BUDGET_MS;
            else process.env.WATCHDOG_BUDGET_MS = saved;
            ticket.finish();
        }
        const holderAfter = m.nonceLockHolderOp(wallet);

        knownBug(ctx, 'AUD-TX-044', {
            claim: 'release-throw-leaves-wallet-locked',
            correct: { firstOutcome: 'resolved', secondRan: true, secondOutcome: 'resolved', holderAfter: null },
            observed: { firstOutcome: 'rejected', secondRan: false, secondOutcome: 'pending', holderAfter: 'antirug.sell' },
            actual: { firstOutcome, secondRan, secondOutcome, holderAfter },
            expectedPlain: 'The release clears the holder before it creates the run hold, and a failed hold is logged; the op returns its result and the next op of the wallet runs.',
            actualPlain: 'The release throws while creating the run hold, before it clears the holder: the op rejects with the env error and the wallet stays locked, so the next op never runs.',
        });
    });
});
