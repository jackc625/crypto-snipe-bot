// test/realpath/triage/AUD-SCRIPTS-021.test.ts
// Phase 24 plan 24-31 Task 21 (card OD-75, D-120, D-669): AUD-SCRIPTS-021 (24-REVIEW.md CR-28, S2).
//
// The finding: since 248eab01 (AUD-TX-037, D-257) the wallet nonce lock is keyed by chain and wallet,
// withNonceLock(chain, walletAddress, op), but the signing census (scripts/check-signing-census.ts)
// reads only argument 1, the wallet: compareAtLock ties the lock key to the site's signer and never
// reads argument 0. A lock that names the wrong chain, `withNonceLock('eth', bscCtx.wallet.address,
// ...)` on a BSC path or `withNonceLock(ethCtx.chain.name, bscCtx.wallet.address, ...)`, therefore
// counts as locked with its key tied, and the gate passes. At runtime that op and the BSC chain's own
// ops of the same wallet hold different locks: they are not serialized, so both can read the same
// pending nonce (the AUD-TX-037 failure).
//
// How: the reviewer's case, on the real census and gate (gateOnRoot) over a throwaway fixture project
// (the census' own base fixture, writeFixture and baseGateFiles: 20 locked sites, the listed unlocked
// and excluded sites) plus one source file with the reviewer's two wrong-chain locks.
//   Correct:  neither wrong-chain site reads locked (both unknown: the lock's chain is not the
//             signer's), and the gate fails with unknown-lock.
//   Observed before the 24-31 fix: both sites read locked with the key tied, and the gate reports
//             0 problems.
// Since the fix the census ties both halves of the lock key to the signer (the chain to the chain of
// the signer's own context) and refuses a string-literal chain; the claim below is a fixedBug.
//
// Nothing here runs git, a test runner or the network; the fixture lives under the OS temp folder and
// is removed after the run.

import * as fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { baseGateFiles, gateOnRoot, writeFixture } from '../../../scripts/check-signing-census.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { must } from '../../helpers/must.ts';

const WRONG_CHAIN_SRC = `import { Wallet } from 'ethers';
import { withNonceLock } from './infra/concurrency/nonceAuthority';

interface ChainCtx {
    chain: { name: string };
    wallet: Wallet;
}
declare const bscCtx: ChainCtx;
declare const ethCtx: ChainCtx;
const tx = { to: '0x0000000000000000000000000000000000000001', value: 1n };

// A BSC signer under a lock that names the ETH chain as a string literal.
export async function wrongChainLiteral(): Promise<void> {
    await withNonceLock('eth', bscCtx.wallet.address, async () => {
        await bscCtx.wallet.sendTransaction(tx);
    });
}

// A BSC signer under a lock that names another context's chain.
export async function wrongChainCtx(): Promise<void> {
    await withNonceLock(ethCtx.chain.name, bscCtx.wallet.address, async () => {
        await bscCtx.wallet.sendTransaction(tx);
    });
}
`;

/** The 1-based line of the signing call inside function `fn` of WRONG_CHAIN_SRC. */
function lineOf(fn: string): number {
    const lines = WRONG_CHAIN_SRC.split(/\r?\n/);
    const start = lines.findIndex((l) => l.includes(`function ${fn}(`));
    return lines.findIndex((l, i) => i > start && l.includes('sendTransaction(tx)')) + 1;
}

describe('AUD-SCRIPTS-021: the signing census checks only the wallet half of the (chain, wallet) lock key', () => {
    it(
        'wrong-chain-lock-counts-as-locked: a lock naming the wrong chain (a literal, or another context) reads locked and the gate passes',
        { timeout: 120_000 },
        (ctx) => {
            const dir = writeFixture({ ...baseGateFiles(20), 'src/wrongchain.ts': WRONG_CHAIN_SRC });
            let res: ReturnType<typeof gateOnRoot>;
            try {
                res = gateOnRoot(dir);
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
            // Setup facts: the census ran, and it found exactly the two signing sites of the new file.
            expect(res.run).not.toBeNull();
            const sites = must(res.run, 'res.run').result.sites.filter((s) => s.file === 'src/wrongchain.ts' && s.kind === 'tx-signing');
            expect(sites.map((s) => s.line).sort((a, b) => a - b)).toEqual([lineOf('wrongChainLiteral'), lineOf('wrongChainCtx')]);
            const statusOf = (fn: string): string | null => sites.find((s) => s.line === lineOf(fn))?.lock_status ?? null;

            // closes-finding: AUD-SCRIPTS-021
            fixedBug(ctx, 'AUD-SCRIPTS-021', {
                claim: 'wrong-chain-lock-counts-as-locked',
                correct: { wrongChainLiteral: 'unknown', wrongChainCtx: 'unknown', gateProblems: ['unknown-lock'] },
                actual: {
                    wrongChainLiteral: statusOf('wrongChainLiteral'),
                    wrongChainCtx: statusOf('wrongChainCtx'),
                    gateProblems: [...new Set(res.problems.map((p) => p.code))].sort(),
                },
            });
        },
    );
});
