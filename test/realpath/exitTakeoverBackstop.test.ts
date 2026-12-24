// test/realpath/exitTakeoverBackstop.test.ts
// Phase 24 plan 24-31 Task 1 (threat T-24-11213; operator ruling D-635; D-48, D-57, D-600): the takeover exemption at
// the two exit hooks that check a dashboard sell's budget, written as a safety backstop.
//
// THIS IS A DIRECT HOOK TEST, NOT A SCENARIO. No real path reaches these hooks with a takeover-tagged record at HEAD:
// a record is tagged takeover only by a lender's settle (src/utils/txSettle.ts payloadFor), the only exit that carries
// a budget is Emergency Sell All (src/api/emergencyJob.ts:207), and every settle of it is on the 'antirug-sell' leg,
// which settleUnderLock never lends (txSettle.ts:308, D-58). The public fallback's hook runs as a lender only through
// the attempt's onSettleSigned, which has no beforeSend. The route table is the Step 0 header of
// test/realpath/triage/AUD-EXIT-049.test.ts. T-24-11213 is recorded not reachable at HEAD, its live cases (WR-66,
// WR-75) fixed under AUD-EXIT-049; D-635 has the exemption written anyway, so a future route that lends a budgeted
// exit cannot make an expired budget refuse another op's anti-rug transaction.
//
// The builders are the hooks' own bodies (src/exitEngine.ts privateSellSignedHook, used by the full private sell;
// fallbackSellSignedHook, used by both public fallback sells), driven with a real createExitBudget whose time has
// passed (the scenario's fixed clock stepped past it) and a recording onSigned function. Nothing is mocked.
//   (a) private-sell hook, takeover-tagged record: recorded, nothing thrown, neither markSigned nor markSellSigned;
//   (b) private-sell hook, plain record: throws budget-expired, nothing recorded or marked;
//   (c) fallback hook, takeover-tagged record: recorded, beforeSend never called;
//   (d) fallback hook, plain record: beforeSend runs and throws (nothing recorded); a cancel-tagged record still skips
//       it (D-600).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { createScenario, stepFor } from './harness/world.ts';

type AttemptSigned = import('../../src/exit/exitEngine.ts').AttemptSigned;

const TAKEOVER: AttemptSigned = { hash: '0x' + '11'.repeat(32), nonce: 7, takeover: { by: 'antirug.sell' } };
const PLAIN: AttemptSigned = { hash: '0x' + '22'.repeat(32), nonce: 7 };
const CANCEL: AttemptSigned = { hash: '0x' + '33'.repeat(32), nonce: 7, cancel: true };

/** A graph on the fixed clock, the exit engine's builders and a budget whose time has passed. */
async function expiredBudgetWorld() {
    const sc = await createScenario({ chain: 'bsc', dexType: 'v3' });
    const { createExitBudget } = await import('../../src/exit/exitBudget.ts');
    const budget = createExitBudget(1_000);
    budget.begin('sell-acquisition');
    await stepFor(1_500, 50);
    expect(budget.expired()).toBe(true);
    return { engine: sc.graph.exitEngine, budget };
}

function whyOf(fn: () => void): string | null {
    try {
        fn();
        return null;
    } catch (err) {
        return (err as { why?: string }).why ?? (err instanceof Error ? err.message : String(err));
    }
}

describe('T-24-11213 backstop (D-635): an expired budget never refuses a takeover-tagged record at the exit hooks', () => {
    it(
        'private-sell hook: a takeover-tagged record is recorded with no budget check and no sell mark (a); a plain record still throws budget-expired (b)',
        { timeout: 60_000 },
        async () => {
            const { engine, budget } = await expiredBudgetWorld();
            const recorded: AttemptSigned[] = [];
            let marked = 0;
            const hook = engine.privateSellSignedHook({ onSigned: (a) => recorded.push(a), markSigned: () => (marked += 1), budget });

            // (a)
            expect(
                whyOf(() => {
                    hook(TAKEOVER);
                }),
            ).toBeNull();
            expect(recorded).toEqual([TAKEOVER]);
            expect(marked).toBe(0);
            expect(budget.sellSigned).toBe(false);

            // (b)
            expect(
                whyOf(() => {
                    hook(PLAIN);
                }),
            ).toBe('budget-expired');
            expect(recorded).toEqual([TAKEOVER]);
            expect(marked).toBe(0);
            expect(budget.sellSigned).toBe(false);
        },
    );

    it(
        'fallback hook: a takeover-tagged record is recorded and beforeSend never runs (c); a plain record runs beforeSend, which throws, and a cancel still skips it (d)',
        { timeout: 60_000 },
        async () => {
            const { engine, budget } = await expiredBudgetWorld();
            const recorded: AttemptSigned[] = [];
            let beforeSendCalls = 0;
            // The full sell's fallbackBeforeSend for a dashboard sell (src/exitEngine.ts): the budget check, then the sell mark.
            const beforeSend = (): void => {
                beforeSendCalls += 1;
                budget.check();
                budget.markSellSigned();
            };
            const hook = engine.fallbackSellSignedHook(beforeSend, (a) => recorded.push(a));

            // (c)
            expect(
                whyOf(() => {
                    hook(TAKEOVER);
                }),
            ).toBeNull();
            expect(recorded).toEqual([TAKEOVER]);
            expect(beforeSendCalls).toBe(0);

            // (d)
            expect(
                whyOf(() => {
                    hook(PLAIN);
                }),
            ).toBe('budget-expired');
            expect(beforeSendCalls).toBe(1);
            expect(recorded).toEqual([TAKEOVER]);
            expect(
                whyOf(() => {
                    hook(CANCEL);
                }),
            ).toBeNull();
            expect(beforeSendCalls).toBe(1);
            expect(recorded).toEqual([TAKEOVER, CANCEL]);
            expect(budget.sellSigned).toBe(false);
        },
    );
});
