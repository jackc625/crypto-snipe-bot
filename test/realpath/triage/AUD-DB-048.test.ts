// test/realpath/triage/AUD-DB-048.test.ts
// Phase 27 plan 27-34 (operator convention D-43): AUD-DB-048, registered from the 27-17 finding F-27-17-01 (its
// Phase 27 alias). A whitespace-only ENABLED_CHAINS enables no chain, while D-19 / AC-29 say blank means the default.
//
// The site: src/config/schema/base.ts enabledChainNames reads (env.ENABLED_CHAINS || 'eth'). '   ' is truthy, so it is
// split, trimmed and filtered to no chain; only unset or '' falls back to eth. The chain registry
// (src/chain/registry.ts buildChainRegistry) and the eth RPC required-when rule share that parse, so the bot builds no
// chain and trades nothing (fail-closed). The settings schema's own ENABLED_CHAINS field reads '   ' as unset, the
// default, as D-19 / AC-29 say.
//
// Proof on the real functions, no scenario (as AUD-DB-029 does), moved here from test/unit/config/od63Rules.test.ts
// (27-17, commit e1e8edee; D-43) with the same calls and the same recorded values. The unit case keeps its plain
// assertions of today's values, so the parse stays pinned there.
//
// Card OD-84 (operator ruling D-47, fix-now): the knownBug call (claim whitespace-only-enabled-chains-is-no-chain) is
// now a plain assertion of the correct behavior: a whitespace-only ENABLED_CHAINS means the default eth to the shared
// parse (the registry and the eth RPC required-when rule) and to the deliberate-buy --chain check in src/app/main.ts
// parseMainArgs, which repeats the parse because the boot entry may load no config module before the lock. It fails
// until the behavior(27-findings) fix lands; the unit case in od63Rules.test.ts flips with it.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use (harness/setup.ts); nothing
// here mocks anything.

import { describe, expect, it } from 'vitest';
import { enabledChainNames } from '../../../src/config/envNumber.ts';
import { settingField } from '../../../src/config/schema.ts';
import { parseMainArgs } from '../../../src/app/main.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-DB-048: a whitespace-only ENABLED_CHAINS', () => {
    it('means the default eth, as the schema reads it (alias F-27-17-01)', () => {
        // The schema field and the empty value already follow D-19 / AC-29: blank means the default.
        expect(must(settingField('ENABLED_CHAINS'), "settingField('ENABLED_CHAINS')").safeParse('   ')).toEqual({ success: true, data: undefined });
        expect(enabledChainNames({ ENABLED_CHAINS: '' })).toEqual(['eth']);

        // Correct behavior (OD-84): whitespace-only is the default, eth, for the shared parse and for main.ts's copy.
        expect({ enabled: enabledChainNames({ ENABLED_CHAINS: '   ' }) }).toEqual({ enabled: ['eth'] });
        const argv = ['--deliberate-buy', '--chain', 'eth', '--token', `0x${'11'.repeat(20)}`, '--amount', '0.01'];
        expect(parseMainArgs(argv, { ENABLED_CHAINS: '   ' }).deliberateBuy?.chain).toBe('eth');
    });
});
