// test/realpath/triage/AUD-DB-049.test.ts
// Phase 27 code review IN-02 (operator ruling D-54, card OD-90): AUD-DB-049. A whitespace-only <PREFIX>_WS_URL or
// <PREFIX>_HONEYPOT_CHECKER_ADDRESS is unset to the settings schema (D-19: blank means unset) but a value to the chain
// registry.
//
// The site: src/chain/registry.ts buildChainRegistry reads both with `|| <fallback>`, and '   ' is truthy, so the chain
// gets '   ' as its WebSocket URL (instead of none, which means HTTP polling) and as its checker address (instead of the
// template's). The same fault as AUD-DB-048 (ENABLED_CHAINS) on two more keys.
//
// Proof on the real functions, no scenario, as AUD-DB-048 does: the registry built with both keys of every chain set to
// spaces equals the one built with them unset. Both cases fail before the behavior(27-findings) fix. The settings are restored
// after each case.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use (harness/setup.ts); nothing
// here mocks anything.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { settingField } from '../../../src/config/schema.ts';
import { buildChainRegistry } from '../../../src/chain/registry.ts';
import { CHAIN_TEMPLATES } from '../../../src/chain/templates.ts';
import { must } from '../../helpers/must.ts';

const PREFIXES = Object.values(CHAIN_TEMPLATES).map((t) => t.envPrefix);
const KEYS = PREFIXES.flatMap((p) => [`${p}_WS_URL`, `${p}_HONEYPOT_CHECKER_ADDRESS`]);
/** One enabled chain, with the settings the registry requires of it. */
const BASE = { ENABLED_CHAINS: 'eth', ETH_RPC_URL: 'https://node.example.invalid', FLASHBOTS_AUTH_KEY: `0x${'11'.repeat(32)}` };

/** What the registry took from the two keys, per chain. */
function taken(): Record<string, { ws: string | null; checker: unknown }> {
    return Object.fromEntries([...buildChainRegistry()].map(([name, c]) => [name, { ws: c.wsRpcUrl, checker: c.honeypotChecker.deployedAddress }]));
}

describe('AUD-DB-049: a whitespace-only WebSocket URL or checker address is unset to the chain registry (OD-90)', () => {
    const saved = new Map<string, string | undefined>();
    beforeEach(() => {
        for (const k of [...KEYS, ...Object.keys(BASE)]) saved.set(k, process.env[k]);
        for (const k of KEYS) Reflect.deleteProperty(process.env, k);
        Object.assign(process.env, BASE);
    });
    afterEach(() => {
        for (const [k, v] of saved) {
            if (v === undefined) Reflect.deleteProperty(process.env, k);
            else process.env[k] = v;
        }
    });

    it('both keys of every chain set to spaces give what unset keys give, as the schema reads them', () => {
        const unset = taken();
        expect(unset.eth).toEqual({ ws: null, checker: must(CHAIN_TEMPLATES.eth, 'CHAIN_TEMPLATES.eth').defaultHoneypotCheckerAddress });
        for (const k of KEYS) {
            expect(must(settingField(k), 'settingField(k)').safeParse('   '), k).toEqual({ success: true, data: undefined });
            process.env[k] = '   ';
        }
        expect(taken()).toEqual(unset);
    });

    it('a real value is taken without the spaces around it', () => {
        process.env.ETH_WS_URL = ' wss://node.example.invalid/ws ';
        process.env.ETH_HONEYPOT_CHECKER_ADDRESS = `0x${'ab'.repeat(20)}`;
        expect(taken().eth).toEqual({ ws: 'wss://node.example.invalid/ws', checker: `0x${'ab'.repeat(20)}` });
    });
});
