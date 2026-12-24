// test/realpath/triage/AUD-TX-041.test.ts
// Phase 24 plan 24-26 Task 4 (AUD-TX-041, 24-REVIEW.md WR-26; D-05): when the broadcast of a same-nonce
// replacement fails (src/utils/txSettle.ts sendReplacement), the settle has already handed the hash to
// the caller's write-ahead record (onSigned) and pushed it, and it returns without raising its bid,
// marking the wallet or alerting. Every poll then signs the same transaction again: the same hash reaches
// onSigned again and again, and the operator hears nothing.
//
// Claim failed-replacement-broadcast-retried-silently, on the real path: an ETH public transaction sent
// inside the graph's real withNonceLock and settled there with an onSigned recorder. The sent hash is kept
// out of every block. Past PUBLIC_TX_WAIT_MS the settle replaces it; the node refuses the next 3
// replacement broadcasts with geth's "insufficient funds" text, then accepts. A block of the public pool
// is mined every 12 s of fake time until the settle returns (bounded at 4 minutes). Correct: each hash
// reaches onSigned once; every refused broadcast is logged as tx.replace.broadcast-failed; the wallet is
// marked stuck while it fails (so its recovery is logged when the nonce settles); the operator gets one
// alert naming the node's error (the 10 x bound rate); the accepted replacement settles the nonce.
//
// Converted to fixedBug with the fix: hashes are deduplicated, and a refused broadcast raises the bid, re-tries every check, marks the wallet stuck and alerts (tx.replace.broadcast-failed).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedAlerts } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('aud-tx-041.target');
const REFUSED = 3;
const NODE_ERROR = 'insufficient funds for gas * price + value';

/** One public ETH transaction sent inside the graph's real wallet lock and settled there, onSigned recorded. */
async function sendAndSettle(sc: Scenario, signed: string[]): Promise<{ sent: TransactionResponse; done(): boolean; value(): unknown }> {
    const settle = await import('../../../src/submission/txSettle.ts');
    const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    let sentResolve!: (tx: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const tx = await sc.ctx.wallet.sendTransaction({
            to: TARGET,
            value: parseEther('0.001'),
            gasLimit: 21_000n,
            type: 2,
            maxFeePerGas: 30n * GWEI,
            maxPriorityFeePerGas: 2n * GWEI,
        });
        sentResolve(tx);
        return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'buy', { onSigned: (hash) => signed.push(hash) });
    }).then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > 0, { what: 'the transaction reaching the node', maxSteps: 2_000 });
    return { sent: await sentP, done: () => done, value: () => value };
}

describe('AUD-TX-041: a failed replacement broadcast is retried silently every poll', () => {
    it(
        'failed-replacement-broadcast-retried-silently: three replacement broadcasts are refused; each hash reaches onSigned once, each refusal is logged, the wallet is marked stuck and the operator is alerted',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const signed: string[] = [];
            const run = await sendAndSettle(sc, signed);
            sc.node.neverMine(run.sent.hash);
            const refusals = sc.node.failNext('eth_sendRawTransaction', { times: REFUSED, error: { code: -32000, message: NODE_ERROR } });
            const end = Date.now() + 4 * 60_000;
            let next = Date.now() + 12_000;
            while (!run.done() && Date.now() < end) {
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    sc.node.mine();
                    next = Date.now() + 12_000;
                }
            }
            const v = run.value() as { kind?: string } | undefined;
            const alerted = recordedAlerts()
                .map((a) => a.message)
                .filter((m) => m.includes(NODE_ERROR));

            // closes-finding: AUD-TX-041
            fixedBug(ctx, 'AUD-TX-041', {
                claim: 'failed-replacement-broadcast-retried-silently',
                correct: {
                    settled: true,
                    kind: 'mined',
                    refused: REFUSED,
                    duplicateOnSigned: 0,
                    broadcastFailedLogged: REFUSED,
                    stuckRecovered: 1,
                    alerted: 1,
                },
                actual: {
                    settled: run.done(),
                    kind: v?.kind ?? null,
                    refused: refusals.fired,
                    duplicateOnSigned: signed.length - new Set(signed).size,
                    broadcastFailedLogged: opEntries('tx.replace.broadcast-failed').length,
                    stuckRecovered: opEntries('tx.stuck.recovered').length,
                    alerted: alerted.length,
                },
            });
        },
    );
});
