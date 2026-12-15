// test/realpath/triage/fixtures/AUD-BUY-053-intent.ts
// Plan 24-25 Task 2 (AUD-BUY-053, WR-08, D-12): src/bot.ts submitBuyTx needs the buy's write-ahead intent
// handle (its intent-less branch is deleted). A test that sends a buy through the real buy seam passes
// this one: the scenario's token and V2 pair on its DEX, the buy's amount and a 60 s swap deadline. Not a
// test file.

import type { Scenario } from '../../harness/world.ts';

/** The BuyIntentHandle a V2 snipe of the scenario's token would pass submitBuyTx. */
export function seamBuyIntent(
    sc: Scenario,
    amountInWei: bigint,
): {
    token: string;
    source: string;
    poolType: 'v2';
    dexName: string;
    feeTier: null;
    pairOrPool: string;
    amountInWei: bigint;
    deadlineTs: number;
    id: number | null;
    reservation: null;
} {
    return {
        token: sc.token.toLowerCase(),
        source: 'factory',
        poolType: 'v2',
        dexName: sc.dex.name,
        feeTier: null,
        pairOrPool: sc.pair,
        amountInWei,
        deadlineTs: Math.floor(Date.now() / 1000) + 60,
        id: null,
        reservation: null,
    };
}
