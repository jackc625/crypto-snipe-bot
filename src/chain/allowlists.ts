import { ethers } from 'ethers';
import { logger } from '../infra/logger.ts';
import type { AllowlistEntry } from '../anti-rug/types.ts';

// ---------------------------------------------------------------------------
// Plan 19-02: Hardcoded V2 + V3 locker allowlists per chain
//
// Source-of-truth for known-safe LP-removal destinations. Addresses verified
// in 19-RESEARCH.md §2.1 (V2 lockers) and §2.2 (V3 lockers). Every entry is
// wrapped in ethers.getAddress(...) which validates checksum at module load
// (T-19-02-01 mitigation — typo throws at boot).
//
// TeamFinance V3 NFT vault + PinkLock V3 — D-V3-ALLOWLIST [USER-BINDING]
// resolution (plan 19-02 Task 3, completed 2026-05-23):
//
//   ETH (enabled):
//     TeamFinance V3 NFT vault → `0xe2fe530c047f2d85298b07d9333c05737f1435fb`
//       — same Gnosis-admined proxy as the V2 entry. TrustSwap blog ("Uniswap V3
//       is now supported by Team Finance") confirms the existing locker proxy
//       was upgraded to handle V3 NFT positions without changing the user-
//       facing address. Listed in BOTH V2 and V3 allowlists below.
//     PinkLock V3 → does NOT exist on Ethereum mainnet. On-chain ABI inspection
//       of both PinkLock contracts (0x71b5759d…57641 PinkLock02 and
//       0x33d4cc…5e2a older PinkLock) via Etherscan API on 2026-05-23 shows
//       zero V3/NFT signatures (no `lockNFT`, no `onERC721Received`, no
//       `tokenId` parameters — both are pure ERC20-LP-token lockers).
//       PinkSale documentation only references V3 for BSC. Documented inline
//       as `// OPERATOR-VERIFIED-NO-PINKLOCK-V3-eth` below.
//
//   BSC / BASE / ARB (not enabled): operator decision deferred — these
//     chains retain PHASE-19-BLOCKER-4-ESCALATION comments below; Plan 19-08
//     surfaces them in the Wave-1 follow-up table for resolution before any
//     of those chains is enabled.
// ---------------------------------------------------------------------------

const DEAD_ADDRESS = ethers.getAddress('0x000000000000000000000000000000000000dEaD');

export const HARDCODED_V2_ALLOWLIST: Record<string, AllowlistEntry[]> = {
    eth: [
        {
            address: ethers.getAddress('0x59d7d55ddc58494fbbbca29904f108ece82ac7fb'),
            lockerName: 'Unicrypt UniLockerV2 ETH',
            provenance: 'hardcoded',
        },
        {
            address: ethers.getAddress('0xe2fe530c047f2d85298b07d9333c05737f1435fb'),
            lockerName: 'TeamFinance / TrustSwap Lock ETH',
            provenance: 'hardcoded',
        },
        {
            address: ethers.getAddress('0x71b5759d73262fbb223956913ecf4ecc51057641'),
            lockerName: 'PinkLock V2 ETH',
            provenance: 'hardcoded',
        },
        {
            address: DEAD_ADDRESS,
            lockerName: '0xdEaD burn address (universal)',
            provenance: 'hardcoded',
        },
    ],
    bsc: [
        {
            address: ethers.getAddress('0xC765bddB93b0D1c1A88282BA0fa6B2d00E3e0c83'),
            lockerName: 'UNCX UniLockerV2 BSC (PancakeSwap V2)',
            provenance: 'hardcoded',
        },
        {
            address: ethers.getAddress('0x407993575c91ce7643a4d4ccacc9a98c36ee1bbe'),
            lockerName: 'PinkLock V2 BSC',
            provenance: 'hardcoded',
        },
        {
            address: DEAD_ADDRESS,
            lockerName: '0xdEaD burn address (universal)',
            provenance: 'hardcoded',
        },
    ],
    base: [
        {
            address: ethers.getAddress('0xED9180976c2a4742C7A57354FD39d8BEc6cbd8AB'),
            lockerName: 'UNCX UniLockerV2 Base (Uniswap V2)',
            provenance: 'hardcoded',
        },
        {
            address: DEAD_ADDRESS,
            lockerName: '0xdEaD burn address (universal)',
            provenance: 'hardcoded',
        },
    ],
    arb: [
        {
            address: ethers.getAddress('0x63F4B2C082B1E0bbA38874567E053800379bF8D7'),
            lockerName: 'UNCX UniLockerV2 Arbitrum (Uniswap V2)',
            provenance: 'hardcoded',
        },
        {
            address: DEAD_ADDRESS,
            lockerName: '0xdEaD burn address (universal)',
            provenance: 'hardcoded',
        },
    ],
};

export const HARDCODED_V3_ALLOWLIST: Record<string, AllowlistEntry[]> = {
    eth: [
        {
            address: ethers.getAddress('0xFD235968e65B0990584585763f837A5b5330e6DE'),
            lockerName: 'UNCX V3 Locker ETH (NFT-holding)',
            provenance: 'hardcoded',
        },
        {
            // D-V3-ALLOWLIST [USER-BINDING] Task-3 resolution (2026-05-23):
            // Same Gnosis-admined proxy as the TeamFinance V2 entry. The
            // existing locker contract was upgraded to handle Uniswap V3
            // NonfungiblePositionManager NFTs without changing the user-facing
            // address. Reference: TrustSwap blog "Uniswap V3 is now supported
            // by Team Finance" (https://trustswap.com/blog/uniswap-v3/).
            address: ethers.getAddress('0xe2fe530c047f2d85298b07d9333c05737f1435fb'),
            lockerName: 'TeamFinance / TrustSwap Lock ETH (V2 + V3 unified proxy)',
            provenance: 'hardcoded',
        },
        // OPERATOR-VERIFIED-NO-PINKLOCK-V3-eth (2026-05-23):
        //   PinkLock V3 does NOT exist on Ethereum mainnet. On-chain ABI
        //   inspection of both PinkLock contracts on ETH via Etherscan API:
        //     0x71b5759d73262fbb223956913ecf4ecc51057641 (PinkLock02) and
        //     0x33d4cc8716beb13f814f538ad3b2de3b036f5e2a (older PinkLock)
        //   — neither contract has any V3/NFT-related function signatures
        //   (no lockNFT, no onERC721Received hook, no tokenId parameter).
        //   Both contracts are pure ERC20 LP-token lockers. PinkSale's
        //   own documentation (https://docs.pinksale.finance/pinklock)
        //   only references V3 functionality on BSC, never on Ethereum.
        //   Conclusion: no PinkLock V3 ETH entry is needed; this is not a
        //   gap to track — it's a verified absence.
    ],
    bsc: [
        {
            address: ethers.getAddress('0xfe88DAB083964C56429baa01F37eC2265AbF1557'),
            lockerName: 'UNCX V3 Locker BSC',
            provenance: 'hardcoded',
        },
        // PHASE-19-BLOCKER-4-ESCALATION: see eth comment above (TeamFinance V3
        //   + PinkLock V3 BSC addresses pending operator resolution in Task 3).
    ],
    base: [
        {
            address: ethers.getAddress('0x231278eDd38B00B07fBd52120CEf685B9BaEBCC1'),
            lockerName: 'UNCX V3 Locker Base',
            provenance: 'hardcoded',
        },
        // PHASE-19-BLOCKER-4-ESCALATION: see eth comment above (TeamFinance V3
        //   + PinkLock V3 Base addresses pending operator resolution in Task 3).
    ],
    arb: [
        {
            address: ethers.getAddress('0x6b5360B419e0851b4b81644e0F63c1A9778f2506'),
            lockerName: 'UNCX V3 Locker Arbitrum',
            provenance: 'hardcoded',
        },
        {
            // ANTIRUG-15: UNCX V3 "Proof of Reserves 2" on Arbitrum (distinct
            // contract from the standard UNCX V3 Locker; verified via
            // Arbiscan token-tag search per 19-RESEARCH.md §2.2).
            address: ethers.getAddress('0xcb8b00d4018ad6031e28a44bf74616014bfb62ec'),
            lockerName: 'UNCX V3 "Proof of Reserves 2" Arbitrum (ANTIRUG-15)',
            provenance: 'hardcoded',
        },
        // PHASE-19-BLOCKER-4-ESCALATION: see eth comment above (TeamFinance V3
        //   + PinkLock V3 Arbitrum addresses pending operator resolution in
        //   Task 3).
    ],
};

/**
 * Merge the hardcoded base allowlist with the operator's env-overlay extras.
 * Plan 19-02: dedupe by lowercased address (operator overlay takes precedence
 * for the lockerName/provenance fields if the same address appears in both,
 * but this is reported in the SUMMARY for operator awareness — the merge
 * does NOT silently de-dupe with a no-op; an exact-address duplicate ships as
 * one entry with provenance='env-overlay').
 */
export function mergeAllowlist(base: AllowlistEntry[], extras: AllowlistEntry[]): AllowlistEntry[] {
    const merged = new Map<string, AllowlistEntry>();
    for (const e of base) {
        merged.set(e.address.toLowerCase(), e);
    }
    // Extras overwrite same-address hardcoded entries (operator intent wins).
    // WR-01: when an env-overlay entry replaces a hardcoded entry, structured-
    // log the override so the audit trail captures the operator's intent
    // (previously the override happened silently — the dead `mergeAllowlist`
    // export in anti-rug/allowlist.ts preserved BOTH rows for audit, but
    // production used this dedupe path which dropped the hardcoded row).
    for (const e of extras) {
        const lc = e.address.toLowerCase();
        const prior = merged.get(lc);
        if (prior && prior.provenance !== e.provenance) {
            logger.warn(
                {
                    address: e.address,
                    overriddenLockerName: prior.lockerName,
                    overriddenProvenance: prior.provenance,
                    overrideLockerName: e.lockerName,
                    overrideProvenance: e.provenance,
                    op: 'antirug.allowlist.env-override-hardcoded',
                },
                'Anti-rug allowlist env-overlay entry overrode hardcoded entry — operator intent retained',
            );
        }
        merged.set(lc, e);
    }
    return [...merged.values()];
}
