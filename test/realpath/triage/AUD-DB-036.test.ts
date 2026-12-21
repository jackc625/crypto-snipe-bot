// test/realpath/triage/AUD-DB-036.test.ts
// Phase 24 plan 24-23 Task 5 (card OD-57, D-120): AUD-DB-036 (24-REVIEW.md IN-28, S3).
//
// The finding: src/utils/redact.ts knownSecretValues registers only SECRET_KEYS and the URL keys,
// each exactly as written. So:
//   - PRIVATE_KEY set as 0x<hex>: an error that prints the bare hex (no 0x) is not masked;
//   - ETHERSCAN_API_KEY (and the other explorer keys) count as secret for display
//     (isSecretEnvName) but their values are never registered for masking inside text; only the
//     URL rule protects them, and only inside a URL.
//
// How: the reviewer's two values on the real function every operator-path message uses
// (redactText), no scenario: an environment holding a sentinel PRIVATE_KEY (0x and 64 hex digits)
// and a sentinel 34-character ETHERSCAN_API_KEY, and a message that quotes the key's bare hex and
// the API key outside any URL.
//   Correct:  neither value survives (raw, any letter case).
//   Observed before the 24-23 fix: both survive.
// Since the fix, knownSecretValues registers every isSecretEnvName key (a name-pattern-only value of
// at least MIN_SECRET_VALUE_LENGTH) and a 32+ hex-digit value in its 0x and bare forms; the claim
// below is a fixedBug.
//
// The values are test sentinels, never a real key. Nothing here touches the network, data/ or any
// file. Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { redactText } from '../../../src/infra/redact.ts';
import { fixedBug } from '../harness/fixedBug.ts';

const SENTINEL_HEX = 'ab12'.repeat(16); // 64 hex digits
const SENTINEL_API_KEY = 'SENTINELETHERSCANKEY0123456789ABCD'; // 34 characters

describe('AUD-DB-036: the bare hex of a 0x private key and the explorer API keys are not masked in text', () => {
    it('the bare private-key hex and the API key are masked inside a message', (ctx) => {
        const env = { PRIVATE_KEY: `0x${SENTINEL_HEX}`, ETHERSCAN_API_KEY: SENTINEL_API_KEY };
        const out = redactText(`signer rejected key ${SENTINEL_HEX}; explorer answered "invalid api key ${SENTINEL_API_KEY}"`, env);
        // closes-finding: AUD-DB-036
        fixedBug(ctx, 'AUD-DB-036', {
            claim: 'bare-hex-and-api-key-unmasked',
            correct: { bareHexLeaked: false, apiKeyLeaked: false },
            actual: { bareHexLeaked: out.toLowerCase().includes(SENTINEL_HEX), apiKeyLeaked: out.toLowerCase().includes(SENTINEL_API_KEY.toLowerCase()) },
        });
    });
});
