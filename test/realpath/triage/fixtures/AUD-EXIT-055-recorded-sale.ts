// test/realpath/triage/fixtures/AUD-EXIT-055-recorded-sale.ts
// Phase 28 plan 28-52 (AUD-EXIT-055, TEST-10): a full sell of the bot that landed while the bot was down and was recorded at
// the next start. Shared by AUD-EXIT-055.test.ts and modules/exit/recordedSaleFinality.test.ts. It adds no behavior to
// the simulated node.
//
// A real ETH V2 position on a database file (its router allowance in place, its exit poll stopped); the real
// executeFullSell signs a private or, once its bundles missed, a public fallback sell and records its exit attempt before the send
// (D-36); the bot is restarted before it reads any receipt of it, and the sell is mined. The boot pass
// (reconcileExitAttempts) then records it from chain truth and closes the position provisionally.

import { MaxUint256 } from 'ethers';
import { encodeResult } from '../../harness/chain.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';
import { heldPosition, sellsSince, type HeldPosition } from './AUD-API-001-dashboard-sell.ts';

export interface RecordedSale {
    sc: Scenario<'v2'>;
    pos: HeldPosition;
    sale: { hash: string; nonce: number; block: number };
}

export async function saleRecordedAtRestart(
    opts: { beforeBoot?: (sc: Scenario<'v2'>, hash: string) => void; route?: 'bundle' | 'public' } = {},
): Promise<RecordedSale> {
    const route = opts.route ?? 'public';
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        db: { file: createTempDbFile() },
        // With no private attempt the exit goes straight to its public fallback sell.
        overrides: route === 'public' ? { MEV_SELL_FALLBACK_ATTEMPTS: '0' } : {},
    });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
    const from = sc.node.submitted.length;
    sc.graph.exitEngine
        .executeFullSell(sc.ctx, sc.dex, sc.token, null, 'stop-loss', { kind: 'trade', tradeId: pos.tradeId }, 'recorded at the restart')
        .catch(() => undefined);
    await stepUntilSent(sc, from);
    const sell = must(sellsSince(sc, from)[0], 'the signed sell');
    if (sell.route !== route) throw new Error(`saleRecordedAtRestart: the sell went by ${sell.route}, not ${route}`);
    await restartGraph(sc);
    if (route === 'bundle') await stepFor(12_000, 100);
    const block = sc.node.mine({ include: [sell.hash] });
    opts.beforeBoot?.(sc, sell.hash);
    await stepFor(1_000, 100);
    await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
    return { sc, pos, sale: { hash: sell.hash, nonce: sell.tx.nonce, block } };
}

async function stepUntilSent(sc: Scenario, from: number): Promise<void> {
    for (let i = 0; i < 5_000 && sellsSince(sc, from).length === 0; i++) await stepFor(10);
    if (sellsSince(sc, from).length === 0) throw new Error('saleRecordedAtRestart: the exit signed no sell');
}
