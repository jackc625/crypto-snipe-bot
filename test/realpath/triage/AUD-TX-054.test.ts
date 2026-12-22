// test/realpath/triage/AUD-TX-054.test.ts
// Phase 24 plan 24-31 Task 6 (AUD-TX-054, 24-REVIEW.md CR-23; D-04): once a settling nonce is consumed by a
// transaction the settle did not sign, its consumer is attributed with no time bound. Since AUD-TX-042 a scan
// with a failed block read is 'incomplete': it only logs and loops (src/utils/txSettle.ts settleUnderLock, the
// `latest > nonce` branch), and only a complete scan that finds nothing counts toward MAX_EMPTY_SCANS. A failed
// head read (getBlockNumber) after the nonce was consumed leaves `scan` null and moves no counter at all. Either
// way the settle never returns: the wallet lock stays held, nothing marks the wallet stuck or alerts, and the
// takeover branch of the same else-if chain is never reached, so a queued anti-rug sell waits until its own
// NONCE_LOCK_PRIORITY_WAIT_MS bound throws it out.
//
// Proof on the real path, two claims, each a BSC public approval (approve(router, max) on the position token)
// sent inside the graph's real withNonceLock and settled there by settleUnderLock, as the exit's approval is.
// Its own hash is kept out of every block; the operator's own transaction at the same nonce (signed with the
// wallet, 1 wei to another address) is mined instead. Right after, an anti-rug sell's acquisition (op
// antirug.sell, priority lane) queues for the wallet. A block every 3 s of fake time, for four minutes.
//   (a) failed-block-read-holds-lock: the settle's start-block read failed (so every pass reads 257 blocks back
//       from the head), and the read of the block holding the consumer fails at every pass.
//   (b) failed-head-read-holds-lock: every head read (eth_blockNumber) fails after the nonce was consumed.
// Correct (D-04: the lock is held until the nonce is decided, no longer; once latest > nonce it is decided and
// only its attribution remains, bounded by PUBLIC_TX_WAIT_MS from the first check that saw it): the settle
// returns nonce-consumed with no hash within PUBLIC_TX_WAIT_MS + 2 x RPC_TIMEOUT_MS of the consumer mining, and
// the queued anti-rug sell takes the wallet lock before its NONCE_LOCK_PRIORITY_WAIT_MS bound.
//
// Converted to fixedBug with the fix: the settle records when a check first saw latest > nonce and, past that
// moment plus PUBLIC_TX_WAIT_MS, returns nonce-consumed with no hash (attribution 'incomplete'), whatever the head
// read or the last pass returned; findConsumer checks that deadline before each block read.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, MaxUint256, toQuantity, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { opEntries } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const GWEI = 1_000_000_000n;
const OTHER = labelAddress('aud-tx-054.operator-other');
const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);

interface Run {
    sent: TransactionResponse;
    /** Releases the settle (it starts only after the test armed its faults). */
    start(): void;
    done(): boolean;
    settledAt(): number | null;
    value(): unknown;
}

/** One BSC public approval sent inside the graph's real wallet lock, settled there once start() is called. */
async function sendApproval(sc: Scenario): Promise<Run> {
    const settle = await import('../../../src/submission/txSettle.ts');
    const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    let sentResolve!: (tx: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let startResolve!: () => void;
    const startP = new Promise<void>((r) => (startResolve = r));
    let done = false;
    let settledAt: number | null = null;
    let value: unknown;
    const before = sc.node.submitted.length;
    lock.withNonceLock(
        sc.ctx.chain.name,
        sc.ctx.wallet.address,
        async () => {
            const tx = await sc.ctx.wallet.sendTransaction({
                to: sc.token,
                data: ERC20.encodeFunctionData('approve', [v2Dex(sc.dex).routerAddress, MaxUint256]),
                value: 0n,
                gasLimit: 60_000n,
                type: 0,
                gasPrice: 3n * GWEI,
            });
            sentResolve(tx);
            await startP;
            return settle.settleUnderLock(tx, sc.ctx.wallet, sc.ctx, 'sell', { what: 'approval', token: sc.token });
        },
        { op: 'exit.approve' },
    ).then(
        (v) => {
            done = true;
            settledAt = Date.now();
            value = v;
        },
        (e: unknown) => {
            done = true;
            settledAt = Date.now();
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: 'the approval reaching the node', maxSteps: 2_000 });
    const sent = await sentP;
    // Past ethers' 250 ms request cache, so the settle's own start-block read reaches the node.
    await stepFor(300, 50);
    return {
        sent,
        start: () => {
            startResolve();
        },
        done: () => done,
        settledAt: () => settledAt,
        value: () => value,
    };
}

/** The operator's own transaction at the approval's nonce, mined in the next block; returns its block number. */
async function consumeNonce(sc: Scenario, sent: TransactionResponse): Promise<number> {
    sc.node.neverMine(sent.hash);
    const raw = await sc.wallet.signTransaction({
        type: 0,
        chainId: sent.chainId,
        nonce: sent.nonce,
        to: OTHER,
        value: 1n,
        gasLimit: 21_000n,
        gasPrice: 6n * GWEI,
    });
    const consumer = sc.node.addForeignTransaction(raw);
    const block = sc.node.mine({ include: [consumer] });
    expect(sc.node.isMined(consumer)).toBe(true);
    return block;
}

/** An anti-rug sell's acquisition of the wallet lock (priority lane): when it was granted, or the error it ended with. */
async function queueAntiRugSell(sc: Scenario): Promise<{ queuedAt: number; acquiredAt(): number | null; error(): unknown }> {
    const lock = await import('../../../src/infra/concurrency/nonceAuthority.ts');
    const queuedAt = Date.now();
    let acquiredAt: number | null = null;
    let error: unknown;
    lock.withNonceLock(
        sc.ctx.chain.name,
        sc.ctx.wallet.address,
        async () => {
            acquiredAt = Date.now();
        },
        { lane: 'priority', op: 'antirug.sell' },
    ).catch((e: unknown) => {
        error = e;
    });
    return { queuedAt, acquiredAt: () => acquiredAt, error: () => error };
}

/** A block every 3 s of fake time, until `done` or four minutes have passed. */
async function drive(sc: Scenario, done: () => boolean): Promise<void> {
    const end = Date.now() + 4 * 60_000;
    let next = Date.now() + 3_000;
    while (!done() && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [] });
            next = Date.now() + 3_000;
        }
    }
}

const BOUND_MS = (): number => Number(process.env.PUBLIC_TX_WAIT_MS) + 2 * Number(process.env.RPC_TIMEOUT_MS);
const PRIORITY_WAIT_MS = (): number => Number(process.env.NONCE_LOCK_PRIORITY_WAIT_MS);

describe('AUD-TX-054: a consumed nonce whose consumer cannot be attributed holds the wallet lock without bound', () => {
    it(
        "failed-block-read-holds-lock: the read of the consumer's block fails at every pass; the settle returns nonce-consumed within the bound and the queued anti-rug sell takes the lock",
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            // A chain long enough that a pass with no start block reads its full MAX_SCAN_BLOCKS + 1 blocks.
            for (let i = 0; i < 300; i++) sc.node.mine({ include: [] });
            const run = await sendApproval(sc);
            let armed = true;
            const startRead = sc.node.failNext('eth_blockNumber', { after: () => armed });
            run.start();
            await stepUntilTrue(() => startRead.fired === 1, { what: "the settle's start-block read", maxSteps: 2_000 });
            const consumerBlock = await consumeNonce(sc, run.sent);
            const minedAt = Date.now();
            const consumerTag = toQuantity(consumerBlock);
            const blockReads = (): Array<{ params: unknown }> => sc.node.callLog.filter((c) => c.method === 'eth_getBlockByNumber');
            const fromReads = blockReads().length;
            const consumerRead = sc.node.failNext('eth_getBlockByNumber', {
                times: 1_000_000,
                after: () => {
                    if (!armed) return false;
                    const c = sc.node.callLog.at(-1);
                    return c !== undefined && c.method === 'eth_getBlockByNumber' && Array.isArray(c.params) && c.params[0] === consumerTag;
                },
            });
            const antiRug = await queueAntiRugSell(sc);
            await drive(sc, () => run.done() && (antiRug.acquiredAt() !== null || antiRug.error() !== undefined));
            armed = false;

            // Preconditions: the start-block read failed, so a pass read back MAX_SCAN_BLOCKS from the head; the
            // consumer's block read failed at every pass.
            const readBlocks = blockReads()
                .slice(fromReads)
                .map((c) => Number(BigInt(must((c.params as string[])[0], '(c.params as string[])[0]'))));
            expect(Math.min(...readBlocks)).toBeLessThanOrEqual(consumerBlock - 200);
            expect(consumerRead.fired).toBeGreaterThan(0);
            expect(opEntries('tx.settle.scan-incomplete').length).toBeGreaterThan(0);

            const v = run.value() as { kind?: string; hash?: string | null } | undefined;
            const settledAt = run.settledAt();
            const acquiredAt = antiRug.acquiredAt();
            // closes-finding: AUD-TX-054
            fixedBug(ctx, 'AUD-TX-054', {
                claim: 'failed-block-read-holds-lock',
                correct: { settled: true, kind: 'nonce-consumed', hash: null, withinBound: true, antiRugAcquired: true, antiRugBeforeItsBound: true },
                actual: {
                    settled: run.done(),
                    kind: v?.kind ?? null,
                    hash: v?.hash ?? null,
                    withinBound: settledAt !== null && settledAt - minedAt <= BOUND_MS(),
                    antiRugAcquired: acquiredAt !== null,
                    antiRugBeforeItsBound: acquiredAt !== null && acquiredAt - antiRug.queuedAt < PRIORITY_WAIT_MS(),
                },
            });
            // It ended at the attribution deadline, not through a found consumer or MAX_EMPTY_SCANS.
            expect(opEntries('tx.settle.nonce-consumed').map((e) => e.attribution)).toEqual(['incomplete']);
        },
    );

    it(
        'failed-head-read-holds-lock: every head read fails after the nonce was consumed; the settle returns nonce-consumed within the bound and the queued anti-rug sell takes the lock',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const run = await sendApproval(sc);
            run.start();
            await stepFor(1_000, 50);
            let consumed = false;
            let armed = true;
            const headReads = sc.node.failNext('eth_blockNumber', { times: 1_000_000, after: () => armed && consumed });
            await consumeNonce(sc, run.sent);
            consumed = true;
            const minedAt = Date.now();
            const antiRug = await queueAntiRugSell(sc);
            await drive(sc, () => run.done() && (antiRug.acquiredAt() !== null || antiRug.error() !== undefined));
            armed = false;

            // Precondition: the settle's head reads failed after the consumer mined.
            expect(headReads.fired).toBeGreaterThan(0);

            const v = run.value() as { kind?: string; hash?: string | null } | undefined;
            const settledAt = run.settledAt();
            const acquiredAt = antiRug.acquiredAt();
            // closes-finding: AUD-TX-054
            fixedBug(ctx, 'AUD-TX-054', {
                claim: 'failed-head-read-holds-lock',
                correct: { settled: true, kind: 'nonce-consumed', hash: null, withinBound: true, antiRugAcquired: true, antiRugBeforeItsBound: true },
                actual: {
                    settled: run.done(),
                    kind: v?.kind ?? null,
                    hash: v?.hash ?? null,
                    withinBound: settledAt !== null && settledAt - minedAt <= BOUND_MS(),
                    antiRugAcquired: acquiredAt !== null,
                    antiRugBeforeItsBound: acquiredAt !== null && acquiredAt - antiRug.queuedAt < PRIORITY_WAIT_MS(),
                },
            });
            // It ended at the attribution deadline, not through a found consumer or MAX_EMPTY_SCANS.
            expect(opEntries('tx.settle.nonce-consumed').map((e) => e.attribution)).toEqual(['incomplete']);
        },
    );
});
