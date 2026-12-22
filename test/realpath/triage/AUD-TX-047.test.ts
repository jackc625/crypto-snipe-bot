// test/realpath/triage/AUD-TX-047.test.ts
// Phase 24 plan 24-26 Task 4 (AUD-TX-047, 24-REVIEW.md IN-23; D-57): a settling approval lent to an
// anti-rug approval (src/utils/txSettle.ts settleUnderLock, the takeover branch). D-57 has the taker
// re-send the same approval on the stuck nonce: the same token, calldata and value, so the approval did
// take effect. The settle checks the taker's hashes before it checks whether the transaction that mined
// is ours in substance, so it reports 'preempted-by-antirug' and alerts "Nothing of the cancelled
// approval executed".
//
// Claim same-approval-taker-reported-nothing-executed, on the real path: an ETH approval of the scenario
// token (approve(router, max)) sent inside the graph's real withNonceLock and settled there on the sell
// leg (kind approval). It is kept out of every block. An anti-rug approval queues in the priority lane of
// the same lock (op antirug.approve): lent the nonce, it signs the identical approval at the replacement
// bump, records its hash through the grant, broadcasts it, and settles the grant taken once that
// transaction is mined. Correct: the lender reports its approval mined under the taker's hash
// (replaced), with no preempted record and no "nothing executed" alert. Every outcome is read within a
// bounded 2-minute window of fake time.
//
// Converted to fixedBug with the fix: a mined taker hash whose transaction has our target, calldata and value is our outcome (mined, replaced), alerted once as re-sent unchanged (tx.takeover.same-transaction).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, MaxUint256, keccak256, type TransactionResponse } from 'ethers';
import { recordedAlerts } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const GWEI = 1_000_000_000n;
const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);

describe('AUD-TX-047: a same-token approval re-sent by a taker is reported as "nothing executed"', () => {
    it(
        'same-approval-taker-reported-nothing-executed: the anti-rug taker re-sends the identical approval on the lent nonce and it mines; the lender reports its approval mined (replaced)',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const settle = await import('../../../src/submission/txSettle.ts');
            const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            const chain = sc.ctx.chain.name;
            const wallet = sc.ctx.wallet.address;
            const spender = sc.dex.routerAddress;
            const data = ERC20.encodeFunctionData('approve', [spender, MaxUint256]);

            // The lender: a routine approval settling under the wallet lock.
            let sentResolve!: (tx: TransactionResponse) => void;
            const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
            let lenderDone = false;
            let lenderValue: unknown;
            lock.withNonceLock(
                chain,
                wallet,
                async () => {
                    const tx = await sc.ctx.wallet.sendTransaction({
                        to: sc.token,
                        data,
                        value: 0n,
                        gasLimit: 60_000n,
                        type: 2,
                        maxFeePerGas: 30n * GWEI,
                        maxPriorityFeePerGas: 2n * GWEI,
                    });
                    sentResolve(tx);
                    return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'sell', { what: 'approval', kind: 'approval', token: sc.token, spender });
                },
                { op: 'exit.approve' },
            ).then(
                (v) => {
                    lenderDone = true;
                    lenderValue = v;
                },
                (e: unknown) => {
                    lenderDone = true;
                    lenderValue = e;
                },
            );
            await stepUntilTrue(() => sc.node.submitted.length > 0, { what: 'the approval reaching the node', maxSteps: 2_000 });
            const sent = await sentP;
            sc.node.neverMine(sent.hash);

            // The taker: lent the nonce, it re-sends the identical approval at the bump and settles the grant once it mined.
            let takerHash: string | null = null;
            let takerDone = false;
            lock.withNonceLock(
                chain,
                wallet,
                async () => {
                    const scope = lock.currentNonceLockScope(chain, wallet);
                    const grant = scope?.takeoverGrant() ?? null;
                    const payload = settle.takeoverPayloadOf(grant);
                    if (scope === null || grant === null || payload === null) throw new Error('setup: the taker was not lent the settling nonce');
                    const prev = payload.previousBid as { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
                    const raw = await sc.wallet.signTransaction({
                        type: 2,
                        chainId: sc.ctx.chain.chainId,
                        nonce: grant.nonce,
                        to: sc.token,
                        data,
                        value: 0n,
                        gasLimit: 60_000n,
                        maxFeePerGas: (prev.maxFeePerGas * 12n) / 10n,
                        maxPriorityFeePerGas: (prev.maxPriorityFeePerGas * 12n) / 10n,
                    });
                    const hash = keccak256(raw);
                    payload.recordSigned(hash, grant.nonce, { token: sc.token });
                    await sc.ctx.httpProvider.broadcastTransaction(raw);
                    takerHash = hash;
                    const end = Date.now() + 60_000;
                    while (sc.node.statusOf(hash) !== 'mined' && Date.now() < end) await new Promise<void>((r) => setTimeout(r, 250));
                    grant.settle({ status: 'taken', hash });
                },
                { lane: 'priority', op: 'antirug.approve' },
            ).then(
                () => (takerDone = true),
                () => (takerDone = true),
            );
            await stepUntilTrue(() => takerHash !== null, { what: 'the taker broadcasting its approval', maxSteps: 4_000 });
            const taker = must<string>(takerHash, 'the taker hash');
            // Setup facts: the taker signed on the lender's nonce, and its approval is the lender's in substance.
            expect(opEntries('tx.takeover.lend').map((e) => e.takenBy)).toEqual(['antirug.approve']);
            await stepFor(1_000, 50);
            sc.node.mine({ include: [taker] });
            const end = Date.now() + 2 * 60_000;
            let next = Date.now() + 12_000;
            while (!readNow(() => lenderDone && takerDone) && Date.now() < end) {
                await stepFor(250, 50);
                if (Date.now() >= next) {
                    sc.node.mine({ include: [] });
                    next = Date.now() + 12_000;
                }
            }
            const v = lenderValue as { kind?: string; hash?: string; replaced?: boolean } | undefined;
            const nothingExecuted = recordedAlerts()
                .map((a) => a.message)
                .filter((m) => m.includes('Nothing of the cancelled'));

            // closes-finding: AUD-TX-047
            fixedBug(ctx, 'AUD-TX-047', {
                claim: 'same-approval-taker-reported-nothing-executed',
                correct: { settled: true, kind: 'mined', takerHash: true, replaced: true, preemptedLogged: 0, nothingExecutedAlerts: 0 },
                actual: {
                    settled: lenderDone,
                    kind: v?.kind ?? null,
                    takerHash: v?.hash === taker,
                    replaced: v?.replaced ?? null,
                    preemptedLogged: opEntries('tx.preempted.antirug').length,
                    nothingExecutedAlerts: nothingExecuted.length,
                },
            });
        },
    );
});
