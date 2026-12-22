// test/realpath/modules/anti-rug/lpBaseline.test.ts
// Phase 28 plan 28-21 (TEST-06, D-07, D-08): the anti-rug LP baseline (src/anti-rug/lpBaseline.ts snapshotLpBaseline,
// loadLpBaseline, clearLpBaseline) on the real path: the held position of a real snipe, its pair or pool answered by
// the fake chain (sc.node.setRead), and the real lp_baseline table. Rewritten from
// test/unit/anti-rug/lpBaseline.test.ts, which replaced ethers' Contract and the database statements with fakes and
// asserted the arguments the fakes were given.
//
// Observed: the eth_call requests that reached the node, the stored row read back through loadLpBaseline and the
// table, the snapshot's log line, and the snapshot's rejection. The old cases on the snapshot block and time, the
// lower-cased address, the log line and the read-back mapping are merged into the V2 case; the "no row" load is
// merged into the clear case (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { getAddress, id } from 'ethers';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const HELD_TIMEOUT_MS = 60_000;

async function lpBaseline(): Promise<typeof import('../../../../src/anti-rug/lpBaseline.ts')> {
    return import('../../../../src/anti-rug/lpBaseline.ts');
}

/** The 4-byte selector of a human signature, as the node logs it. */
function selector(signature: string): string {
    return id(signature).slice(0, 10);
}

/** The selectors of the eth_call requests to `to` since `fromCall`. */
function callsTo(sc: Scenario, to: string, fromCall: number): string[] {
    return sc.node.callLog
        .slice(fromCall)
        .filter((c) => c.method === 'eth_call' && c.to === to.toLowerCase())
        .map((c) => c.selector ?? '');
}

function storedRow(sc: Scenario, tradeId: number): unknown {
    return sc.graph.db.prepare('SELECT * FROM lp_baseline WHERE trade_id = ?').get(tradeId);
}

describe('anti-rug LP baseline on the real path', () => {
    it(
        'a V2 snapshot reads the pair reserves and LP supply and stores them with the head block, the time and the lower-cased pair, and logs it',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const { snapshotLpBaseline, loadLpBaseline } = await lpBaseline();
            sc.node.setRead(
                sc.pair,
                'getReserves()',
                encodeResult(['uint112', 'uint112', 'uint32'], [1_000_000_000_000_000_000n, 2_000_000_000_000_000_000n, 1_700_000_000]),
            );
            sc.node.setRead(sc.pair, 'totalSupply()', encodeResult(['uint256'], [50_000_000_000n]));
            const mixedCase = getAddress(sc.pair);
            expect(mixedCase).not.toBe(sc.pair.toLowerCase());
            const fromCall = sc.node.callLog.length;
            const fromLog = recordedLogs().length;
            const before = Math.floor(Date.now() / 1000);

            await stepUntil(snapshotLpBaseline(sc.ctx, sc.dex, pos.tradeId, mixedCase, null));

            const after = Math.floor(Date.now() / 1000);
            expect(callsTo(sc, sc.pair, fromCall).sort()).toEqual([selector('getReserves()'), selector('totalSupply()')].sort());
            const { snapshotTs, ...row } = must(loadLpBaseline(pos.tradeId), 'the stored baseline');
            expect(row).toEqual({
                tradeId: pos.tradeId,
                poolType: 'v2',
                pairOrPoolAddress: sc.pair.toLowerCase(),
                v2Token0Reserve: '1000000000000000000',
                v2Token1Reserve: '2000000000000000000',
                v2LpTotalSupply: '50000000000',
                v3ActiveLiquidity: null,
                v3TickAtSnapshot: null,
                v3PositionNftId: null,
                v3FeeTier: null,
                snapshotBlock: sc.node.head,
            });
            expect(snapshotTs).toBeGreaterThanOrEqual(before);
            expect(snapshotTs).toBeLessThanOrEqual(after);
            // The read-back maps the stored snake_case row.
            expect(storedRow(sc, pos.tradeId)).toMatchObject({
                trade_id: pos.tradeId,
                pool_type: 'v2',
                pair_or_pool_address: sc.pair.toLowerCase(),
                v2_token0_reserve: '1000000000000000000',
                v2_lp_total_supply: '50000000000',
                snapshot_block: sc.node.head,
            });
            expect(opEntries('antirug.lp-baseline.snapshot', fromLog)).toEqual([
                expect.objectContaining({ tradeId: pos.tradeId, pool: sc.pair.toLowerCase(), snapshotBlock: sc.node.head }),
            ]);
        },
    );

    it(
        'a V3 snapshot reads the pool liquidity and slot0 and stores the liquidity, the tick and the fee tier, with no V2 fields',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const pos = await heldPosition(sc);
            const { snapshotLpBaseline, loadLpBaseline } = await lpBaseline();
            sc.node.setRead(sc.pair, 'liquidity()', encodeResult(['uint128'], [999_999_999_999_999_999n]));
            sc.node.setRead(
                sc.pair,
                'slot0()',
                encodeResult(['uint160', 'int24', 'uint16', 'uint16', 'uint16', 'uint8', 'bool'], [4_295_128_740n, -887_272, 0, 1, 1, 0, true]),
            );
            const fromCall = sc.node.callLog.length;

            await stepUntil(snapshotLpBaseline(sc.ctx, sc.dex, pos.tradeId, sc.pair, 3000));

            expect(callsTo(sc, sc.pair, fromCall).sort()).toEqual([selector('liquidity()'), selector('slot0()')].sort());
            const { snapshotTs, ...row } = must(loadLpBaseline(pos.tradeId), 'the stored baseline');
            expect(snapshotTs).toBeGreaterThan(0);
            expect(row).toEqual({
                tradeId: pos.tradeId,
                poolType: 'v3',
                pairOrPoolAddress: sc.pair.toLowerCase(),
                v2Token0Reserve: null,
                v2Token1Reserve: null,
                v2LpTotalSupply: null,
                v3ActiveLiquidity: '999999999999999999',
                v3TickAtSnapshot: -887_272,
                v3PositionNftId: null,
                v3FeeTier: 3000,
                snapshotBlock: sc.node.head,
            });
        },
    );

    it(
        "a PancakeSwap V3 pool's slot0, whose feeProtocol is a uint32 above 255 (28-REVIEW CR-01), gives the same baseline",
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const pos = await heldPosition(sc);
            const { snapshotLpBaseline, loadLpBaseline } = await lpBaseline();
            sc.node.setRead(
                sc.pair,
                'slot0()',
                encodeResult(['uint160', 'int24', 'uint16', 'uint16', 'uint16', 'uint32', 'bool'], [4_295_128_740n, -887_272, 0, 1, 1, 209_718_400, true]),
            );

            await stepUntil(snapshotLpBaseline(sc.ctx, sc.dex, pos.tradeId, sc.pair, 2500));

            expect(loadLpBaseline(pos.tradeId)).toMatchObject({ poolType: 'v3', v3TickAtSnapshot: -887_272, v3FeeTier: 2500, snapshotBlock: sc.node.head });
        },
    );

    it(
        'a failed getReserves read rejects the snapshot with the read error and leaves the stored baseline as it was',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const { snapshotLpBaseline } = await lpBaseline();
            const stored = storedRow(sc, pos.tradeId);
            expect(stored).toBeDefined();
            const fault = sc.node.failNext('eth_call', { to: sc.pair, selector: 'getReserves()', error: { code: -32000, message: 'header not found' } });
            const fromLog = recordedLogs().length;

            // ethers turns the node's error on an eth_call into its CALL_EXCEPTION for that call.
            await expect(stepUntil(snapshotLpBaseline(sc.ctx, sc.dex, pos.tradeId, sc.pair, null))).rejects.toMatchObject({
                code: 'CALL_EXCEPTION',
                transaction: { to: getAddress(sc.pair), data: selector('getReserves()') },
            });

            expect(fault.fired).toBe(1);
            expect(storedRow(sc, pos.tradeId)).toEqual(stored);
            expect(opEntries('antirug.lp-baseline.snapshot', fromLog)).toEqual([]);
        },
    );

    it(
        'clearing the held position baseline removes its row (1), a second clear removes nothing (0), and a load then finds none',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const { clearLpBaseline, loadLpBaseline } = await lpBaseline();
            expect(loadLpBaseline(pos.tradeId)).not.toBeNull();

            expect(clearLpBaseline(pos.tradeId)).toBe(1);
            expect(clearLpBaseline(pos.tradeId)).toBe(0);

            expect(storedRow(sc, pos.tradeId)).toBeUndefined();
            expect(loadLpBaseline(pos.tradeId)).toBeNull();
        },
    );
});
