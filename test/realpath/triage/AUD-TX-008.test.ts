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
// Phase 24 plan 24-05 (OD-54, D-04): converted to fixedBug. Every HTTP provider request and every
// relay request on the signing path is bounded by RPC_TIMEOUT_MS (src/utils/provider.ts
// buildHttpProvider, src/utils/boundedRequest.ts); a read that fails inside the confirm window is
// logged (op mev.reconcile.rpc-error) and the window goes on; a simulation that times out fails the
// attempt with nothing sent.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import type { HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { listen } from './fixtures/AUD-EXIT-002-position.ts';
import { missBundlesUntil, probeWalletLock, type LockProbe } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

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
        const buy = must(node.submitted[0], 'buy');
        // Only the first receipt read after the submission is held.
        const held: HoldHandle = node.hold('eth_getTransactionReceipt', { after: () => held.heldCount === 0 });
        // The bundle misses its first target block: one 12 s slot, then an empty block.
        await stepFor(12_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => held.parkedNow === 1, { what: "the attempt's first receipt read being held", maxSteps: 10_000 });
        const parkedAt = Date.now();
        const parkedSeq = must(
            node.callLog.filter((c) => c.method === 'eth_getTransactionReceipt').at(-1),
            "node.callLog.filter((c) => c.method === 'eth_getTransactionReceipt').at(-1)",
        ).seq;
        const probe = await probeWalletLock(sc);

        const moved = await watchWindow(parkedAt, () => callAfter(sc, parkedSeq, isWalletNonceRead(sc)) !== undefined);
        const keptReconciling =
            callAfter(
                sc,
                parkedSeq,
                (c) => c.method === 'eth_getTransactionReceipt' && Array.isArray(c.params) && String(c.params[0]).toLowerCase() === buy.hash.toLowerCase(),
            ) !== undefined;
        const lockReleasedEarly = probe.started();

        // closes-finding: AUD-TX-008
        fixedBug(ctx, 'AUD-TX-008', {
            claim: 'rpc-call-unbounded-inside-lock',
            correct: { heldReadGivenUpAfterSeconds: 15, attemptKeptReconciling: true, lockReleasedEarly: false },
            actual: { heldReadGivenUpAfterSeconds: moved.firstAfterSeconds, attemptKeptReconciling: keptReconciling, lockReleasedEarly },
        });

        // The node never answered the held read (it is still parked there); the bot gave up on it.
        expect(held.parkedNow).toBe(1);
        // The first call after the park is the attempt's nonce read, 15 s later.
        expect(node.callLog.filter((c) => c.seq > parkedSeq && c.method !== 'eth_blockNumber' && c.method !== 'eth_chainId').map((c) => c.method)[0]).toBe(
            'eth_getTransactionCount',
        );
        // Exactly one failed read was logged, the held receipt read, with an ethers TIMEOUT.
        const readFailures = recordedLogs().filter((l) => l.obj?.op === 'mev.reconcile.rpc-error');
        expect(readFailures.map((l) => [l.level, l.obj?.read, (l.obj?.err as { code?: unknown } | undefined)?.code])).toEqual([
            ['warn', 'getTransactionReceipt', 'TIMEOUT'],
        ]);
        await finishSnipe(sc, held, probe);
    });

    it('relay-call-unbounded: a held bundle simulation at the relay is waited on for the whole window, inside the wallet lock', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        const held: HoldHandle = node.hold('eth_callBundle', { after: () => held.heldCount === 0 });
        await sc.fireNewPair();
        await stepUntilTrue(() => held.parkedNow === 1, { what: "the buy attempt's bundle simulation being held", maxSteps: 10_000 });
        const parkedAt = Date.now();
        const probe = await probeWalletLock(sc);
        const logFrom = recordedLogs().length;

        const freed = await watchWindow(parkedAt, () => probe.started());
        const simulateFailure = recordedLogs()
            .slice(logFrom)
            .find((l) => l.obj?.op === 'flashbots.simulate.revert');
        const failureCode = (simulateFailure?.obj?.err as { code?: unknown } | undefined)?.code ?? null;

        fixedBug(ctx, 'AUD-TX-008', {
            claim: 'relay-call-unbounded',
            correct: { lockFreedAfterSeconds: 15, relayFailureCode: 'TIMEOUT', bundlesSent: 0 },
            actual: { lockFreedAfterSeconds: freed.firstAfterSeconds, relayFailureCode: failureCode, bundlesSent: node.submitted.length },
        });

        // The relay never answered the held simulation (still parked); the attempt failed clean on it,
        // and the probe got the lock.
        expect(held.parkedNow).toBe(1);
        expect(probe.started()).toBe(true);
        expect(
            recordedLogs()
                .slice(logFrom)
                .some((l) => l.obj?.op === 'buy.snipe.fail-clean'),
        ).toBe(true);
        await finishSnipe(sc, held, probe);
    });
});
