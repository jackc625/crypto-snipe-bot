// test/realpath/triage/AUD-TX-008.test.ts
// Phase 24 plan 24-05 Task 2 (OD-54, D-04): AUD-TX-008, RED first (24-FIX-PROTOCOL.md section 3
// step 2). RPC_TIMEOUT_MS (test/.env.test: 15000) is documented but read nowhere, so no RPC or relay
// call on the signing path has a bound of its own: the providers are new JsonRpcProvider(url) with
// ethers' default request, and every RPC and relay call of an attempt is awaited inside the wallet
// nonce lock.
//
// Two claims, each in its own test (one claim per it):
//   - rpc-call-unbounded-inside-lock: a real ETH V2 snipe. Its first bundle misses its first target
//     block (an empty block is mined one 12 s slot later), so the private attempt reconciles from
//     chain state. The attempt's first receipt read (eth_getTransactionReceipt) is held on the node.
//     A later operation for the wallet is queued on the real lock (probeWalletLock, which signs and
//     sends nothing). Over a bounded 30 s fake-time window after the read parked, measured at the
//     node: when the attempt moved on (its next read, the wallet's eth_getTransactionCount, reached
//     the node), whether it kept reconciling (a further receipt read of its hash), and whether the
//     lock was released before the attempt decided (the probe started). Correct: the held read is
//     given up at RPC_TIMEOUT_MS (15 s), the attempt keeps reconciling, the lock is not released
//     early. Today: the attempt waits on the held read for the whole window, nothing moves on.
//   - relay-call-unbounded: the same snipe with its first relay call, the bundle simulation
//     (eth_callBundle), held at the relay. Correct: the relay call is given up at RPC_TIMEOUT_MS,
//     the attempt fails with nothing sent, and the lock goes to the next operation then. Today: the
//     simulation waits for the whole window with the lock held.
//
// AUD-TX-028 limit (plan notes): a held read on the chain's HTTP provider stalls every later call
// of that provider (the shared eth_chainId check). In the first claim the held read IS on that
// provider, which is the point of the finding; nothing else runs on the chain during the window and
// the probe makes no RPC call, so that stall does not decide the result. The second claim holds a
// relay call, which goes through its own request, not the HTTP provider.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { HoldHandle } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world';
import { listen } from './fixtures/AUD-EXIT-002-position';
import { missBundlesUntil, probeWalletLock, type LockProbe } from './fixtures/AUD-TX-002-lock';

const WINDOW_MS = 30_000;
const STEP_MS = 100;

/** The first node call after `fromSeq` matching `pred`, or undefined. */
function callAfter(sc: Scenario, fromSeq: number, pred: (c: { method: string; params: unknown }) => boolean) {
    return sc.node.callLog.find((c) => c.seq > fromSeq && pred(c));
}

/** The wallet's nonce read (eth_getTransactionCount of the bot wallet). */
function isWalletNonceRead(sc: Scenario) {
    const wallet = sc.wallet.address.toLowerCase();
    return (c: { method: string; params: unknown }) =>
        c.method === 'eth_getTransactionCount' && Array.isArray(c.params) && String(c.params[0]).toLowerCase() === wallet;
}

interface WindowWatch {
    /** Seconds from the park to the first matching event, or null if none came within the window. */
    firstAfterSeconds: number | null;
}

/** Step the window in 100 ms steps, noting when `seen()` first held (relative to `parkedAt`). */
async function watchWindow(parkedAt: number, seen: () => boolean): Promise<WindowWatch> {
    let firstAt: number | null = null;
    const end = parkedAt + WINDOW_MS;
    while (Date.now() < end) {
        await stepFor(Math.min(STEP_MS, end - Date.now()), STEP_MS);
        if (firstAt === null && seen()) firstAt = Date.now();
    }
    return { firstAfterSeconds: firstAt === null ? null : Math.round((firstAt - parkedAt) / 1000) };
}

/** After the claim: release the hold and let the snipe end (bundles missed), so teardown finds no attempt in flight. */
async function finishSnipe(sc: Scenario, held: HoldHandle, probe: LockProbe): Promise<void> {
    if (!held.released) held.release();
    await missBundlesUntil(sc, { until: () => probe.started(), what: 'the snipe ending and the probe getting the lock', maxVirtualMs: 900_000 });
}

describe('AUD-TX-008: no RPC or relay call on the signing path is bounded by RPC_TIMEOUT_MS', () => {
    it('rpc-call-unbounded-inside-lock: a held receipt read of a private buy attempt is waited on for the whole window, inside the wallet lock', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy' });
        const buy = node.submitted[0];
        // Only the first receipt read after the submission is held.
        let held: HoldHandle | undefined;
        held = node.hold('eth_getTransactionReceipt', { after: () => (held?.heldCount ?? 0) === 0 });
        // The bundle misses its first target block: one 12 s slot, then an empty block.
        await stepFor(12_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => held!.parkedNow === 1, { what: "the attempt's first receipt read being held", maxSteps: 10_000 });
        const parkedAt = Date.now();
        const parkedSeq = node.callLog.filter((c) => c.method === 'eth_getTransactionReceipt').at(-1)!.seq;
        const probe = await probeWalletLock(sc);

        const moved = await watchWindow(parkedAt, () => callAfter(sc, parkedSeq, isWalletNonceRead(sc)) !== undefined);
        const keptReconciling =
            callAfter(sc, parkedSeq, (c) => c.method === 'eth_getTransactionReceipt' && Array.isArray(c.params) && String(c.params[0]).toLowerCase() === buy.hash.toLowerCase()) !== undefined;
        const lockReleasedEarly = probe.started();

        knownBug(ctx, 'AUD-TX-008', {
            claim: 'rpc-call-unbounded-inside-lock',
            correct: { heldReadGivenUpAfterSeconds: 15, attemptKeptReconciling: true, lockReleasedEarly: false },
            observed: { heldReadGivenUpAfterSeconds: null, attemptKeptReconciling: false, lockReleasedEarly: false },
            actual: { heldReadGivenUpAfterSeconds: moved.firstAfterSeconds, attemptKeptReconciling: keptReconciling, lockReleasedEarly },
            expectedPlain: 'A receipt read that hangs inside a private buy attempt is given up after RPC_TIMEOUT_MS (15 s); the attempt keeps reconciling from chain state and the wallet lock is not released before it decides.',
            actualPlain: 'The attempt waited on the hung receipt read for the whole 30 s window (ethers default: 300 s) with the wallet lock held; nothing moved on and no error was logged.',
        });

        // Today's shape: the read is still parked, nothing after it reached the node, nothing was logged.
        expect(held!.parkedNow).toBe(1);
        expect(node.callLog.filter((c) => c.seq > parkedSeq && c.method !== 'eth_blockNumber' && c.method !== 'eth_chainId').map((c) => c.method)).toEqual([]);
        expect(recordedLogs().filter((l) => l.obj?.op === 'mev.reconcile.rpc-error')).toEqual([]);
        await finishSnipe(sc, held!, probe);
    });

    it('relay-call-unbounded: a held bundle simulation at the relay is waited on for the whole window, inside the wallet lock', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        let held: HoldHandle | undefined;
        held = node.hold('eth_callBundle', { after: () => (held?.heldCount ?? 0) === 0 });
        await sc.fireNewPair();
        await stepUntilTrue(() => held!.parkedNow === 1, { what: 'the buy attempt\'s bundle simulation being held', maxSteps: 10_000 });
        const parkedAt = Date.now();
        const probe = await probeWalletLock(sc);
        const logFrom = recordedLogs().length;

        const freed = await watchWindow(parkedAt, () => probe.started());
        const simulateFailure = recordedLogs().slice(logFrom).find((l) => l.obj?.op === 'flashbots.simulate.revert');
        const failureCode = (simulateFailure?.obj?.err as { code?: unknown } | undefined)?.code ?? null;

        knownBug(ctx, 'AUD-TX-008', {
            claim: 'relay-call-unbounded',
            correct: { lockFreedAfterSeconds: 15, relayFailureCode: 'TIMEOUT', bundlesSent: 0 },
            observed: { lockFreedAfterSeconds: null, relayFailureCode: null, bundlesSent: 0 },
            actual: { lockFreedAfterSeconds: freed.firstAfterSeconds, relayFailureCode: failureCode, bundlesSent: node.submitted.length },
            expectedPlain: 'A bundle simulation that hangs at the relay is given up after RPC_TIMEOUT_MS (15 s): the attempt fails with nothing sent and the wallet lock goes to the next operation.',
            actualPlain: 'The attempt waited on the hung relay call for the whole 30 s window (ethers default: 300 s) with the wallet lock held; the next operation never started.',
        });

        // Today's shape: the simulation is still parked and the probe waits.
        expect(held!.parkedNow).toBe(1);
        expect(probe.started()).toBe(false);
        await finishSnipe(sc, held!, probe);
    });
});
