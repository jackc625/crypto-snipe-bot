// test/unit/preflight/antiRugLiveGate.test.ts
// The preflight anti-rug live gate (src/ops/preflight/checks/antiRugGate.ts checkAntiRugLiveGate,
// OPS-LIVE-07, D-ANTIRUG-LIVE-GATE-CODE): <CHAIN>_ANTIRUG_LIVE_EXECUTE=true is refused until the chain's
// anti-rug dry run has run for 7 days; unset, the gate never blocks startup.
//
// Phase 28 plan 28-28 Task 2 (TEST-07, D-07, D-10): rewritten in place. It stays a unit test: the gate reads
// one database row. The old file faked the database module (its statement answered scripted rows), the
// transaction manager, the notifier and the logger, cast a hand-built chain with `as never`, and wrote
// process.env directly (AUD-TESTU-015 names this file; that finding closes in 28-29). Now the dry-run start
// is written with the bot's own statements (setAntirugDryRunStarted, upsertChainState) into this file's
// temporary database and read back by the real getAntirugDryRunStarted; the chain is the real ETH chain
// config from the chain registry, with a provider that is never called and the wallet's address; the
// setting goes through vi.stubEnv. Only the clock is faked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonRpcProvider } from 'ethers';
import { requireDb, setAntirugDryRunStarted, upsertChainState } from '../../../src/infra/db/index.ts';
import { buildChainRegistry } from '../../../src/chain/index.ts';
import { checkAntiRugLiveGate } from '../../../src/ops/preflight/index.ts';
import type { PreflightChain } from '../../../src/ops/preflight/index.ts';
import { must } from '../../helpers/must.ts';

const NOW_SEC = 1_700_000_000;
const SEVEN_DAYS = 7 * 86400;

/** The real ETH chain config, with a provider the gate never calls and a wallet address. */
function ethChain(): PreflightChain {
    const config = must(buildChainRegistry().get('eth'), 'the eth chain config');
    return {
        ...config,
        httpProvider: new JsonRpcProvider(config.httpRpcUrl, config.chainId, { staticNetwork: true }),
        wallet: { address: '0x' + 'b'.repeat(40) },
    };
}

/** The dry run started `ageSec` seconds before the clock's now, written with the bot's own statement. */
function dryRunStartedAgo(ageSec: number): void {
    setAntirugDryRunStarted.run('eth', NOW_SEC - ageSec, NOW_SEC - ageSec);
}

beforeEach(() => {
    requireDb().prepare('DELETE FROM chain_state').run();
    vi.spyOn(Date, 'now').mockReturnValue(NOW_SEC * 1000);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('checkAntiRugLiveGate', () => {
    it('fails when ETH_ANTIRUG_LIVE_EXECUTE=true and antirug_dry_run_started is NULL', async () => {
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'true');
        // A chain_state row the anti-rug checkpoint wrote, with no dry-run start.
        upsertChainState.run('eth', 100, NOW_SEC);
        const result = await checkAntiRugLiveGate(ethChain());
        expect(result).toEqual({
            chain: 'eth',
            check: 'antirug-live-gate',
            passed: false,
            reason: 'ETH_ANTIRUG_LIVE_EXECUTE=true but no dry-run timestamp recorded for eth (dry-run never started) — see docs/operations/anti-rug-rollout.md',
            details: { liveExecute: true, antirug_dry_run_started: null, requiredDays: 7 },
        });
    });

    it('fails when ETH_ANTIRUG_LIVE_EXECUTE=true and timestamp is 3 days ago (< 7-day floor)', async () => {
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'true');
        dryRunStartedAgo(3 * 86400);
        const result = await checkAntiRugLiveGate(ethChain());
        expect(result.passed).toBe(false);
        expect(result.check).toBe('antirug-live-gate');
        expect(result.reason).toBe(
            'ETH_ANTIRUG_LIVE_EXECUTE=true but 7-day dry-run floor not met: 4 days remaining (current age 3.00 days) — see docs/operations/anti-rug-rollout.md',
        );
        expect(result.details).toMatchObject({ ageDays: 3, requiredDays: 7, daysRemaining: 4, antirug_dry_run_started: NOW_SEC - 3 * 86400 });
    });

    it('passes when ETH_ANTIRUG_LIVE_EXECUTE=true and timestamp is 8 days ago (>= 7-day floor)', async () => {
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'true');
        dryRunStartedAgo(8 * 86400);
        const result = await checkAntiRugLiveGate(ethChain());
        expect(result.passed).toBe(true);
        expect(result.check).toBe('antirug-live-gate');
        expect(result.details).toMatchObject({ liveExecute: true, antirug_dry_run_started: NOW_SEC - 8 * 86400, ageDays: 8 });
    });

    it('passes when ETH_ANTIRUG_LIVE_EXECUTE is unset (dry-run mode never blocks startup)', async () => {
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', undefined);
        // No dry-run start recorded: with live execution off the gate does not need one.
        const result = await checkAntiRugLiveGate(ethChain());
        expect(result).toEqual({ chain: 'eth', check: 'antirug-live-gate', passed: true, details: { liveExecute: false } });
    });
});

// Boundary: exactly 7 days should PASS (>= floor).
describe('checkAntiRugLiveGate boundary', () => {
    it('passes at exactly the 7-day boundary (ts is exactly now - 7*86400)', async () => {
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'true');
        dryRunStartedAgo(SEVEN_DAYS);
        const result = await checkAntiRugLiveGate(ethChain());
        expect(result.passed).toBe(true);
        expect(result.check).toBe('antirug-live-gate');
        expect(result.details).toMatchObject({ ageSec: SEVEN_DAYS, requiredDays: 7 });
    });
});
