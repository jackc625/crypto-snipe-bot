// test/realpath/triage/AUD-DB-050.test.ts
// Phase 27 (operator ruling D-57, card OD-92): AUD-DB-050, siblings of AUD-DB-049. A whitespace-only FLASHBOTS_AUTH_KEY,
// BLOXROUTE_AUTH_HEADER or <PREFIX>_RPC_URL passes the "is it set" checks, so the refusal that names the key is missing.
//
// The sites: src/chain/registry.ts (refuseIncompleteEnabledChain, the HTTP RPC URL read and the mevConfig keys) and
// src/ops/preflight/checks/crossEnv.ts (rules 1, 2 and 4) test `!readEnvText(key)`, and '   ' is truthy. D-19: blank
// means unset.
//
// Proof on the real functions, no scenario, as AUD-DB-049 does: with each key set to spaces, the preflight rules and the
// registry refuse exactly as with the key unset. The registry refuses with process.exit(1), which the test turns into a
// throw. Every refusal case fails before the behavior(27-findings) fix. Settings are restored after each case.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use (harness/setup.ts); the one spy
// is on process.exit.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { buildChainRegistry } from '../../../src/chain/registry.ts';
import { validateCrossEnvRules } from '../../../src/ops/preflight/index.ts';
import { must } from '../../helpers/must.ts';

const FLASHBOTS_KEY = `0x${'11'.repeat(32)}`;
/** Every setting the enabled chains need, all set. */
const BASE: Record<string, string> = {
    ENABLED_CHAINS: 'eth,bsc',
    ETH_RPC_URL: 'https://eth.example.invalid',
    FLASHBOTS_AUTH_KEY: FLASHBOTS_KEY,
    BSC_RPC_URL: 'https://bsc.example.invalid',
    BLOXROUTE_AUTH_HEADER: 'header-text',
    BSC_HONEYPOT_CHECKER_ADDRESS: `0x${'ab'.repeat(20)}`,
};
const KEYS = [...Object.keys(BASE), 'ALCHEMY_URL', 'BASE_RPC_URL', 'ARB_RPC_URL', 'BASE_HONEYPOT_CHECKER_ADDRESS', 'ARB_HONEYPOT_CHECKER_ADDRESS'];

/** The rules the preflight reports about the chains' keys. */
function preflightRefusals(): string[] {
    return validateCrossEnvRules()
        .filter((r) => /auth-key|auth-header|rpc-url/.test(String((r.details as { rule?: string } | undefined)?.rule)))
        .map((r) => String(r.reason));
}

/** The registry's fatal line when it refuses (process.exit), or null when it builds. */
function registryRefusal(): string | null {
    const from = recordedLogs().length;
    try {
        buildChainRegistry();
        return null;
    } catch (e) {
        if (!String(e).includes('exit 1')) throw e;
        const fatal = recordedLogs()
            .slice(from)
            .filter((l) => l.level === 'fatal');
        expect(fatal).toHaveLength(1);
        return `${String(must(fatal[0], 'fatal[0]').msg)} ${JSON.stringify(must(fatal[0], 'fatal[0]').obj)}`;
    }
}

describe('AUD-DB-050: a whitespace-only auth key or RPC URL is refused as missing (OD-92)', () => {
    const saved = new Map<string, string | undefined>();
    beforeEach(() => {
        for (const k of KEYS) {
            saved.set(k, process.env[k]);
            Reflect.deleteProperty(process.env, k);
        }
        Object.assign(process.env, BASE);
        vi.spyOn(process, 'exit').mockImplementation((code) => {
            throw new Error(`exit ${String(code)}`);
        });
    });
    afterEach(() => {
        vi.restoreAllMocks();
        for (const [k, v] of saved) {
            if (v === undefined) Reflect.deleteProperty(process.env, k);
            else process.env[k] = v;
        }
    });

    it.each([
        ['FLASHBOTS_AUTH_KEY', 'eth', 'Missing FLASHBOTS_AUTH_KEY for Flashbots-enabled chain'],
        ['BLOXROUTE_AUTH_HEADER', 'bsc', 'Missing BLOXROUTE_AUTH_HEADER'],
        ['BSC_RPC_URL', 'bsc', 'Missing HTTP RPC URL for enabled chain'],
        ['BASE_RPC_URL', 'base', 'Missing HTTP RPC URL for enabled chain'],
        ['ARB_RPC_URL', 'arb', 'Missing HTTP RPC URL for enabled chain'],
    ])('%s set to spaces refuses as unset does, at the preflight and at the registry', (key, chain, message) => {
        process.env.ENABLED_CHAINS = chain;
        Reflect.deleteProperty(process.env, key);
        const unset = { preflight: preflightRefusals(), registry: registryRefusal() };
        expect(unset.preflight).toEqual([expect.stringContaining(key)]);
        expect(unset.registry).toContain(message);

        process.env[key] = '   ';
        expect({ preflight: preflightRefusals(), registry: registryRefusal() }).toEqual(unset);
    });

    it('all set: nothing is refused, and the keys reach the strategies without the spaces around them', () => {
        process.env.FLASHBOTS_AUTH_KEY = ` ${FLASHBOTS_KEY} `;
        process.env.BLOXROUTE_AUTH_HEADER = ' header-text ';
        process.env.BSC_RPC_URL = ' https://bsc.example.invalid ';
        expect(preflightRefusals()).toEqual([]);
        const registry = buildChainRegistry();
        expect(must(registry.get('eth'), "registry.get('eth')").mevConfig.authKey).toBe(FLASHBOTS_KEY);
        expect(must(registry.get('bsc'), "registry.get('bsc')").mevConfig.authHeader).toBe('header-text');
        expect(must(registry.get('bsc'), "registry.get('bsc')").httpRpcUrl).toBe('https://bsc.example.invalid');
    });
});
