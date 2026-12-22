// test/unit/anti-rug/allowlist.test.ts
// Phase 19 Plan 19-03 Task 2: isAddressAllowlisted (signal-2 lookup), a pure lookup.
//
// Plan 28-40 (D-07, D-10): the verifyAllowlistAtStartup cases (Tests 1-4 and 9) moved to
// test/realpath/modules/anti-rug/allowlist.test.ts, where they run on the scenario's real chain context instead of a
// hand-built one cast to ChainContext. mergeAllowlist (Tests 7 and 8) was removed earlier (WR-01).

import { describe, it, expect } from 'vitest';
import type { AllowlistEntry } from '../../../src/anti-rug/types.ts';
import { initForTest } from '../../rails/initSetup.ts';

const LOCKER_A_ADDR = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const LOCKER_B_ADDR = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const ENTRY_A: AllowlistEntry = {
    address: LOCKER_A_ADDR,
    lockerName: 'Test Locker A',
    provenance: 'hardcoded',
};

const ENTRY_B: AllowlistEntry = {
    address: LOCKER_B_ADDR,
    lockerName: 'Test Locker B (V3)',
    provenance: 'hardcoded',
};

describe('Phase 19 — Allowlist module', () => {
    describe('isAddressAllowlisted (signal-2 lookup)', () => {
        it('Test 5: hit — returns { hit: true, lockerName } case-insensitively', async () => {
            const { isAddressAllowlisted } = await import('../../../src/anti-rug/allowlist.ts');
            await initForTest();

            // Allowlist has lowercased address; query with uppercased one.
            const allowlist: AllowlistEntry[] = [ENTRY_A];
            const upperCased = LOCKER_A_ADDR.toUpperCase();
            const result = isAddressAllowlisted(allowlist, upperCased);

            expect(result.hit).toBe(true);
            expect(result.lockerName).toBe('Test Locker A');
        });

        it('Test 6: miss — returns { hit: false }', async () => {
            const { isAddressAllowlisted } = await import('../../../src/anti-rug/allowlist.ts');
            await initForTest();

            const allowlist: AllowlistEntry[] = [ENTRY_A, ENTRY_B];
            const unknownAddr = '0x9999999999999999999999999999999999999999';
            const result = isAddressAllowlisted(allowlist, unknownAddr);

            expect(result.hit).toBe(false);
            // lockerName MUST be absent when hit is false
            expect(result.lockerName).toBeUndefined();
        });
    });
});
