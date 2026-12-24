// test/realpath/modules/anti-rug/allowlist.test.ts
// Phase 28 plan 28-40 (D-07, D-10): verifyAllowlistAtStartup (D-LIST-VERIFY), moved from
// test/unit/anti-rug/allowlist.test.ts, whose cases passed a hand-built context (a chain name and a vi.fn getCode)
// cast to ChainContext. Here the context is the scenario's real eth ChainContext: each getCode is a real eth_getCode
// the fake node answers from the code set on it, the fatal log and the dump are read from the bot's own log
// capture, and process.exit is spied (an exit that throws, so the refusal ends the call as the real exit would).
//
// The same five cases: every non-dead entry of both lists is read, an entry with no code is fatal and exits 1, the
// dead address is never read, a clean list is logged once with each entry's provenance and pool type, and a dead
// address from the env overlay is skipped like the hardcoded one.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it, vi } from 'vitest';
import type { AllowlistEntry } from '../../../../src/anti-rug/types.ts';
import { DEAD_ADDRESS } from '../../../../src/anti-rug/events.ts';
import { must } from '../../../helpers/must.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';

const LOCKER_A_ADDR = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const LOCKER_B_ADDR = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const ENTRY_DEAD: AllowlistEntry = { address: DEAD_ADDRESS, lockerName: '0xdEaD burn address (universal)', provenance: 'hardcoded' };
const ENTRY_A: AllowlistEntry = { address: LOCKER_A_ADDR, lockerName: 'Test Locker A', provenance: 'hardcoded' };
const ENTRY_B: AllowlistEntry = { address: LOCKER_B_ADDR, lockerName: 'Test Locker B (V3)', provenance: 'hardcoded' };

const FATAL_MSG = 'Anti-rug allowlist address has no code (EOA?) — refusing to start';
const DUMP_MSG = 'Anti-rug allowlist verified at startup';

/** The addresses (lower case) the node was asked eth_getCode for since `from`. */
function codeReads(sc: Scenario, from: number): string[] {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.method === 'eth_getCode')
        .map((c) => String(must((c.params as unknown[])[0], 'the eth_getCode address')).toLowerCase());
}

async function verify(sc: Scenario, v2: AllowlistEntry[], v3: AllowlistEntry[]): Promise<void> {
    const { verifyAllowlistAtStartup } = await import('../../../../src/anti-rug/allowlist.ts');
    await stepUntil(verifyAllowlistAtStartup(sc.ctx, v2, v3));
}

describe('verifyAllowlistAtStartup (D-LIST-VERIFY) on the real chain context', () => {
    it('Test 1: getCode is read for every non-dead entry across the V2 and V3 lists', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setCode(LOCKER_A_ADDR, '0x1234');
        sc.node.setCode(LOCKER_B_ADDR, '0x1234');
        const from = sc.node.callLog.length;

        await verify(sc, [ENTRY_A, ENTRY_DEAD], [ENTRY_B]);

        const read = codeReads(sc, from);
        expect(read).toHaveLength(2);
        expect(read).not.toContain(DEAD_ADDRESS.toLowerCase());
        expect(read).toContain(LOCKER_A_ADDR);
        expect(read).toContain(LOCKER_B_ADDR);
    });

    it('Test 2: an entry with no code (eth_getCode answers 0x) is logged fatal and exits 1', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((): never => {
            throw new Error('process.exit-called');
        });
        try {
            const { verifyAllowlistAtStartup } = await import('../../../../src/anti-rug/allowlist.ts');
            await expect(stepUntil(verifyAllowlistAtStartup(sc.ctx, [ENTRY_A], []))).rejects.toThrow('process.exit-called');
            expect(exitSpy).toHaveBeenCalledWith(1);
            const fatal = recordedLogs().filter((l) => l.level === 'fatal' && l.msg === FATAL_MSG);
            expect(fatal).toHaveLength(1);
            const fields = must(must(fatal[0], 'the fatal log').obj, 'the fatal log fields');
            expect(fields.chain).toBe('eth');
            expect(fields.address).toBe(LOCKER_A_ADDR);
            expect(fields.lockerName).toBe('Test Locker A');
            expect(fields.provenance).toBe('hardcoded');
        } finally {
            exitSpy.mockRestore();
        }
    });

    it('Test 3: the dead address in the V2 list is skipped (no eth_getCode for it)', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const from = sc.node.callLog.length;

        await verify(sc, [ENTRY_DEAD], []);

        expect(codeReads(sc, from)).toEqual([]);
        expect(recordedLogs().filter((l) => l.level === 'fatal')).toEqual([]);
    });

    it('Test 4: all clean: exactly one info line, the merged V2 and V3 dump with provenance and pool type', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setCode(LOCKER_A_ADDR, '0xabcd');
        sc.node.setCode(LOCKER_B_ADDR, '0xabcd');
        const before = recordedLogs().length;

        await verify(sc, [ENTRY_A, ENTRY_DEAD], [ENTRY_B]);

        const info = recordedLogs()
            .slice(before)
            .filter((l) => l.level === 'info');
        expect(info).toHaveLength(1);
        const dump = must(info[0], 'the dump line');
        expect(dump.msg).toBe(DUMP_MSG);
        const fields = must(dump.obj, 'the dump fields');
        expect(fields.chain).toBe('eth');
        const allowlist = fields.allowlist as Array<{ address: string; lockerName: string; provenance: string; poolType: string }>;
        expect(Array.isArray(allowlist)).toBe(true);
        expect(allowlist).toHaveLength(3);
        expect(allowlist.filter((e) => e.poolType === 'v2')).toHaveLength(2);
        expect(allowlist.filter((e) => e.poolType === 'v3')).toHaveLength(1);
        expect(allowlist.map((e) => e.provenance)).toContain('hardcoded');
    });

    it('Test 9: a dead address from the env overlay is skipped too (no eth_getCode, so no fatal on its empty code)', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const DEAD_OVERLAY_ENTRY: AllowlistEntry = { address: DEAD_ADDRESS, lockerName: 'Operator overlay (DEAD)', provenance: 'env-overlay' };
        const from = sc.node.callLog.length;

        await verify(sc, [DEAD_OVERLAY_ENTRY], []);

        expect(codeReads(sc, from)).toEqual([]);
        expect(recordedLogs().filter((l) => l.level === 'fatal')).toEqual([]);
    });
});
