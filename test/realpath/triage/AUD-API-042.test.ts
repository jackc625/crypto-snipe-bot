// test/realpath/triage/AUD-API-042.test.ts
// Phase 28 plan 28-24 (NAC-7, AC-25; found by the broadcastQuotes rewrite): the dashboard broadcast's quotes of the
// positions it cannot value from a fresh exit probe price (src/api/helpers/positions.ts buildPositionsWithLivePrices
// with reuseExitQuotes, Phase 27 plan 27-21, AC-37) all start in the same tick on the chain's one provider. ethers'
// JsonRpcProvider batches calls made within batchStallTime (10 ms) into one JSON-RPC request (src/infra/providers
// creates it with the default batch options), and a node answers a batch as a whole. So a quote the node does not
// answer holds every quote batched with it: at RPC_TIMEOUT_MS each of them is sent as a failed quote, not only the one
// that hung. AC-37 holds (every position is still sent); the other positions lose their values.
//
// The scenario (fixtures/AUD-API-042-broadcast.ts): a real snipe with a fresh probe price, and two more positions in
// the token, one on sushiswap-v2 whose router's quote the node parks, one on uniswap-v2 whose router answers. Correct:
// the uniswap-v2 position is valued by its own quote of its held amount. Today it is sent as quote-failed.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepUntil, v2AmountOut } from '../harness/world.ts';
import { hungQuoteBroadcast } from './fixtures/AUD-API-042-broadcast.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-API-042: one dashboard quote the node never answers fails every quote batched with it', () => {
    it(
        'batched-quote-fails-with-hung-quote: a position whose router answers is sent as quote-failed when another position’s quote hangs',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { quoted, units } = await hungQuoteBroadcast(sc);
            const { buildPositionsWithLivePrices } = await import('../../../src/api/helpers/positions.ts');

            const sent = await stepUntil(buildPositionsWithLivePrices([sc.ctx], { reuseExitQuotes: true }));
            const p = must(
                sent.find((x) => x.tradeId === quoted),
                'the uniswap-v2 position',
            );

            knownBug(ctx, 'AUD-API-042', {
                claim: 'batched-quote-fails-with-hung-quote',
                correct: { valueWei: v2AmountOut(units, sc.reserves.token, sc.reserves.weth).toString(), valueReason: null },
                observed: { valueWei: null, valueReason: 'quote-failed' },
                actual: { valueWei: p.valueWei, valueReason: p.valueReason },
                expectedPlain: 'A position whose own router answers is valued by its quote, whatever another position’s quote does.',
                actualPlain:
                    'Its quote went in the same JSON-RPC batch as the quote the node never answered, so at RPC_TIMEOUT_MS it was sent as quote-failed too.',
            });
        },
    );
});
