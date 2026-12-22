// test/unit/anti-rug/dryRunTimestamp.test.ts
// The anti-rug dry-run start stamp (Phase 20, D-ANTIRUG-LIVE-GATE-CODE): src/infra/db/antiRug.ts
// setAntirugDryRunStarted, the statement src/anti-rug/detector.ts startChainAntiRugListener runs on every start,
// with getAntirugDryRunStarted, the read the preflight live gate makes. The statement keeps the first stamp per
// chain (COALESCE on conflict), so a restart does not reset the 7-day dry-run floor.
//
// Phase 28 plan 28-21 (AUD-TESTU-010, D-07): the real statements on this file's temporary database (the rails
// open and migrate it, test/rails/initSetup.ts); no copy of the SQL. The listener's own stamp on a fresh chain is
// test/realpath/triage/AUD-ANTIRUG-024.test.ts.

import { beforeEach, describe, expect, it } from 'vitest';
import { getAntirugDryRunStarted, requireDb, setAntirugDryRunStarted } from '../../../src/infra/db/index.ts';

const T0 = 1_700_000_000;
const DAY = 86_400;

function chainRow(chain: string): unknown {
    return requireDb().prepare('SELECT chain, last_seen_block, last_updated_ts, antirug_dry_run_started FROM chain_state WHERE chain = ?').get(chain);
}

beforeEach(() => {
    requireDb().prepare('DELETE FROM chain_state').run();
});

describe('anti-rug dry-run start stamp (setAntirugDryRunStarted on the real database)', () => {
    it('the first stamp for a chain writes its row: block 0, the stamp as last update and dry-run start', () => {
        setAntirugDryRunStarted.run('eth', T0, T0);

        expect(chainRow('eth')).toEqual({ chain: 'eth', last_seen_block: 0, last_updated_ts: T0, antirug_dry_run_started: T0 });
        expect(getAntirugDryRunStarted.get('eth')).toEqual({ antirug_dry_run_started: T0 });
    });

    it('a later stamp for the same chain (a restart a second and a day later) keeps the first one', () => {
        setAntirugDryRunStarted.run('eth', T0, T0);
        setAntirugDryRunStarted.run('eth', T0 + 1, T0 + 1);
        expect(getAntirugDryRunStarted.get('eth')).toEqual({ antirug_dry_run_started: T0 });

        setAntirugDryRunStarted.run('eth', T0 + DAY, T0 + DAY);
        expect(getAntirugDryRunStarted.get('eth')).toEqual({ antirug_dry_run_started: T0 });
        expect(chainRow('eth')).toEqual({ chain: 'eth', last_seen_block: 0, last_updated_ts: T0, antirug_dry_run_started: T0 });
    });

    it('each chain keeps its own stamp: a bsc stamp after eth leaves the eth stamp as it was', () => {
        setAntirugDryRunStarted.run('eth', T0, T0);
        setAntirugDryRunStarted.run('bsc', T0 + 1, T0 + 1);

        expect(getAntirugDryRunStarted.get('eth')).toEqual({ antirug_dry_run_started: T0 });
        expect(getAntirugDryRunStarted.get('bsc')).toEqual({ antirug_dry_run_started: T0 + 1 });
        expect(getAntirugDryRunStarted.get('arb')).toBeUndefined();
    });
});
