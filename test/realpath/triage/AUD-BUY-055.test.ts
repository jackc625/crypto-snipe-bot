// test/realpath/triage/AUD-BUY-055.test.ts
// Phase 24 plan 24-25 Task 5 (D-120): AUD-BUY-055 (24-REVIEW.md IN-06).
//
// The finding: src/utils/tokenSafety.ts isKnownBadTokenForChain returns false ("not bad") when its
// getCode read throws, the one fail-open gate of the buy path. The V2 and V3 handlers call it right
// after the risk gate; a false lets the snipe go on.
//
// Real path: a real ETH V2 launch, the real listener and handler. The node fails the first eth_getCode
// of the token (failNext, the IO edge), which is the known-bad check's read: nothing before it in the
// handler reads the token's code. The honeypot round trip that follows is held for 1 s of fake time (a
// network round trip), so the bytecode scan's later read of the same code is a new request (ethers
// answers an identical request within 250 ms from its cache) and succeeds.
//   - known-bad-read-fails-open: correct: the snipe is refused at the known-bad check ('Known bad token
//     or creator, skipping') and nothing is bought. Observed: the check answers "not bad", the bank
//     passes and the bot buys.
// The outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent
// is then landed and armed so nothing is left in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

const WINDOW_MS = 20_000;

describe('AUD-BUY-055: the known-bad token check fails open on an RPC error', () => {
    it('known-bad-read-fails-open: a launch whose known-bad getCode read fails is not refused and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        const fault = sc.node.failNext('eth_getCode', { to: sc.token });
        // The honeypot round trip (the eth_call to the checker, between the known-bad check and the bank)
        // takes a network round trip; held here for 1 s. Without it the bank's getCode of the token comes
        // within ethers' 250 ms cache of identical requests and is answered with the same failure.
        const roundTrip = sc.node.hold('eth_call', { to: sc.checker });
        const fromLog = recordedLogs().length;
        await sc.fireNewPair();
        await stepUntilTrue(() => roundTrip.parkedNow === 1, { what: 'the honeypot round trip reaching the checker' });
        await stepFor(1_000);
        roundTrip.release();
        await stepFor(WINDOW_MS);
        const logs = recordedLogs().slice(fromLog);
        // Setup facts: the fault hit the known-bad check's read.
        expect(fault.fired).toBe(1);
        expect(logs.some((l) => l.msg === 'Known-bad token check failed')).toBe(true);
        const refusedAsKnownBad = logs.some((l) => l.msg === 'Known bad token or creator, skipping');
        const bought = sc.node.submitted.length > 0;
        if (bought) {
            sc.node.mine({ include: [sc.node.submitted[0].hash] });
            await waitAntiRugArmed(sc);
        }

        knownBug(ctx, 'AUD-BUY-055', {
            claim: 'known-bad-read-fails-open',
            correct: { refusedAsKnownBad: true, bought: false },
            observed: { refusedAsKnownBad: false, bought: true },
            actual: { refusedAsKnownBad, bought },
            expectedPlain: 'When the known-bad check cannot read the token, the snipe is refused (fail closed).',
            actualPlain: 'The failed read counts as "not bad", and the bot buys the token.',
        });
    });
});
