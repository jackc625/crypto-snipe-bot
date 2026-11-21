// test/realpath/triage/AUD-BUY-055.test.ts
// Phase 24 plan 24-25 Task 5 (D-120): AUD-BUY-055 (24-REVIEW.md IN-06).
//
// The finding: src/utils/tokenSafety.ts isKnownBadTokenForChain returns false ("not bad") when its
// getCode read throws, the one fail-open gate of the buy path. The V2 and V3 handlers call it right
// after the risk gate; a false lets the snipe go on to the honeypot round trip and the safety bank.
//
// Real path: a real ETH V2 launch, the real listener and handler. The node fails the first eth_getCode
// of the token (failNext, the IO edge), which is the known-bad check's read: nothing before it in the
// handler reads the token's code.
//   - known-bad-read-fails-open: correct: the snipe is refused at the known-bad check ('Known bad token
//     or creator, skipping'). Observed: the check answers "not bad" and the snipe goes on.
// Nothing is bought either way here: ethers answers an identical request made within 250 ms from its
// cache (AbstractProvider cacheTimeout), so the bank's own getCode of the token, a few fake-time
// milliseconds later, gets the same failure and the bytecode scan fails closed (scan-failed). The first
// version of this test (commit 1c2a9183) held the honeypot round trip for 1 s of fake time, as a network
// round trip takes, and measured the buy that follows on the unfixed code: the bank's read was then a
// new request, the scan passed and the bot bought. That hold cannot stay once the fix refuses before
// the round trip (a hold that never parks fails the test), so the claim judges the check's own verdict.
// The outcome is read after a bounded window of 20 s of fake time from the launch.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor } from '../harness/world';
import { listen } from './fixtures/AUD-EXIT-002-position';

const WINDOW_MS = 20_000;

describe('AUD-BUY-055: the known-bad token check fails open on an RPC error', () => {
    it('known-bad-read-fails-open: a launch whose known-bad getCode read fails is not refused at the known-bad check', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        const fault = sc.node.failNext('eth_getCode', { to: sc.token });
        const fromLog = recordedLogs().length;
        await sc.fireNewPair();
        await stepFor(WINDOW_MS);
        const logs = recordedLogs().slice(fromLog);
        // Setup facts: the fault hit the known-bad check's read, and nothing was bought.
        expect(fault.fired).toBe(1);
        expect(logs.some((l) => l.msg === 'Known-bad token check failed')).toBe(true);
        expect(sc.node.submitted).toHaveLength(0);

        knownBug(ctx, 'AUD-BUY-055', {
            claim: 'known-bad-read-fails-open',
            correct: { refusedAsKnownBad: true },
            observed: { refusedAsKnownBad: false },
            actual: { refusedAsKnownBad: logs.some((l) => l.msg === 'Known bad token or creator, skipping') },
            expectedPlain: 'When the known-bad check cannot read the token, the snipe is refused there (fail closed).',
            actualPlain: 'The failed read counts as "not bad", and the snipe goes on to the bank.',
        });
    });
});
