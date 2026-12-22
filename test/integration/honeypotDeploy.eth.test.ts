// test/integration/honeypotDeploy.eth.test.ts
// Plan 18-07 (HONEY-03): asserts that the ETH HoneypotChecker contract is
// deployed and Etherscan-verifiable at the canonical address committed in
// `src/chainRegistry.ts CHAIN_TEMPLATES.eth.defaultHoneypotCheckerAddress`
// (iter-2 Blocker #3). This test cross-checks the resolved address against the
// Hardhat Ignition deployment artifact (T-18-25 mitigation — detects
// env/template drift). The live bytecode check moved to
// test/fork/honeypotDeploy.eth.fork.test.ts in plan 22-15 by operator ruling
// (ESC-RAILS-01), because it needs a real mainnet RPC.

import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

describe('HONEY-03: HoneypotChecker deployed on ETH', () => {
    let resolvedAddress: string | null = null;

    beforeAll(async () => {
        if (!process.env.ETH_RPC_URL) return;

        // Resolution precedence matches buildChainRegistry(): env override → template default.
        // Reading the template directly (not the runtime registry) avoids requiring
        // the full ENABLED_CHAINS/FLASHBOTS_AUTH_KEY/etc. validation chain to fire
        // just to look up a static address.
        if (process.env.ETH_HONEYPOT_CHECKER_ADDRESS) {
            resolvedAddress = process.env.ETH_HONEYPOT_CHECKER_ADDRESS;
            return;
        }
        const { CHAIN_TEMPLATES } = await import('../../src/chain/index.ts');
        await initForTest();
        resolvedAddress = must(CHAIN_TEMPLATES.eth, 'the eth chain template').defaultHoneypotCheckerAddress;
    });

    const ignitionPath = path.resolve(import.meta.dirname, '../../contracts/ignition/deployments/chain-1/deployed_addresses.json');
    // 25-REVIEW IN-73: the committed record is required (fail closed, as 25-06 made the fork files);
    // a moved or missing record fails here instead of turning the drift check into a quiet skip.
    it('the committed Ignition deployment record exists', () => {
        if (!fs.existsSync(ignitionPath)) throw new Error(`the committed Ignition deployment record is missing: ${ignitionPath}`);
    });
    // Skipped only for the environment condition (no ETH_RPC_URL).
    it.skipIf(!process.env.ETH_RPC_URL)('resolved address matches Ignition deployment artifact (T-18-25)', () => {
        const artifact = JSON.parse(fs.readFileSync(ignitionPath, 'utf8')) as Record<string, unknown>;
        const artifactAddr = artifact['HoneypotCheckerModule#HoneypotChecker'];
        expect(artifactAddr).toBeTruthy();
        expect(must(resolvedAddress, 'the resolved checker address').toLowerCase()).toBe(String(artifactAddr).toLowerCase());
    });
});
