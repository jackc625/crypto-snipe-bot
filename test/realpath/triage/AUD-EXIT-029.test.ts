// test/realpath/triage/AUD-EXIT-029.test.ts
// Phase 24 plan 24-26 Task 5 (AUD-EXIT-029, 24-REVIEW.md IN-12): src/utils/exitManager.ts
// whenAntiRugUpgradeRequested removes a waiter only when an upgrade of its token arrives. A settle that
// ends normally leaves its waiters in the list, and they fire on a later, unrelated upgrade of the same
// token.
//
// Claim stale-upgrade-waiter-fires-later, on the real path: a routine exit's public sell transaction on
// ETH sent inside the graph's real withNonceLock and settled there (src/utils/txSettle.ts
// settleUnderLock, leg 'sell') with the anti-rug upgrade signal of its token wired as the exit engine
// wires it (src/exitEngine.ts: antiRugUpgradeRequested and whenAntiRugUpgradeRequested of the chain and
// token). The test counts each wait the settle took that resolves after the settle returned. A block of
// the public pool is mined every 12 s of fake time until the settle returns (the transaction is in the
// first). Then a later exit of the same token takes the sell lock with a run ticket and an anti-rug exit
// upgrades it (requestAntiRugUpgrade). Correct: the settle mined; none of its waits fires on that later
// upgrade (each was disposed when the settle ended).
//
// Converted to fixedBug with the fix: whenAntiRugUpgradeRequested returns a wait with a disposer, which the
// settle calls when it ends (the counter reads the wait's promise).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('aud-exit-029.target');
const TOKEN = labelAddress('aud-exit-029.token');

describe('AUD-EXIT-029: whenAntiRugUpgradeRequested waiters are never removed', () => {
    it(
        'stale-upgrade-waiter-fires-later: the waits of a settle that ended normally do not fire on a later upgrade of the same token',
        { timeout: 120_000 },
        async (ctx) => {
            const sc: Scenario = await createScenario({ chain: 'eth', dexType: 'v2' });
            const settle = await import('../../../src/submission/txSettle.ts');
            const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            const exits = await import('../../../src/infra/concurrency/exitManager.ts');
            const chain = sc.ctx.chain.name;
            let done = false;
            let value: unknown;
            let firedAfterEnd = 0;
            const antiRugUpgraded = {
                requested: () => exits.antiRugUpgradeRequested(chain, TOKEN),
                whenRequested: () => {
                    const w = exits.whenAntiRugUpgradeRequested(chain, TOKEN);
                    void w.promise.then(() => {
                        if (done) firedAfterEnd += 1;
                    });
                    return w;
                },
            };
            let sentResolve!: (tx: TransactionResponse) => void;
            const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
            lock.withNonceLock(
                chain,
                sc.ctx.wallet.address,
                async () => {
                    const tx = await sc.ctx.wallet.sendTransaction({
                        to: TARGET,
                        value: parseEther('0.001'),
                        gasLimit: 21_000n,
                        type: 2,
                        maxFeePerGas: 30n * GWEI,
                        maxPriorityFeePerGas: 2n * GWEI,
                    });
                    sentResolve(tx);
                    return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'sell', { kind: 'sell', token: TOKEN, antiRugUpgraded });
                },
                { op: 'exit.sell' },
            ).then(
                (v) => {
                    done = true;
                    value = v;
                },
                (e: unknown) => {
                    done = true;
                    value = e;
                },
            );
            await stepUntilTrue(() => sc.node.submitted.length > 0, { what: 'the sell reaching the node', maxSteps: 2_000 });
            await sentP;
            const end = Date.now() + 2 * 60_000;
            let next = Date.now() + 12_000;
            while (!readNow(() => done) && Date.now() < end) {
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    sc.node.mine();
                    next = Date.now() + 12_000;
                }
            }
            const v = value as { kind?: string } | undefined;

            // A later exit of the same token holds its sell lock with a run ticket; an anti-rug exit upgrades it.
            exits.tryAcquireSellLock(chain, TOKEN, { ticket: lock.createNonceLockTicket(), holder: 'exit' });
            const upgrade = exits.requestAntiRugUpgrade(chain, TOKEN, async () => true);
            await stepFor(1_000, 50);
            exits.releaseSellLock(chain, TOKEN);
            await upgrade;
            await stepFor(1_000, 50);

            // closes-finding: AUD-EXIT-029
            fixedBug(ctx, 'AUD-EXIT-029', {
                claim: 'stale-upgrade-waiter-fires-later',
                correct: { settled: true, kind: 'mined', upgradeRequested: true, staleWaitsFired: false },
                actual: { settled: done, kind: v?.kind ?? null, upgradeRequested: upgrade !== null, staleWaitsFired: firedAfterEnd > 0 },
            });
        },
    );
});
