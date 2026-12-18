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
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use (harness/setup.ts); nothing
// here mocks anything.

import { describe, expect, it } from 'vitest';
import { enabledChainNames } from '../../../src/config/envNumber.ts';
import { settingField } from '../../../src/config/schema.ts';
import { knownBug } from '../harness/knownBug.ts';

describe('AUD-DB-048: a whitespace-only ENABLED_CHAINS', () => {
    it('enables no chain, while the schema reads it as the default eth (alias F-27-17-01)', (ctx) => {
        // The schema field and the empty value already follow D-19 / AC-29: blank means the default.
        expect(settingField('ENABLED_CHAINS')!.safeParse('   ')).toEqual({ success: true, data: undefined });
        expect(enabledChainNames({ ENABLED_CHAINS: '' })).toEqual(['eth']);

        knownBug(ctx, 'AUD-DB-048', {
            claim: 'whitespace-only-enabled-chains-is-no-chain',
            correct: { enabled: ['eth'] },
            observed: { enabled: [] },
            actual: { enabled: enabledChainNames({ ENABLED_CHAINS: '   ' }) },
            expectedPlain: 'A whitespace-only ENABLED_CHAINS means the default (eth), as an unset or empty value does (D-19 / AC-29)',
            actualPlain: 'A whitespace-only ENABLED_CHAINS enables no chain: the registry builds none and the bot trades nothing',
        });
    });
});
