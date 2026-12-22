// test/realpath/triage/AUD-TX-045.test.ts
// Phase 24 plan 24-26 Task 5 (AUD-TX-045, 24-REVIEW.md IN-21): every poll of src/utils/txSettle.ts
// settleUnderLock registers a new whenYieldRequested listener and a new anti-rug upgrade wait, and they
// are dropped only when the lock is released or the upgrade arrives, so a D-05 quarantine lasting hours
// builds up thousands of them.
//
// Claim settle-registers-waits-every-poll, on the real path: a routine exit's public sell transaction on
// ETH sent inside the graph's real withNonceLock and settled there (leg 'sell') with the anti-rug
// upgrade signal of its token wired as the exit engine wires it (src/exitEngine.ts), the test counting
// each upgrade wait the settle takes. The transaction is kept out of blocks for 40 s of fake time (about
// ten polls), then a block of the public pool is mined every 12 s until the settle returns. Correct: the
// settle mined, and took one upgrade wait for the whole settle, raced on every poll. (The yield listener,
// which the lock keeps internally, follows the same rule in the fix: one per lend cycle.)
//
// Converted to fixedBug with the fix: one upgrade wait per settle and one yield listener per lend cycle,
// raced on every poll.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('aud-tx-045.target');
const TOKEN = labelAddress('aud-tx-045.token');

describe('AUD-TX-045: settle-loop listeners pile up for the whole length of a settle', () => {
    it('settle-registers-waits-every-poll: a settle that polls about ten times takes one upgrade wait', { timeout: 120_000 }, async (ctx) => {
        const sc: Scenario = await createScenario({ chain: 'eth', dexType: 'v2' });
        const settle = await import('../../../src/submission/txSettle.ts');
        const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
        const exits = await import('../../../src/infra/concurrency/exitManager.ts');
        const chain = sc.ctx.chain.name;
        let done = false;
        let value: unknown;
        let waits = 0;
        const antiRugUpgraded = {
            requested: () => exits.antiRugUpgradeRequested(chain, TOKEN),
            whenRequested: () => {
                waits += 1;
                return exits.whenAntiRugUpgradeRequested(chain, TOKEN);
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
        await stepFor(40_000, 50);
        const end = Date.now() + 2 * 60_000;
        let next = Date.now();
        while (!readNow(() => done) && Date.now() < end) {
            if (Date.now() >= next) {
                sc.node.mine();
                next = Date.now() + 12_000;
            }
            await stepFor(250, 50);
        }
        const v = value as { kind?: string } | undefined;

        // closes-finding: AUD-TX-045
        fixedBug(ctx, 'AUD-TX-045', {
            claim: 'settle-registers-waits-every-poll',
            correct: { settled: true, kind: 'mined', oneUpgradeWait: true },
            actual: { settled: done, kind: v?.kind ?? null, oneUpgradeWait: waits === 1 },
        });
    });
});
