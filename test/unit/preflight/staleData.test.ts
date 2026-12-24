// test/unit/preflight/staleData.test.ts
// The preflight stale-position scan (src/ops/preflight/checks/staleData.ts checkStaleData, OPS-LIVE-06,
// D-STALE-THRESHOLDS): pending buys older than STALE_WARN_SEC are logged warn, older than STALE_ERROR_SEC
// error; the scan never blocks startup.
//
// Phase 28 plan 28-28 Task 1 (TEST-07, D-07): rewritten in place. It stays a unit test: the check reads
// only the database. The old file faked the database module (its statement answered scripted rows) and
// the transaction manager, and wrote process.env directly. Now each case writes trades rows with the bot's
// own insertTrade into this file's temporary database, the real getStaleTradesQuery filters them, and the
// thresholds come through vi.stubEnv. Only the logger (recorded) and the clock are faked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface LogEntry {
    level: string;
    obj: Record<string, unknown> | undefined;
}

const rec = vi.hoisted(() => ({ logs: [] as LogEntry[] }));

// The logger, recorded: every level of the root logger and of every child.
vi.mock('../../../src/infra/logger.ts', () => {
    const recorder = (level: string) => (a?: unknown) => {
        rec.logs.push({ level, obj: typeof a === 'object' && a !== null ? (a as Record<string, unknown>) : undefined });
    };
    const make = (): Record<string, unknown> => ({
        trace: recorder('trace'),
        debug: recorder('debug'),
        info: recorder('info'),
        warn: recorder('warn'),
        error: recorder('error'),
        fatal: recorder('fatal'),
        child: () => make(),
    });
    return { logger: make() };
});

import { insertTrade, requireDb } from '../../../src/infra/db/index.ts';
import { checkStaleData } from '../../../src/ops/preflight/index.ts';

const NOW_SEC = 1_700_000_000;

/** A pending buy written with the bot's own statement, `ageSec` seconds before the clock's now. */
function pendingBuy(token: string, ageSec: number): number {
    const r = insertTrade.run({
        token,
        chain: 'eth',
        action: 'buy',
        txHash: null,
        block: null,
        timestamp: NOW_SEC - ageSec,
        amountIn: '1000000000000000',
        amountOut: null,
        gasCost: null,
        priceAtAction: null,
        status: 'pending',
        poolType: 'v2',
        feeTier: null,
        dexName: 'uniswap-v2',
    });
    return Number(r.lastInsertRowid);
}

/** The stale-position lines the check logged, by level. */
function staleLines(level: 'warn' | 'error'): Array<Record<string, unknown>> {
    return rec.logs.filter((l) => l.level === level && l.obj?.op === 'stale-position').map((l) => l.obj ?? {});
}

describe('checkStaleData', () => {
    beforeEach(() => {
        rec.logs.length = 0;
        requireDb().prepare('DELETE FROM trades').run();
        vi.spyOn(Date, 'now').mockReturnValue(NOW_SEC * 1000);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('a pending buy 60 s old (under the 120 s default warn threshold) is not returned by the query: no line, no result', async () => {
        pendingBuy('0x' + 'a'.repeat(40), 60);
        const results = await checkStaleData();
        expect(results).toEqual([]);
        expect(staleLines('warn')).toEqual([]);
        expect(staleLines('error')).toEqual([]);
    });

    it('a pending buy 180 s old (over 120 s warn, under 600 s error) logs one warn stale-position line and passes', async () => {
        const token = '0x' + 'b'.repeat(40);
        const id = pendingBuy(token, 180);
        const results = await checkStaleData();
        expect(staleLines('warn')).toEqual([{ op: 'stale-position', tradeId: id, ageSec: 180, token, chain: 'eth' }]);
        expect(staleLines('error')).toEqual([]);
        expect(results).toEqual([{ chain: 'eth', check: 'stale-data', passed: true, details: { tradeId: id, ageSec: 180, token } }]);
    });

    it('a pending buy 700 s old (over the 600 s error threshold) logs one error stale-position line', async () => {
        const token = '0x' + 'c'.repeat(40);
        const id = pendingBuy(token, 700);
        const results = await checkStaleData();
        expect(staleLines('error')).toEqual([{ op: 'stale-position', tradeId: id, ageSec: 700, token, chain: 'eth' }]);
        expect(staleLines('warn')).toEqual([]);
        expect(results.map((r) => r.passed)).toEqual([true]);
    });

    it('STALE_WARN_SEC=60 and STALE_ERROR_SEC=120 are honored: a 90 s old pending buy logs warn, not error', async () => {
        vi.stubEnv('STALE_WARN_SEC', '60');
        vi.stubEnv('STALE_ERROR_SEC', '120');
        const token = '0x' + 'd'.repeat(40);
        const id = pendingBuy(token, 90);
        await checkStaleData();
        expect(staleLines('warn')).toEqual([{ op: 'stale-position', tradeId: id, ageSec: 90, token, chain: 'eth' }]);
        expect(staleLines('error')).toEqual([]);
    });
});
