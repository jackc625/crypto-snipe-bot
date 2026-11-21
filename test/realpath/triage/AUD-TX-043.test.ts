// test/realpath/triage/AUD-TX-043.test.ts
// Phase 24 plan 24-26 Task 5 (AUD-TX-043, 24-REVIEW.md WR-28; D-33 "never await an alert before a money
// action"): src/utils/txSettle.ts settleUnderLock awaits its operator alerts (stuck, blocked, replaced,
// record-failed, preempted, recovered) while it holds the wallet lock, before its next poll, replacement
// or lend. An alert that never resolves (a Telegram call stalled past its socket timeout) stops the loop
// that holds the lock.
//
// Claim settle-alert-hang-stops-loop, on the real path: an ETH public transaction sent inside the graph's
// real withNonceLock and settled there with an alert channel that records each message and never
// resolves. The sent hash is kept out of every block, so past PUBLIC_TX_WAIT_MS the settle replaces it
// and alerts [TX REPLACED]. A block of the public pool is mined every 12 s of fake time (the replacement
// is in it) until the settle returns, bounded at 3 minutes. Correct: the replacement mined and the settle
// returns 'mined' with the lock released; the [TX REPLACED] alert was sent.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('aud-tx-043.target');

/** One public ETH transaction sent inside the graph's real wallet lock and settled there with `alert`. */
async function sendAndSettle(sc: Scenario, alert: (msg: string) => Promise<void>): Promise<{ sent: TransactionResponse; done(): boolean; value(): unknown }> {
    const settle = await import('../../../src/utils/txSettle');
    const lock = await import('../../../src/utils/nonceAuthority');
    let sentResolve!: (tx: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const tx = await sc.ctx.wallet.sendTransaction({ to: TARGET, value: parseEther('0.001'), gasLimit: 21_000n, type: 2, maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI });
        sentResolve(tx);
        return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'buy', { alert });
    }).then(
        (v) => {
            done = true;
            value = v;
        },
        (e) => {
            done = true;
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > 0, { what: 'the transaction reaching the node', maxSteps: 2_000 });
    return { sent: await sentP, done: () => done, value: () => value };
}

describe('AUD-TX-043: the settle loop awaits its alerts inside the wallet lock', () => {
    it('settle-alert-hang-stops-loop: with an alert channel that never resolves, a mined replacement still settles the nonce', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const alerts: string[] = [];
        const run = await sendAndSettle(sc, (msg) => {
            alerts.push(msg);
            return new Promise<void>(() => {});
        });
        sc.node.neverMine(run.sent.hash);
        const end = Date.now() + 3 * 60_000;
        let next = Date.now() + 12_000;
        while (!run.done() && Date.now() < end) {
            await stepFor(250, 50);
            if (Date.now() >= next) {
                sc.node.mine();
                next = Date.now() + 12_000;
            }
        }
        const replacement = sc.node.submitted.find((s) => s.hash !== run.sent.hash && s.tx.nonce === run.sent.nonce);
        const v = run.value() as { kind?: string } | undefined;

        knownBug(ctx, 'AUD-TX-043', {
            claim: 'settle-alert-hang-stops-loop',
            correct: { replacedAlerted: true, replacementMined: true, settled: true, kind: 'mined' },
            observed: { replacedAlerted: true, replacementMined: true, settled: false, kind: null },
            actual: {
                replacedAlerted: alerts.some((m) => m.includes('[TX REPLACED]')),
                replacementMined: replacement !== undefined && sc.node.statusOf(replacement.hash) === 'mined',
                settled: run.done(),
                kind: v?.kind ?? null,
            },
            expectedPlain: 'A stalled operator alert does not hold up the settle: the mined replacement settles the nonce and the lock is released.',
            actualPlain: 'The settle awaits the [TX REPLACED] alert, which never resolves: the replacement mined but the settle never reads it, and the wallet lock stays held.',
        });
    });
});
