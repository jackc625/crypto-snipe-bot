// test/realpath/modules/exit/attemptBudget.test.ts
// Phase 28 plan 28-17 (TEST-06, D-07, D-08): the private attempt budget (WR-04, WR-05) on the real path. Rewritten
// from test/unit/exitEngine/attemptBudget.test.ts, which faked the settle helper (settleUnderLock), the provider and
// the wallet, and drove the loop with a hand-built submit closure.
//
// WR-05: submitWithReconciliation runs `maxRetries + 1` attempts. WR-04: sendTxWithRetry honors an explicit retry
// budget, 0 included (`?? 3`, not `|| 3`), and only a call with no budget (a buy) takes the default 3, so 4 attempts.
// Each case sends through the real sendTxWithRetry, the real Flashbots strategy and the real reconcile loop to the
// FakeNode's relay, inside the graph's real wallet lock; no bundle ever lands, and the case counts the signed
// attempts the relay received. A budget is only observable on a private route: on a passthrough chain the real
// settle helper holds a public send on its nonce until it settles (test/realpath/txSettle.test.ts), so it never
// resubmits.
//
// Covered elsewhere (D-09; 28-PRUNE-LIST.md): escalatePrivateSell's anti-rug budget (1 attempt) and routine budget
// (2 attempts) by test/realpath/modules/exit/exitInclusionLadder.test.ts, and its budget 0 (nothing signed) by
// test/realpath/characterization/submitWithReconciliation.test.ts (pins 715:4). The old "explicit retries=0 → 1
// submission" case is merged into the maxRetries 0 case below (the same call, the same count).
//
// Only the harness mocks are in use (harness/setup.ts).

import { parseEther } from 'ethers';
import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../../harness/world.ts';

const DEAD = '0x000000000000000000000000000000000000dEaD';
const TX = { to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n };

/** A funded ETH world with tip ceilings high enough that no attempt ends at a ceiling before the budget does. */
async function funded(): Promise<Scenario> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        overrides: { MEV_SELL_MAX_PRIORITY_FEE_GWEI: '1000', MEV_BUY_MAX_PRIORITY_FEE_GWEI: '1000' },
    });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

/** The real sendTxWithRetry inside the wallet's real lock; `retries` undefined is a buy with no explicit budget. */
async function send(sc: Scenario, retries: number | undefined): Promise<{ done: () => boolean; error: () => unknown }> {
    const tx = await import('../../../../src/submission/txManager.ts');
    const lock = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
    let done = false;
    let error: unknown;
    const run =
        retries === undefined
            ? () => tx.sendTxWithRetry(async () => ({ ...TX }), sc.ctx)
            : () => tx.sendTxWithRetry(async () => ({ ...TX }), sc.ctx, retries, undefined, undefined, undefined, { leg: 'sell' });
    lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, run, { op: retries === undefined ? 'buy.snipe' : 'exit.sell' }).then(
        () => {
            done = true;
        },
        (e: unknown) => {
            done = true;
            error = e;
        },
    );
    return { done: () => done, error: () => error };
}

/** Step fake time, mining an empty block every 12 s (the bundles miss), until the send ends. */
async function driveToEnd(sc: Scenario, done: () => boolean): Promise<void> {
    const end = Date.now() + 600_000;
    let next = Date.now() + 12_000;
    while (!done()) {
        if (Date.now() >= end) throw new Error('driveToEnd: the send did not end within 600000 virtual ms');
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

/** The distinct signed transactions the relay received from the wallet: one per attempt. */
function signedAttempts(sc: Scenario): number {
    return new Set(sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.hash)).size;
}

describe('the private attempt budget on the real path (WR-04, WR-05)', () => {
    for (const c of [
        { retries: 0, attempts: 1, what: 'an explicit retries=0 (the anti-rug budget 1 after the budget-1 mapping) signs exactly 1 attempt, not 3+1' },
        { retries: 1, attempts: 2, what: 'retries=1 (the routine budget 2 after the budget-1 mapping) signs exactly 2 attempts' },
        { retries: undefined, attempts: 4, what: 'no explicit retries (the buy default 3) signs 4 attempts, unchanged' },
    ]) {
        it(`submitWithReconciliation runs maxRetries+1 attempts: ${c.what}`, { timeout: 120_000 }, async () => {
            const sc = await funded();
            const run = await send(sc, c.retries);
            await driveToEnd(sc, run.done);

            expect(signedAttempts(sc)).toBe(c.attempts);
            expect(run.error()).toBeInstanceOf(Error);
            expect(recordedLogs().filter((l) => l.obj?.op === 'mev.escalation.budget-exhausted')).toHaveLength(1);
        });
    }
});
