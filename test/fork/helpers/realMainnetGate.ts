// test/fork/helpers/realMainnetGate.ts
// Phase 21 plan 21-02 Task 1 — EXIT-LIVE-08 test-safety gate (D-GATE-BOTH-LAYERS layer b).
//
// Centralizes the chainId===1 / ALLOW_REAL_MAINNET=1 guard that previously
// lived inline in honeypotChecker.fork.test.ts:57-63. Plan 25-06 deleted the
// boolean predicate that resolved false instead of throwing (D-ROLLBACK: no
// caller was left once every fork file used the throwing gate). This is
// PURE test infrastructure (D-ROLLBACK): there is no production-code change and
// no bypass beyond the explicit ALLOW_REAL_MAINNET=1 opt-in.
//
// Plan 25-06 (R10, AC-29; AUD-TESTI-024): the single source of truth is
// `requireRealMainnetGate()`, which THROWS when tripped (a node reporting
// chainId 1 without ALLOW_REAL_MAINNET=1). It is used in two layers
// (D-GATE-BOTH-LAYERS):
//   (a) test/fork/setup.ts calls it on the node that run spawned (a local fork
//       reports 31337, so this layer passes for that node; a node already on
//       127.0.0.1:8545 makes the spawn fail with EADDRINUSE instead); and
//   (b) every fork test file that talks to the node calls it (directly or through
//       prepareFork), awaited and outside any try-with-catch, so a node answering
//       chainId 1 fails that file. Most files call it in a before-hook; the d34,
//       od14 and ufv07 phase-24 files call prepareFork inside each test, and ufv09
//       pins its fork block before prepareFork. Each still gates before any
//       transaction. test/unit/forkHarnessGuards.test.ts checks statically that
//       each such file holds at least one awaited gate call outside a
//       try-with-catch; it does NOT check that the call is in a before-hook or
//       comes before the file's first node call (25-REVIEW IN-50), and it tests
//       the gate against a loopback chainId-1 node.
// No fork file holds its own chainId predicate. CI NEVER sets ALLOW_REAL_MAINNET.

import { ethers } from 'ethers';

/**
 * Hardhat default account #0 — preloaded with 10000 ETH on a local fork.
 *
 * D-TEST-WALLET-FORKONLY: this is a throwaway, fork-ONLY signing key with zero
 * real ETH. Fork tests sign with THIS key only.
 *
 * The production wallet key `process.env.PRIVATE_KEY` (loaded at
 * src/utils/provider.ts:59 and src/chainRegistry.ts:1067) must NEVER be
 * imported into any test — doing so would put the funded prod wallet at risk
 * of an accidental real-mainnet transaction. This constant exists precisely so
 * tests never reach for the prod key.
 */
export const FORK_ONLY_TEST_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

/**
 * Hardhat default account #1: the second throwaway fork-only key (zero real ETH), for a test that needs
 * a second signer next to the bot's wallet (a token deployer, a rugger, a second sender).
 *
 * Phase 28 plan 28-30 (AUD-TESTI-018): the two public Hardhat keys the fork tests sign with live here
 * only, so a secret scanner has one known-public location to allow-list; no fork file writes a key
 * literal of its own.
 */
export const FORK_ONLY_SECOND_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

/**
 * Per-test decorator (D-GATE-BOTH-LAYERS layer b).
 *
 * Reads the connected provider's chainId. If it reports chainId 1 (real
 * mainnet) AND ALLOW_REAL_MAINNET is not exactly '1', throws loudly to abort
 * the test before any transaction is built. Otherwise resolves (the local
 * 31337 fork passes naturally, and an explicit ALLOW_REAL_MAINNET=1 opt-in is
 * honored).
 *
 * The observable effect (D-04) is the thrown Error vs the resolved promise.
 */
export async function requireRealMainnetGate(provider: ethers.JsonRpcProvider): Promise<void> {
    const network = await provider.getNetwork();
    if (Number(network.chainId) === 1 && process.env.ALLOW_REAL_MAINNET !== '1') {
        throw new Error(
            'Refusing to run against chainId 1 (mainnet) without ALLOW_REAL_MAINNET=1 — ' + 'this guard protects the prod wallet from accidental transactions',
        );
    }
}
