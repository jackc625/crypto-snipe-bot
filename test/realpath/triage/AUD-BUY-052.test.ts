// test/realpath/triage/AUD-BUY-052.test.ts
// Phase 24 plan 24-25 Task 6 (D-120): AUD-BUY-052 (24-REVIEW.md WR-05).
//
// The finding: src/alphaDrop.ts handleAlphaDropForChain loops over the V3 fee tiers [500, 3000, 10000]
// and returns 'no-pair' as soon as the first pool that exists fails v3LiquidityGate. A token with a
// dust 0.05% pool (anyone can create one for the gas) and its real liquidity in the 1% pool is never
// routed; a DEX later in ctx.chain.dexes is never reached either.
//
// Real path, as AUD-BUY-017's test: a real ETH V3 launch at the 1% tier is mined (PoolCreated and its
// Mint, no DEX listener running, so the bot learns of the token only from Telegram); more blocks follow.
// The real startTelegramListener on the harness's Telegram client fake gets a real-shaped message from
// an allowlisted sender naming the token; the real alphaDrop asks each factory: the V2 ones answer "no
// pair", the V3 factory answers a dust pool at 500 and the live pool at 10000 (none at 3000). The
// scenario's QuoterV2 quotes only the live pool's tier, so the dust pool cannot pay the minimum and
// v3LiquidityGate refuses it. The scenario's HoneypotChecker fails its V3 round trip, so a drop that
// reaches the handler stops at the honeypot gate and buys nothing.
//   - dust-tier-hides-pool: correct: the 1% pool is routed into the V3 handler (outcome 'routed', a
//     checkV3 call reached the checker). Observed: the routing stops at the dust pool ('no-pair', the
//     handler never runs).
// Fixed by plan 24-25 Task 6: a pool below the minimum is logged and the next fee tier and DEX are tried;
// 'no-pair' only after every candidate failed. The claim is a fixedBug call (correct unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress, REVERT_EMPTY } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';

const SENDER = '111222333';
const ZERO = '0x0000000000000000000000000000000000000000';
const LIVE_FEE = 10000;
const DUST_FEE = 500;

describe('AUD-BUY-052: a V3 alpha drop gives up at the first fee tier below the minimum', () => {
    it("dust-tier-hides-pool: a dust 0.05% pool stops the routing, and the token's live 1% pool is never routed", async (ctx) => {
        const sc = (await createScenario({
            chain: 'eth',
            dexType: 'v3',
            feeTier: LIVE_FEE,
            overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: SENDER, TELEGRAM_ALLOWED_CHANNELS: '' },
        })) as Scenario<'v3'>;
        await sc.fireNewPool();
        for (let i = 0; i < 5; i++) sc.node.mine({});
        const dustPool = labelAddress('AUD-BUY-052.dust-pool');
        for (const d of sc.ctx.chain.dexes) {
            if (d.dexType === 'v2') sc.node.setRead(d.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [ZERO]));
        }
        sc.node.setRead(sc.dex.factoryAddress, 'getPool(address,address,uint24)', ({ args }) => {
            if (String(args[0]).toLowerCase() !== sc.token.toLowerCase()) return encodeResult(['address'], [ZERO]);
            const fee = Number(args[2]);
            return encodeResult(['address'], [fee === LIVE_FEE ? sc.pair : fee === DUST_FEE ? dustPool : ZERO]);
        });
        sc.node.setRead(sc.checker, 'checkV3(address,address,address,uint256,uint24)', REVERT_EMPTY);

        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
        await stepUntil(deliverTelegramMessage({ text: `alpha ${sc.token}`, senderId: SENDER, chatId: '-1009876543210' }));
        await stepFor(60_000);

        // Setup fact: the dust pool was judged first and refused by the V3 liquidity gate.
        const low = recordedLogs().filter((l) => l.obj?.op === 'alpha.v3.liquidity-low');
        expect(low.map((l) => [l.obj?.pool, l.obj?.feeTier])).toEqual([[dustPool, DUST_FEE]]);
        const outcomes = recordedLogs()
            .filter((l) => l.obj?.op === 'telegram.routing.outcome')
            .map((l) => l.obj?.outcome);
        const reachedHoneypotGate = sc.node.callLog.some((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase());
        expect(sc.node.submitted).toHaveLength(0);

        // closes-finding: AUD-BUY-052
        fixedBug(ctx, 'AUD-BUY-052', {
            claim: 'dust-tier-hides-pool',
            correct: { outcomes: ['routed'], reachedHoneypotGate: true },
            actual: { outcomes, reachedHoneypotGate },
        });
    });
});
