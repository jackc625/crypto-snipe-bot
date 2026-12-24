// test/unit/preflight/crossEnvRules.test.ts
// The preflight cross-variable settings rules (src/ops/preflight/checks/crossEnv.ts validateCrossEnvRules,
// OPS-LIVE-07): eth needs FLASHBOTS_AUTH_KEY, bsc needs BLOXROUTE_AUTH_HEADER, TELEGRAM_API_ID needs the
// whole Telegram 5-tuple, every enabled chain needs its RPC URL, and DASHBOARD_API_KEY must not be the
// shipped placeholder, empty or short.
//
// Phase 28 plan 28-28 Task 2 (TEST-07, D-07): rewritten in place. It stays a unit test: the rules read only
// settings. The old file faked the database module, the transaction manager, the notifier and the logger
// (none of which the rules reach) and wrote process.env directly; now nothing is faked and every setting
// goes through vi.stubEnv (unset with undefined), undone by vi.unstubAllEnvs after each case.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateCrossEnvRules } from '../../../src/ops/preflight/index.ts';
import type { PreflightResult } from '../../../src/ops/preflight/index.ts';
import { must } from '../../helpers/must.ts';

// Every input of the cross-variable rules, unset before each case so each case sets exactly what it needs.
const CROSS_ENV_KEYS = [
    'MEV_STRATEGY',
    'FLASHBOTS_AUTH_KEY',
    'ENABLED_CHAINS',
    'BLOXROUTE_AUTH_HEADER',
    'TELEGRAM_API_ID',
    'TELEGRAM_API_HASH',
    'TELEGRAM_SESSION',
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_CHAT_ID',
    'ETH_RPC_URL',
    // Plan 27-17 (AC-28, OD-63): ETH_RPC_URL's alias; unset too, so "ETH_RPC_URL missing" means neither is set.
    'ALCHEMY_URL',
    'BSC_RPC_URL',
    'BASE_RPC_URL',
    'ARB_RPC_URL',
    'DASHBOARD_API_KEY',
] as const;

const STRONG_KEY = 'a-strong-random-key-32-characters-long';

/** The failed results whose reason names `key`. */
function failuresNaming(results: PreflightResult[], key: string): PreflightResult[] {
    return results.filter((r) => !r.passed && (r.reason ?? '').includes(key));
}

describe('validateCrossEnvRules', () => {
    beforeEach(() => {
        for (const key of CROSS_ENV_KEYS) vi.stubEnv(key, undefined);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('fails (1 violation) when ENABLED_CHAINS includes eth and FLASHBOTS_AUTH_KEY unset', () => {
        vi.stubEnv('ENABLED_CHAINS', 'eth');
        vi.stubEnv('ETH_RPC_URL', 'https://example');
        const violations = failuresNaming(validateCrossEnvRules(), 'FLASHBOTS_AUTH_KEY');
        expect(violations).toEqual([
            {
                chain: 'global',
                check: 'cross-env-rule',
                passed: false,
                reason: 'ENABLED_CHAINS includes eth (Flashbots) but FLASHBOTS_AUTH_KEY is not set',
                details: { rule: 'eth-flashbots-auth-key' },
            },
        ]);
    });

    it('fails when ENABLED_CHAINS includes bsc but BLOXROUTE_AUTH_HEADER unset', () => {
        vi.stubEnv('ENABLED_CHAINS', 'eth,bsc');
        vi.stubEnv('ETH_RPC_URL', 'https://eth');
        vi.stubEnv('BSC_RPC_URL', 'https://bsc');
        vi.stubEnv('FLASHBOTS_AUTH_KEY', 'k');
        const violations = failuresNaming(validateCrossEnvRules(), 'BLOXROUTE_AUTH_HEADER');
        expect(violations.map((r) => r.details)).toEqual([{ rule: 'bsc-bloxroute-auth-header' }]);
    });

    it('fails when TELEGRAM_API_ID set but 5-tuple incomplete (missing BOT_TOKEN + CHAT_ID)', () => {
        vi.stubEnv('ENABLED_CHAINS', 'eth');
        vi.stubEnv('ETH_RPC_URL', 'https://eth');
        vi.stubEnv('FLASHBOTS_AUTH_KEY', 'k');
        vi.stubEnv('TELEGRAM_API_ID', 'id');
        vi.stubEnv('TELEGRAM_API_HASH', 'hash');
        vi.stubEnv('TELEGRAM_SESSION', 'session');
        const violation = must(failuresNaming(validateCrossEnvRules(), 'TELEGRAM_API_ID')[0], 'the Telegram 5-tuple violation');
        expect(violation.reason).toBe('TELEGRAM_API_ID is set but the 5-tuple is incomplete: missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID');
        expect(violation.details).toEqual({ rule: 'telegram-5-tuple', missing: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'] });
    });

    it('fails when per-chain ETH_RPC_URL missing for enabled chain', () => {
        vi.stubEnv('ENABLED_CHAINS', 'eth');
        vi.stubEnv('FLASHBOTS_AUTH_KEY', 'k');
        const violations = failuresNaming(validateCrossEnvRules(), 'ETH_RPC_URL');
        expect(violations.map((r) => r.details)).toEqual([{ rule: 'per-chain-rpc-url', chainName: 'eth', envKey: 'ETH_RPC_URL' }]);
    });

    it('returns no violations when all rules satisfied', () => {
        vi.stubEnv('ENABLED_CHAINS', 'eth');
        vi.stubEnv('ETH_RPC_URL', 'https://eth');
        vi.stubEnv('FLASHBOTS_AUTH_KEY', 'k');
        vi.stubEnv('MEV_STRATEGY', 'flashbots');
        vi.stubEnv('TELEGRAM_API_ID', 'id');
        vi.stubEnv('TELEGRAM_API_HASH', 'hash');
        vi.stubEnv('TELEGRAM_SESSION', 'session');
        vi.stubEnv('TELEGRAM_BOT_TOKEN', 'tok');
        vi.stubEnv('TELEGRAM_CHAT_ID', '123');
        // Rule 5: a strong key (not the placeholder, non-empty, >= 16 chars) for the all-pass case.
        vi.stubEnv('DASHBOARD_API_KEY', STRONG_KEY);
        expect(validateCrossEnvRules().filter((r) => !r.passed)).toEqual([]);
    });

    it('beforeEach baseline reset prevents test bleed (re-runs cross-env-rule with fresh env)', () => {
        // Only ENABLED_CHAINS: had the all-pass case's settings carried over, ETH_RPC_URL would be set here.
        vi.stubEnv('ENABLED_CHAINS', 'eth');
        expect(failuresNaming(validateCrossEnvRules(), 'ETH_RPC_URL')).toHaveLength(1);
    });

    // Rule 5 (Phase 20 live UAT gap): DASHBOARD_API_KEY must not be the shipped placeholder, empty, or weak.
    describe('Rule 5: DASHBOARD_API_KEY placeholder / weak-key guard', () => {
        const dashboardKeyFailures = (results: PreflightResult[]): PreflightResult[] =>
            results.filter((r) => !r.passed && r.details?.rule === 'dashboard-api-key');

        it('(a) fails with cause "placeholder" when DASHBOARD_API_KEY is the shipped placeholder', () => {
            vi.stubEnv('DASHBOARD_API_KEY', 'your-secret-dashboard-api-key-here');
            const failures = dashboardKeyFailures(validateCrossEnvRules());
            expect(failures.map((r) => r.details)).toEqual([{ rule: 'dashboard-api-key', cause: 'placeholder' }]);
        });

        it('(b) fails with cause "empty" when DASHBOARD_API_KEY is empty', () => {
            vi.stubEnv('DASHBOARD_API_KEY', '');
            const failures = dashboardKeyFailures(validateCrossEnvRules());
            expect(failures.map((r) => r.details)).toEqual([{ rule: 'dashboard-api-key', cause: 'empty' }]);
        });

        it('(c) fails with cause "too-short" when DASHBOARD_API_KEY is shorter than 16 chars', () => {
            vi.stubEnv('DASHBOARD_API_KEY', 'short');
            const failures = dashboardKeyFailures(validateCrossEnvRules());
            expect(failures.map((r) => r.details)).toEqual([{ rule: 'dashboard-api-key', cause: 'too-short' }]);
        });

        it('(d) passes (no dashboard-api-key failure) for a strong 32+ char key', () => {
            vi.stubEnv('DASHBOARD_API_KEY', STRONG_KEY);
            expect(dashboardKeyFailures(validateCrossEnvRules())).toEqual([]);
        });
    });
});
