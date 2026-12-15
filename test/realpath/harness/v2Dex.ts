// test/realpath/harness/v2Dex.ts
// Phase 26 plan 26-06 (TOOL-04): a scenario's DEX as a V2 one, for tests that read its router address.
//
// A plain Scenario may hold a V2 or a V3 DEX, and only a V2 one has `routerAddress`. A V2-only helper
// given a V3 scenario fails here with the DEX's name, instead of reading an undefined address.

import type { DexConfig, DexConfigV2 } from '../../../src/chainRegistry.ts';

export function v2Dex(dex: DexConfig): DexConfigV2 {
    if (dex.dexType !== 'v2') throw new Error(`realpath harness: ${dex.name} is a ${dex.dexType} DEX, and this test reads a V2 router address`);
    return dex;
}
