// test/realpath/triage/AUD-BUY-009.test.ts
// Phase 23 plan 23-06 Task 2 (AUDIT-02): AUD-BUY-009 (S3), the New-Token alert's honeypot field
// was a hard-coded constant. In src/bot.ts both snipe handlers set `const isHoneypot = false`
// (V2 handleNewPairForChain, V3 handleNewV3PoolForChain) after the third-party honeypot check was
// removed, and the alert printed "Honeypot: `No`" from it; the honeypot check that actually
// gates the buy is the on-chain HoneypotChecker roundtrip, whose verdict and method the field
// never mentioned.
//
// Phase 25 plan 25-19 (CLEAN-05; card OD-76, rulings D-04, D-05, D-06): the alert now reports the
// result that gated the buy. Its honeypot line reads `Honeypot check: ` followed by the backticked
// value `passed (<method>)`, where <method> is the gating result's evidence.method, and there is no
// `Honeypot: ` line. The two knownBug claims are now plain assertions (fixedBug is accepted only
// for the Phase 24 population; AUD-BUY-009's Phase 25 record is written by 25-21).
//
// Proof on the real path: an ordinary ETH launch (V2: a real PairCreated through the real
// listener; V3: a real PoolCreated) runs to the alert through the real safety bank, with the
// scenario's HoneypotChecker answering a clean roundtrip. The alert text is the exact `message`
// the real sendCtxAlert received (recordedAlerts(), plan 23-02). Measured: the roundtrip check ran
// (checker eth_calls on the node), so the gating result is the on-chain contract's
// (method `on-chain-contract`, src/utils/honeypot/checkerContract.ts), and the alert's honeypot
// line names that verdict and method. Each handler is its own case.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

function opLogged(op: string): boolean {
    return recordedLogs().some((l) => l.obj?.op === op);
}

/** Start the real listener and wait for its factory subscription. */
async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the factory' },
    );
}

/** Land the buy and wait until the position is armed, so teardown cancels nothing. */
async function finishBuy(sc: Scenario): Promise<void> {
    const { node, graph } = sc;
    await stepFor(12_000);
    node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row for the buy', maxSteps: 20_000 });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            opLogged('exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: 'the position being armed', maxSteps: 20_000 },
    );
}

/** The method of the harness's gating check: the scenario's on-chain HoneypotChecker roundtrip. */
const GATING_METHOD = 'on-chain-contract';
const EXPECTED_LINE = `Honeypot check: \`passed (${GATING_METHOD})\``;

/** The New-Token alert for this launch, its honeypot line, and whether the roundtrip check ran. */
function measure(sc: Scenario, header: string): { message: string; line: string | undefined; roundtripCheckRan: boolean } {
    const alerts = recordedAlerts().filter((a) => a.message.startsWith(header));
    expect(alerts, `exactly one "${header}" alert`).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ via: 'ctx', chain: sc.chain });
    const message = must(alerts[0], 'alerts[0]').message;
    expect(message).toContain(sc.token);
    const line = message.match(/^Honeypot check: .*$/m)?.[0];
    const checkerCalls = sc.node.callLog.filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase());
    return { message, line, roundtripCheckRan: checkerCalls.length > 0 };
}

describe('AUD-BUY-009: the New-Token alert reports the honeypot verdict that gated the buy', () => {
    it('v2-alert-honeypot-line-reports-gating-verdict: an ordinary V2 launch passes the on-chain roundtrip, and the alert prints Honeypot check: passed (on-chain-contract)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        await sc.fireNewPair();
        await stepUntilTrue(() => recordedAlerts().some((a) => a.message.startsWith('*New Token Detected!*')), {
            what: 'the New Token alert',
            maxSteps: 20_000,
        });
        // The buy lands and is armed whatever the alert says.
        await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the buy being sent', maxSteps: 20_000 });
        await finishBuy(sc);
        const { message, line, roundtripCheckRan } = measure(sc, '*New Token Detected!*');
        expect(roundtripCheckRan, 'the on-chain roundtrip check ran').toBe(true);
        expect(line, 'the honeypot line names the gating verdict and method').toBe(EXPECTED_LINE);
        expect(message).toContain(`\n${EXPECTED_LINE}\n`);
        expect(message, 'no constant Honeypot: Yes/No line').not.toMatch(/^Honeypot: /m);
        // The tax lines still come from the same roundtrip.
        expect(message).toMatch(/^BuyTax: `0bps`$/m);
        expect(message).toMatch(/^SellTax: `0bps`$/m);
    });

    it('v3-alert-honeypot-line-reports-gating-verdict: an ordinary V3 launch passes the on-chain roundtrip, and the alert prints Honeypot check: passed (on-chain-contract)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        await listen(sc);
        await sc.fireNewPool();
        await stepUntilTrue(() => recordedAlerts().some((a) => a.message.startsWith('*New V3 Token Detected!*')), {
            what: 'the New V3 Token alert',
            maxSteps: 20_000,
        });
        await stepUntilTrue(() => sc.node.submitted.length === 1, { what: 'the V3 buy being sent', maxSteps: 20_000 });
        await finishBuy(sc);
        const { message, line, roundtripCheckRan } = measure(sc, '*New V3 Token Detected!*');
        expect(roundtripCheckRan, 'the on-chain V3 roundtrip check ran').toBe(true);
        expect(line, 'the honeypot line names the gating verdict and method').toBe(EXPECTED_LINE);
        expect(message).toContain(`\n${EXPECTED_LINE}\n`);
        expect(message, 'no constant Honeypot: Yes/No line').not.toMatch(/^Honeypot: /m);
    });
});
