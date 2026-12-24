// test/fork/phase24/d42-v3-lock-prevalence.fork.test.ts
// Phase 24 plan 24-04 Task 5 — the D-42 V3 lock count (ruling D-42, premise check D-49).
//
// D-42 drops V3 signal 2 (lock suppression), documented as "V3 has no lock suppression". The operator
// ruled that this returns to them "if the fork replay shows locked V3 positions are common among the
// bot's targets". This check reports the fact: for each V3 fixture pool of the bot's fork fixtures
// (eth-v3-trailing.json, and every captured eth-v3-<name>.json rug), the liquidity positions opened in
// the fixture's block window and who holds each one at the pinned block — an address in the chain's V3
// locker allowlist (src/chainRegistry.ts HARDCODED_V3_ALLOWLIST.eth) or not.
//
// A position is found from the pool's own Mint logs in the window; a Mint whose owner is the
// NonfungiblePositionManager is matched to the position NFT through the IncreaseLiquidity log of the
// same transaction, and the NFT's ownerOf is read at the pinned block (a burned NFT is counted as
// burned). A Mint by any other owner is a direct pool position held by that owner. Every read goes
// through the local fork (127.0.0.1:8545). Asserts only that the scenario ran and recorded.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import { ethers } from 'ethers';
import { HARDCODED_V3_ALLOWLIST } from '../../../src/chain/index.ts';
import { pinFork, recordForkResult, validateForkFixture } from './forkResults.ts';
import { V3_NPM, V3_NPM_ABI, localForkProvider, fixtureFile, getLogsChunked, FIXTURES } from './forkKit.ts';
import { requireRealMainnetGate } from '../helpers/realMainnetGate.ts';
import { must } from '../../helpers/must.ts';

const POOL_EVENTS = new ethers.Interface([
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);
const NPM_IFACE = new ethers.Interface(V3_NPM_ABI);

let provider: ethers.JsonRpcProvider;

beforeAll(async () => {
    provider = localForkProvider();
    // Shared chainId tripwire (plan 25-06, AC-29): this file only reads, but every file that talks
    // to the fork node refuses a chainId-1 node the same way.
    await requireRealMainnetGate(provider);
});

afterAll(() => {
    provider.destroy();
});

interface Target {
    file: string;
    pool: string;
    from: number;
    to: number;
    pinned: number;
}

function targets(): Target[] {
    const out: Target[] = [];
    const trailing = validateForkFixture<{ poolAddress: string; pairCreatedBlock: number; settledForkBlock: number }>(
        fixtureFile('realLaunches/eth-v3-trailing.json'),
        ['poolAddress', 'pairCreatedBlock', 'settledForkBlock'],
    );
    out.push({
        file: 'realLaunches/eth-v3-trailing.json',
        pool: trailing.poolAddress,
        from: trailing.pairCreatedBlock,
        to: trailing.settledForkBlock,
        pinned: trailing.settledForkBlock,
    });
    const dir = `${FIXTURES}/rugs`;
    for (const name of fs
        .readdirSync(dir)
        .filter((n) => /^eth-v3-.*\.json$/.test(n) && n !== 'eth-v3-CANDIDATE.json' && n !== 'eth-v3-gap-acknowledged.json')) {
        const f = validateForkFixture<{ poolAddress: string; lpAddBlock: number; forkBlockNumber: number }>(`${dir}/${name}`, [
            'poolAddress',
            'lpAddBlock',
            'forkBlockNumber',
        ]);
        out.push({ file: `rugs/${name}`, pool: f.poolAddress, from: f.lpAddBlock, to: f.forkBlockNumber, pinned: f.forkBlockNumber });
    }
    return out;
}

describe('D-42: locker-held V3 positions among the bot fixture pools', () => {
    it('each V3 fixture pool: positions opened in its window, held by a V3 locker or not', { timeout: 1_200_000 }, async (ctx) => {
        const lockers = must(HARDCODED_V3_ALLOWLIST.eth, 'the eth V3 locker allowlist').map((e) => e.address.toLowerCase());
        const mintTopic = must(POOL_EVENTS.getEvent('Mint'), 'the Mint event of the V3 pool ABI').topicHash;
        const incTopic = must(NPM_IFACE.getEvent('IncreaseLiquidity'), 'the IncreaseLiquidity event of the position manager ABI').topicHash;
        const all = targets();
        for (const t of all) {
            const forkBlock = await pinFork(provider, t.pinned, `D-42 ${t.file}`);
            const mints = await getLogsChunked(provider, { address: t.pool, topics: [mintTopic] }, t.from, t.to);
            const npm = new ethers.Contract(V3_NPM, V3_NPM_ABI, provider);
            let lockerHeld = 0;
            let notLocker = 0;
            let burned = 0;
            let unmatched = 0;
            const lockerHolders = new Set<string>();
            for (const m of mints) {
                const mintOwner: unknown = POOL_EVENTS.decodeEventLog('Mint', m.data, m.topics).owner;
                if (typeof mintOwner !== 'string') throw new Error(`D-42 ${t.file}: a Mint log without an owner address`);
                const owner = ethers.getAddress(mintOwner);
                if (owner !== ethers.getAddress(V3_NPM)) {
                    if (lockers.includes(owner.toLowerCase())) {
                        lockerHeld++;
                        lockerHolders.add(owner);
                    } else notLocker++;
                    continue;
                }
                const receipt = await provider.getTransactionReceipt(m.transactionHash);
                const inc = receipt?.logs.find((l) => l.address.toLowerCase() === V3_NPM.toLowerCase() && l.topics[0] === incTopic && l.index > m.index);
                if (!inc) {
                    unmatched++;
                    continue;
                }
                const tokenId = BigInt(must(inc.topics[1], 'the tokenId topic of IncreaseLiquidity'));
                let holder: string | null = null;
                try {
                    holder = ethers.getAddress(String(await npm.getFunction('ownerOf')(tokenId)));
                } catch {
                    holder = null;
                }
                if (holder === null) burned++;
                else if (lockers.includes(holder.toLowerCase())) {
                    lockerHeld++;
                    lockerHolders.add(holder);
                } else notLocker++;
            }
            recordForkResult(ctx, {
                id: 'D-42',
                forkBlock,
                result: {
                    fixture: t.file,
                    pool: t.pool,
                    window: { from: t.from, to: t.to },
                    mints: mints.length,
                    lockerHeld,
                    notLocker,
                    burned,
                    unmatched,
                    lockerHolders: [...lockerHolders],
                },
                detail: 'positions from the pool Mint logs in the fixture window; holder read at the pinned block',
            });
        }
        expect(ctx.task.meta.forkResults?.filter((r) => r.id === 'D-42').length).toBe(all.length);
    });
});
