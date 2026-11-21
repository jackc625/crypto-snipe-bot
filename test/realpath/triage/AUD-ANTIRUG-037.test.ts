// test/realpath/triage/AUD-ANTIRUG-037.test.ts
// Phase 24 plan 24-24 Task 2 (D-120): AUD-ANTIRUG-037 (24-REVIEW.md IN-18).
//
// The finding: the rug-event and escape tickers of src/anti-rug/detector.ts install their block
// listener as `void Promise.resolve(ctx.httpProvider.on('block', ...)).catch(...)` (D-01
// containment). The confirm gate (scheduleConfirmBlocksGate) and the V3 grace watcher
// (handleV3BurnArrival) call `ctx.httpProvider.on('block', ...)` bare and un-awaited: a rejection is
// an unhandledRejection, which triggers the D-01 shutdown in the bot process, and the gate or grace
// watcher silently does not exist.
//
// How: FakeNode cannot make ethers' on('block') reject (its #getSub does no I/O), so the provider's
// `on` is stubbed for 'block' only; every other call, every read included, goes to the scenario's
// real provider and the fake node. A real ETH V2 snipe is bought and armed; the deployer pulls 95
// percent of its liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts pullLiquidity); the
// pull's Burn log is read back from the node with the real provider. The real evaluateRugSignals then
// runs on a context whose httpProvider is that stub: all three signals trip and the confirm gate
// (confirmBlocks 1, the ETH default) installs its block listener. The stub's on('block') returns a
// promise that rejects, and records whether the caller attached a rejection handler to it before
// the rejection (contained) or not (uncontained; the stub then handles it itself, so nothing reaches
// the process).
//   Correct:  no block listener install is left uncontained.
//   Observed: the gate's install is uncontained (1).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks a module.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepUntil, stepUntilTrue } from '../harness/world';
import { heldPosition } from './fixtures/AUD-API-001-dashboard-sell';
import { opLogged } from './fixtures/AUD-EXIT-002-position';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug';

const PAIR_BURN_TOPIC = '0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496';

interface InstallRecord {
    contained: number;
    uncontained: number;
}

/**
 * A promise standing for a failed block-listener install: it rejects a few microtasks after it is
 * returned. A caller that contains it attaches a handler at once (then/catch on the returned
 * promise, directly or through Promise.resolve); the rejection then reaches that handler.
 */
function rejectingInstall(rec: InstallRecord): Promise<never> {
    let reject!: (err: unknown) => void;
    const p = new Promise<never>((_resolve, rej) => {
        reject = rej;
    });
    const nativeThen = p.then.bind(p);
    let handled = false;
    Object.defineProperty(p, 'then', {
        value: (onFulfilled?: (v: never) => unknown, onRejected?: (e: unknown) => unknown) => {
            handled = true;
            return nativeThen(onFulfilled, onRejected);
        },
    });
    void Promise.resolve()
        .then(() => undefined)
        .then(() => {
            if (handled) rec.contained += 1;
            else {
                rec.uncontained += 1;
                nativeThen(undefined, () => undefined);
            }
            reject(new Error('block subscription refused'));
        });
    return p;
}

describe('AUD-ANTIRUG-037: the confirm gate installs its block listener uncontained', () => {
    it('confirm-gate-block-listener-uncontained: a rejected on(\'block\') of the confirm gate is left unhandled', { timeout: 60_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(sc.ctx.chain.antiRug.confirmBlocks).toBe(1);
        const pos = await heldPosition(sc);
        const position = sc.graph.detector.getRegisteredPositions(sc.chain).find((p) => p.tradeId === pos.tradeId)!;
        expect(position).toBeDefined();

        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        const logs = await stepUntil(sc.ctx.httpProvider.getLogs({ address: sc.pair, fromBlock: pull.block, toBlock: pull.block }));
        const burn = logs.find((l) => l.topics[0] === PAIR_BURN_TOPIC && l.transactionHash === pull.hash)!;
        expect(burn).toBeDefined();

        const rec: InstallRecord = { contained: 0, uncontained: 0 };
        const real = sc.ctx.httpProvider;
        const stubProvider = new Proxy(real, {
            get(target, prop) {
                if (prop === 'on') {
                    return (event: unknown, listener: (...args: unknown[]) => void) => (event === 'block' ? rejectingInstall(rec) : target.on(event as string, listener));
                }
                const v: unknown = Reflect.get(target, prop, target);
                return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
            },
        });
        const stubCtx = { ...sc.ctx, httpProvider: stubProvider } as typeof sc.ctx;
        const fromLog = recordedLogs().length;
        const evaluation = await stepUntil(sc.graph.detector.evaluateRugSignals(stubCtx, position, burn));
        expect(evaluation.verdict).toBe('unsafe');
        await stepUntilTrue(() => rec.contained + rec.uncontained >= 1, { what: "the confirm gate's block listener install", maxSteps: 2_000 });
        // Setup fact: the install was the confirm gate's.
        expect(opLogged('antirug.confirm-gate.scheduled', fromLog) || opLogged('antirug.confirm-gate.install-failed', fromLog)).toBe(true);

        knownBug(ctx, 'AUD-ANTIRUG-037', {
            claim: 'confirm-gate-block-listener-uncontained',
            correct: { uncontainedBlockInstalls: 0 },
            observed: { uncontainedBlockInstalls: 1 },
            actual: { uncontainedBlockInstalls: rec.uncontained },
            expectedPlain: "A confirm gate whose block listener cannot be installed handles the failure: it alerts and the rug event is retried.",
            actualPlain: "The confirm gate's block listener install is left unhandled: in the bot a rejection would be an unhandled rejection and the gate would silently not exist.",
        });
    });
});
