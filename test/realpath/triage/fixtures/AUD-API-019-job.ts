// test/realpath/triage/fixtures/AUD-API-019-job.ts
// Phase 24 plan 24-28 Task 1 (AUD-API-019, AUD-API-020, AUD-API-021, AUD-API-030; OD-65, D-48): helpers for the
// Emergency Sell All job cases of 24-REVIEW.md WR-36, WR-37, WR-38 and IN-41. Lives beside its tests (the harness is
// read-only for triage plans). Everything goes through the public harness API and the graph's own modules: the real
// dashboard server and login (fixtures/AUD-API-004-emergency.ts openEmergencyDash), the graph's own nonce authority
// for a wallet's stuck mark (the state 24-12's settle leaves when no valid replacement fits the anti-rug ceiling),
// and the graph's own database for a second open position.

import { expect } from 'vitest';
import type { Scenario } from '../../harness/world.ts';
import { driveChain } from './AUD-API-001-dashboard-sell.ts';
import { jobIdOf, readJob, type Dash, type JobRecord, type Reply } from './AUD-API-004-emergency.ts';
import { must } from '../../../helpers/must.ts';

/** The graph's own nonce authority (the graph loaded its own module instances). */
async function nonceAuthority() {
    return import('../../../../src/infra/concurrency/nonceAuthority.ts');
}

/** The stuck nonce the marks below name (any nonce: nothing settles it, the mark is the whole state). */
export const STUCK_NONCE = 7;

/**
 * Mark the scenario wallet stuck on `chain` with no takeover possible (takeoverBlocked), owned by antirug.sell: what
 * the real settle records when a transaction stuck at the anti-rug ceiling has no valid replacement (AUD-API-004
 * plain case (a) reaches it by driving the settle; here only the mark matters).
 */
export async function markBlocked(sc: Scenario, chain: string = sc.ctx.chain.name): Promise<void> {
    const na = await nonceAuthority();
    na.markWalletStuck(chain, sc.wallet.address, {
        nonce: STUCK_NONCE,
        hash: '0x' + '11'.repeat(32),
        since: Date.now(),
        reason: 'test: no valid replacement under the anti-rug ceiling',
        ownerOp: 'antirug.sell',
        takeoverBlocked: true,
    });
}

/** Clear the scenario wallet's stuck mark on `chain` (its nonce settled). */
export async function clearBlocked(sc: Scenario, chain: string = sc.ctx.chain.name): Promise<void> {
    const na = await nonceAuthority();
    na.clearWalletStuck(chain, sc.wallet.address);
}

/** The scenario wallet's stuck marks now, as the graph's nonce authority answers them. */
export async function stuckMarks(): Promise<Array<{ chain: string; wallet: string; nonce: number; takeoverBlocked: boolean }>> {
    const na = await nonceAuthority();
    return na.getStuckWallets();
}

/**
 * A second open position: a copy of trade `tradeId`'s buy row (same token, chain and DEX) inserted as a new pending
 * buy, so Emergency Sell All's selection (every pending buy) holds one more row. Returns its trade id.
 */
export function secondPendingRow(sc: Scenario, tradeId: number): number {
    const cols = (sc.graph.db.prepare('PRAGMA table_info(trades)').all() as Array<{ name: string }>).map((c) => c.name).filter((n) => n !== 'id');
    const list = cols.join(', ');
    const info = sc.graph.db.prepare(`INSERT INTO trades (${list}) SELECT ${list} FROM trades WHERE id = ?`).run(tradeId);
    const id = Number(info.lastInsertRowid);
    expect(sc.graph.db.prepare('SELECT status, action FROM trades WHERE id = ?').get(id) as { status: string; action: string }).toEqual({
        status: 'pending',
        action: 'buy',
    });
    return id;
}

/** Press Emergency Sell All and drive the chain until the answer arrives; returns the answer. */
export async function pressed(sc: Scenario, d: Dash): Promise<Reply> {
    const p = d.press();
    await driveChain(sc, { mode: 'land', until: () => p.done(), what: 'the Emergency Sell All answer' });
    return must(p.reply(), 'p.reply()');
}

/** Drive the chain (public and bundles land) for `ms` virtual ms. */
export async function driveFor(sc: Scenario, ms: number, what: string): Promise<void> {
    const at = Date.now();
    await driveChain(sc, { mode: 'land', until: () => Date.now() - at >= ms, what, maxVirtualMs: ms + 5_000 });
}

/** The job named in `reply`, read through GET /api/controls/jobs/:jobId (it must be a job record). */
export async function jobOf(d: Dash, reply: Reply): Promise<JobRecord> {
    const r = await readJob(d, jobIdOf(reply));
    expect(r.status).toBe(200);
    return must(r.job, 'r.job');
}
