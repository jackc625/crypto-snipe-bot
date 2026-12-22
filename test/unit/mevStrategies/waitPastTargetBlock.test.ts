// test/unit/mevStrategies/waitPastTargetBlock.test.ts
// Phase 24 plan 24-05 Task 5 (AUD-TX-009, OD-6, D-01, D-04; operator ruling BUNDLE-WAIT-REVIEW-01):
// the Flashbots strategy's own bounded waits (src/utils/mevStrategies/flashbots.ts), which replace
// the library's listener-based bundle wait. waitForHead is the strategy's attempt wait (until the
// FIRST target block exists); waitPastTargetBlock (head past the LAST target block, after which a
// bundle can no longer land) is built for the AUD-TX-003 priority lane. A plain stub provider answers
// the reads (no module mock): each wait polls the head, retries a failed read within its bound,
// never throws, and registers no listener.

import { describe, expect, it } from 'vitest';
import { waitForHead, waitPastTargetBlock } from '../../../src/submission/mev/flashbots.ts';
import { must } from '../../helpers/must.ts';

/** A provider stub whose getBlockNumber answers `heads` in turn (an Error entry rejects; the last entry repeats). */
function stubProvider(heads: Array<number | Error>): {
    provider: { getBlockNumber(): Promise<number>; on(): unknown; once(): unknown };
    reads: () => number;
    listeners: () => number;
} {
    let i = 0;
    let listeners = 0;
    const p = {
        getBlockNumber: async (): Promise<number> => {
            const h = must(heads[Math.min(i, heads.length - 1)], 'the scripted head');
            i += 1;
            if (h instanceof Error) throw h;
            return h;
        },
        on: () => {
            listeners += 1;
            return p;
        },
        once: () => {
            listeners += 1;
            return p;
        },
    };
    return { provider: p, reads: () => i, listeners: () => listeners };
}

describe('waitForHead (AUD-TX-009): the attempt wait owns its failures', () => {
    it('returns reached as soon as the head is at the block, not one block later', async () => {
        const s = stubProvider([99, 100, 101, 102]);
        await expect(waitForHead(s.provider, 101, 10_000, 1)).resolves.toBe('reached');
        expect(s.reads()).toBe(3);
        expect(s.listeners()).toBe(0);
    });

    it('a failed head read is retried within the bound and never thrown', async () => {
        const s = stubProvider([new Error('Unable to get block: 101'), new Error('socket hang up'), 101]);
        await expect(waitForHead(s.provider, 101, 10_000, 1)).resolves.toBe('reached');
        expect(s.reads()).toBe(3);
        expect(s.listeners()).toBe(0);
    });

    it('returns bound when the head never reaches the block within the bound', async () => {
        const s = stubProvider([100]);
        await expect(waitForHead(s.provider, 101, 30, 5)).resolves.toBe('bound');
        expect(s.reads()).toBeGreaterThan(1);
        expect(s.listeners()).toBe(0);
    });

    it('returns bound when every read fails within the bound', async () => {
        const s = stubProvider([new Error('down')]);
        await expect(waitForHead(s.provider, 101, 30, 5)).resolves.toBe('bound');
        expect(s.reads()).toBeGreaterThan(1);
        expect(s.listeners()).toBe(0);
    });
});

describe('waitPastTargetBlock (AUD-TX-009, for the AUD-TX-003 priority lane): head past the last target block', () => {
    it('returns passed only once the head is past the last target block', async () => {
        const s = stubProvider([100, 101, 102, 103, 104]);
        await expect(waitPastTargetBlock(s.provider, 103, 10_000, 1)).resolves.toBe('passed');
        expect(s.reads()).toBe(5);
        expect(s.listeners()).toBe(0);
    });

    it('a failed head read is retried within the bound and never thrown', async () => {
        const s = stubProvider([new Error('Unable to get block: 101'), new Error('socket hang up'), 104]);
        await expect(waitPastTargetBlock(s.provider, 103, 10_000, 1)).resolves.toBe('passed');
        expect(s.reads()).toBe(3);
        expect(s.listeners()).toBe(0);
    });

    it('returns bound when the head stays at the last target block', async () => {
        const s = stubProvider([103]);
        await expect(waitPastTargetBlock(s.provider, 103, 30, 5)).resolves.toBe('bound');
        expect(s.listeners()).toBe(0);
    });
});
