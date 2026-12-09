// test/fork/honeypotDeploy.eth.fork.test.ts
// Plan 18-07 (HONEY-03): asserts that the ETH HoneypotChecker contract is deployed at the canonical
// address committed in `src/chainRegistry.ts CHAIN_TEMPLATES.eth.defaultHoneypotCheckerAddress`
// (iter-2 Blocker #3).
//
// Moved here from test/integration/honeypotDeploy.eth.test.ts in plan 22-15 by operator ruling
// (.planning/audit/escalations/ESC-RAILS-01.json, option b: "keeping the real bytecode check against
// forked mainnet"). The first real fork run (plan 24-04, the operator's run) checks it by name
// (UFV-05, owner Phase 24).
//
// How it reads (plan 24-04 Task 9, AC-73): through the LOCAL Hardhat fork that test/fork/setup.ts
// starts on 127.0.0.1:8545, never straight from this worker to the archive host. The fork serves the
// same mainnet state; the test reads hardhat_metadata, requires a forked network with chain id 1, and
// reads the code at forkedNetwork.forkBlockNumber, so the bytes are mainnet state at the fork's own
// block, never anything deployed on the local fork. Why: in fork mode the rails record every
// non-loopback connection a test worker opens as net-allow (test/rails/core.cjs), the run summary
// counts it into nonLoopbackAllowed (test/rails/ledgerRun.ts), and verify-prod-untouched fails any
// run where that count is not 0. The old route (a JsonRpcProvider on the shell-only fork URL
// resolver's value, in this worker) would have failed the operator's rails run for that reason; Phase 22 rehearsed this file
// only against a loopback fake, so nothing caught it. The Hardhat child's own archive fetches belong
// to its no-run ledger (UFV-04), not to the run's.
//
// The address comes from buildChainRegistry(), which applies the same precedence the old file wrote
// out by hand: ETH_HONEYPOT_CHECKER_ADDRESS, then the template default. A fork test may not read
// that key itself (test/unit/rails/forkShellOnly.test.ts): the fork rails replace it, with an empty
// sentinel, so in a fork worker the template default is what resolves.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { JsonRpcProvider } from 'ethers';
import { requireRealMainnetGate } from './helpers/realMainnetGate';

/** The local Hardhat fork node test/fork/setup.ts starts (loopback; the only node this file talks to). */
const LOCAL_FORK_URL = 'http://127.0.0.1:8545';

interface HardhatMetadata {
    chainId: number;
    forkedNetwork?: { chainId: number; forkBlockNumber: number; forkBlockHash: string };
}

describe('HONEY-03: HoneypotChecker deployed on ETH', () => {
    let provider: JsonRpcProvider | null = null;
    let resolvedAddress: string | null = null;

    beforeAll(async () => {
        provider = new JsonRpcProvider(LOCAL_FORK_URL);
        // Shared chainId tripwire (plan 25-06, AC-29; AUD-TESTI-024): the local fork reports 31337;
        // a node answering chainId 1 throws here, so this file fails. (The forkedNetwork chain id 1
        // asserted below is the network the fork copies, read through hardhat_metadata.)
        await requireRealMainnetGate(provider);
        const { buildChainRegistry } = await import('../../src/chainRegistry');
        resolvedAddress = buildChainRegistry().get('eth')?.honeypotChecker.deployedAddress ?? null;
    });

    afterAll(() => {
        provider?.destroy();
    });

    it('has bytecode at deployedAddress (not 0x)', async () => {
        expect(provider).not.toBeNull();
        expect(resolvedAddress).not.toBeNull();
        // The local node is a fork of Ethereum mainnet: the code below is mainnet state at the fork block.
        const meta = (await provider!.send('hardhat_metadata', [])) as HardhatMetadata;
        expect(meta.forkedNetwork).toBeDefined();
        expect(meta.forkedNetwork!.chainId).toBe(1);
        const code = await provider!.getCode(resolvedAddress!, meta.forkedNetwork!.forkBlockNumber);
        expect(code).not.toBe('0x');
        expect(code.length).toBeGreaterThan(100);
    });
});
