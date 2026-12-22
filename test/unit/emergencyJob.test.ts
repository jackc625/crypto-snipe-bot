// test/unit/emergencyJob.test.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, D-48; review L472@0b6e6a0): the Emergency Sell All dialog's job
// handling (dashboard/src/lib/emergencyJob.ts), driven with recorded job payloads: a second press during a
// running job reuses its id and starts no second poll loop; polling continues while the job runs and stops at
// finished; a position settling at its budget expiry and sold late on the next poll reads "settling" then
// "sold (late)" and the summary waits for it; blocked and waiting-for-wallet rows carry their reasons; a 404 or
// a network error keeps the last rows and retries.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import { nextPoll, rowLabel, startOrReuse, type EmergencyJob, type JobPosition, type JobView } from '../../dashboard/src/lib/emergencyJob.ts';

function pos(over: Partial<JobPosition>): JobPosition {
    return { tradeId: 1, chain: 'eth', token: '0xaaa', state: 'queued', reason: null, late: false, txHash: null, ...over };
}

function job(status: EmergencyJob['status'], positions: JobPosition[]): EmergencyJob {
    return { jobId: 'job-1', startedAt: 1_700_000_000_000, status, positions };
}

describe('emergencyJob (dialog job handling)', () => {
    it('a first press starts polling the new job', () => {
        expect(startOrReuse(null, { status: 200, body: { jobId: 'job-1' } })).toEqual({ jobId: 'job-1', startPolling: true, error: null, pauseFailed: null });
    });

    it('a second press during a running job reuses the same job id and starts no second poll loop', () => {
        expect(startOrReuse('job-1', { status: 200, body: { jobId: 'job-1' } })).toEqual({
            jobId: 'job-1',
            startPolling: false,
            error: null,
            pauseFailed: null,
        });
    });

    it('a press answered with a new job id after a finished one starts polling it', () => {
        expect(startOrReuse('job-1', { status: 200, body: { jobId: 'job-2' } })).toEqual({
            jobId: 'job-2',
            startPolling: true,
            error: null,
            pauseFailed: null,
        });
    });

    it('a failed press keeps the shown job and names the error', () => {
        expect(startOrReuse('job-1', { status: 500, body: { error: 'boom' } })).toEqual({
            jobId: 'job-1',
            startPolling: false,
            error: 'boom',
            pauseFailed: null,
        });
        expect(startOrReuse(null, { status: 0, body: null }).error).toMatch(/failed to start/);
    });

    it('keeps polling while the job runs and stops at finished, when the summary appears', () => {
        const running = nextPoll(null, { status: 200, body: job('running', [pos({ state: 'selling' })]) });
        expect(running.keepPolling).toBe(true);
        expect(running.summary).toBeNull();
        const done = nextPoll(running, { status: 200, body: job('finished', [pos({ state: 'sold', txHash: '0x1' })]) });
        expect(done.keepPolling).toBe(false);
        expect(done.summary).toEqual({ sold: 1, soldLate: 0, failed: 0, skipped: 0, total: 1 });
    });

    it('a position settling at its budget expiry and sold late on the next poll reads "settling" then "sold (late)", and the summary waits for it', () => {
        const atExpiry = nextPoll(null, {
            status: 200,
            body: job('running', [pos({ tradeId: 1, state: 'failed-held', reason: 'budget-expired' }), pos({ tradeId: 2, state: 'settling', txHash: '0x2' })]),
        });
        expect(atExpiry.rows.map((r) => r.label)).toEqual(['failed (still held)', 'settling']);
        expect(must(atExpiry.rows[0], 'the first row').reason).toBe('budget-expired');
        expect(atExpiry.keepPolling).toBe(true);
        expect(atExpiry.summary).toBeNull();
        const late = nextPoll(atExpiry, {
            status: 200,
            body: job('finished', [
                pos({ tradeId: 1, state: 'failed-held', reason: 'budget-expired' }),
                pos({ tradeId: 2, state: 'sold', late: true, txHash: '0x2' }),
            ]),
        });
        expect(late.rows.map((r) => r.label)).toEqual(['failed (still held)', 'sold (late)']);
        expect(late.summary).toEqual({ sold: 1, soldLate: 1, failed: 1, skipped: 0, total: 2 });
        expect(late.keepPolling).toBe(false);
    });

    it('blocked and waiting-for-wallet rows carry their reasons', () => {
        const v = nextPoll(null, {
            status: 200,
            body: job('running', [
                pos({ tradeId: 1, state: 'blocked', reason: 'wallet-stuck on nonce 7 (held by antirug.sell)' }),
                pos({ tradeId: 2, state: 'waiting-for-wallet', reason: 'antirug.sell' }),
            ]),
        });
        expect(v.rows.map((r) => [r.label, r.reason])).toEqual([
            ['blocked (wallet stuck)', 'wallet-stuck on nonce 7 (held by antirug.sell)'],
            ['waiting for wallet', 'antirug.sell'],
        ]);
    });

    it('a 404 or a network error keeps the last rows and retries', () => {
        const first = nextPoll(null, { status: 200, body: job('running', [pos({ state: 'selling' })]) });
        const after404: JobView = nextPoll(first, { status: 404, body: { error: 'not found' } });
        expect(after404.rows).toEqual(first.rows);
        expect(after404.keepPolling).toBe(true);
        expect(after404.summary).toBeNull();
        expect(after404.error).toMatch(/HTTP 404/);
        const afterNet = nextPoll(after404, { status: 0, body: null });
        expect(afterNet.rows).toEqual(first.rows);
        expect(afterNet.keepPolling).toBe(true);
        expect(afterNet.error).toMatch(/Network error/);
        expect(afterNet.jobId).toBe('job-1');
    });

    it('rowLabel: a sold position is "sold (late)" only when late', () => {
        expect(rowLabel({ state: 'sold', late: false })).toBe('sold');
        expect(rowLabel({ state: 'sold', late: true })).toBe('sold (late)');
        expect(rowLabel({ state: 'settling', late: false })).toBe('settling');
    });
});
