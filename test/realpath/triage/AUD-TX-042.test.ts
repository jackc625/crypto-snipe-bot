// test/realpath/triage/AUD-TX-042.test.ts
// Phase 24 plan 24-26 Task 3 (AUD-TX-042, 24-REVIEW.md WR-27; D-04): the consumed-nonce scan of the
// settle helper (src/utils/txSettle.ts settleUnderLock, findConsumer) skips a block whose full read
// failed and then reports "nothing found". The settle counts that as an empty scan, and after three of
// them reports the nonce consumed by an unknown transaction, even when the block it could not read holds
// our own repriced copy of the transaction.
//
// Claim degraded-scan-reports-own-copy-consumed, on the real path: an ETH public transaction sent inside
// the graph's real withNonceLock and settled there, as every caller does. The sent hash is kept out of
// every block; our own repriced copy (same target, calldata and value, higher fees) is mined instead. From
// then on the node fails the next 40 full-block reads (eth_getBlockByNumber), while the nonce, receipt and
// block-number reads answer. Correct: a scan with a failed block read decides nothing, so the settle keeps
// the lock and scans again; once the reads answer it finds the copy and reports it mined under the copy's
// hash (replaced). Every outcome is read within a bounded 3-minute window of fake time.
//
// Converted to fixedBug with the fix: a scan with a failed block read is 'incomplete' (logged
// tx.settle.scan-incomplete) and never counted as an empty scan.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('aud-tx-042.target');
const FAILED_BLOCK_READS = 40;

/** One public ETH transaction sent inside the graph's real wallet lock and settled there. */
async function sendAndSettle(sc: Scenario): Promise<{ sent: TransactionResponse; done(): boolean; value(): unknown }> {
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
        return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'buy');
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

describe('AUD-TX-042: the consumed-nonce scan counts failed block reads as empty scans', () => {
    it(
        'degraded-scan-reports-own-copy-consumed: full-block reads fail after our repriced copy mined; the settle keeps scanning and reports the copy mined, not the nonce consumed',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const run = await sendAndSettle(sc);
            const o = run.sent;
            sc.node.neverMine(o.hash);
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: o.chainId,
                nonce: o.nonce,
                to: must(o.to, 'o.to'),
                data: o.data,
                value: o.value,
                gasLimit: o.gasLimit,
                maxFeePerGas: (must(o.maxFeePerGas, 'o.maxFeePerGas') * 12n) / 10n,
                maxPriorityFeePerGas: (must(o.maxPriorityFeePerGas, 'o.maxPriorityFeePerGas') * 12n) / 10n,
            });
            const copy = sc.node.addForeignTransaction(raw);
            let copyMined = false;
            const blockReads = sc.node.failNext('eth_getBlockByNumber', { times: FAILED_BLOCK_READS, after: () => copyMined });
            sc.node.mine({ include: [copy] });
            copyMined = true;
            // A block every 12 s of fake time, for at most 3 minutes, until the settle returns.
            const end = Date.now() + 3 * 60_000;
            let next = Date.now() + 12_000;
            while (!run.done() && Date.now() < end) {
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    sc.node.mine({ include: [] });
                    next = Date.now() + 12_000;
                }
            }
            const v = run.value() as { kind?: string; hash?: string | null; replaced?: boolean } | undefined;

            // closes-finding: AUD-TX-042
            fixedBug(ctx, 'AUD-TX-042', {
                claim: 'degraded-scan-reports-own-copy-consumed',
                correct: { settled: true, kind: 'mined', ownCopy: true, replaced: true, consumedLogged: 0, readsFailed: true },
                actual: {
                    settled: run.done(),
                    kind: v?.kind ?? null,
                    ownCopy: v?.hash === copy,
                    replaced: v?.replaced ?? null,
                    consumedLogged: opEntries('tx.settle.nonce-consumed').length,
                    readsFailed: blockReads.fired > 0,
                },
            });
        },
    );
});
