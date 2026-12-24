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
//
// Which block (plan 25-26): the suite shares one Hardhat node (test/fork/setup.ts, one invocation
// since plan 25-06), and other fork files hardhat_reset it to 2023 blocks without restoring it, so
// the node's fork block depends on which file ran before. This file therefore pins the node itself,
// with pinFork (test/fork/phase24/forkResults.ts: the URL from resolveForkRpcUrl only, redacted from
// any error, the head checked after the reset), to the block the Ignition record says the contract
// was deployed in, and reads the code there.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { JsonRpcProvider } from 'ethers';
import { requireRealMainnetGate } from './helpers/realMainnetGate.ts';
import { pinFork } from './phase24/forkResults.ts';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

/** The local Hardhat fork node test/fork/setup.ts starts (loopback; the only node this file talks to). */
const LOCAL_FORK_URL = 'http://127.0.0.1:8545';

/**
 * The block of the HoneypotChecker deployment, as recorded by Hardhat Ignition in
 * contracts/ignition/deployments/chain-1/journal.jsonl (TRANSACTION_CONFIRM of deploy tx
 * 0xe7096f6f2c2510bd8d112fa80633cf907c504f2f6abec35d4438d1c0dbc1ed3e). Archive state after this block
 * holds the contract's code.
 */
const IGNITION_DEPLOY_BLOCK = 25133489;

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
        // Re-pin the shared node (see the header): never read at a block another file left behind.
        await pinFork(provider, IGNITION_DEPLOY_BLOCK, 'HONEY-03 HoneypotChecker deploy block');
        const { buildChainRegistry } = await import('../../src/chain/index.ts');
        await initForTest();
        resolvedAddress = buildChainRegistry().get('eth')?.honeypotChecker.deployedAddress ?? null;
    });

    afterAll(() => {
        provider?.destroy();
    });

    it('has bytecode at deployedAddress (not 0x)', async () => {
        const node = must(provider, 'the local fork provider');
        const address = must(resolvedAddress, 'the ETH HoneypotChecker address of the bot registry');
        // The local node is a fork of Ethereum mainnet: the code below is mainnet state at the fork block.
        const meta = (await node.send('hardhat_metadata', [])) as HardhatMetadata;
        const forked = must(meta.forkedNetwork, 'the forkedNetwork of hardhat_metadata');
        expect(forked.chainId).toBe(1);
        expect(forked.forkBlockNumber, 'the node must still be pinned at the Ignition deploy block').toBe(IGNITION_DEPLOY_BLOCK);
        const code = await node.getCode(address, forked.forkBlockNumber);
        expect(code).not.toBe('0x');
        expect(code.length).toBeGreaterThan(100);
    });
});
