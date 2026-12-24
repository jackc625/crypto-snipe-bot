// test/realpath/triage/AUD-BUY-017.test.ts
// Phase 24 plan 24-11 Task 3 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-017 (S3,
// card OD-31, ruling D-11), a Telegram alpha drop for a token whose V3 WETH pool already holds
// liquidity is passed to the V3 handler with block 0: src/alphaDrop.ts finds the pool through the
// factory's getPool and calls handleNewV3PoolForChain(..., pool, 0); the handler's waitForLiquidity
// asks for Mint events in block 0 only, finds none, then waits 30 s for a NEW Mint and drops the
// opportunity, although the pool's liquidity was minted long before.
//
// Real path: a real ETH V3 launch is mined (PoolCreated and its Mint in one block, with no DEX
// listener running, so the bot learns of the token only from Telegram); more blocks follow and no
// new Mint arrives. The real startTelegramListener on the harness's Telegram client fake (the only
// mocked layer, AC-02) gets a real-shaped message from an allowlisted sender naming the token; the
// real alphaDrop asks each of the chain's factories (the V2 ones answer "no pair", the V3 factory
// answers the live pool at its fee tier). The scenario's HoneypotChecker is set to fail its V3
// round trip, so a drop that gets past the liquidity gates stops at the honeypot gate and buys
// nothing. Measured: whether the opportunity was dropped for want of a new Mint, and whether the
// drop reached the honeypot gate (a checkV3 call reached the checker), the step after the V3
// liquidity gates.
//
// Fixed by plan 24-11 Task 3 (OD-31, D-11): the alpha path judges the pool's CURRENT liquidity with
// the V3 handler's own gate (one exported v3LiquidityGate both call) and routes into the handler with
// liquidity 'present' (no Mint wait) at the block it judged; a pool below the gate is skipped with
// op alpha.v3.liquidity-low and stays retryable. The claim is a fixedBug call (correct unchanged); a
// plain case shows the liquidity-low skip.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult, REVERT_EMPTY } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const SENDER = '111222333';
const ZERO = '0x0000000000000000000000000000000000000000';

/** A live V3 pool minted blocks ago; the factories answer as on chain; the checker fails the round trip. */
async function existingV3Pool(): Promise<Scenario<'v3'>> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v3',
        overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: SENDER, TELEGRAM_ALLOWED_CHANNELS: '' },
    });
    await sc.fireNewPool();
    for (let i = 0; i < 5; i++) sc.node.mine({});
    const fee = must(sc.feeTier, 'sc.feeTier');
    for (const d of sc.ctx.chain.dexes) {
        if (d.dexType === 'v2') sc.node.setRead(d.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [ZERO]));
    }
    sc.node.setRead(sc.dex.factoryAddress, 'getPool(address,address,uint24)', ({ args }) =>
        encodeResult(['address'], [Number(args[2]) === fee && String(args[0]).toLowerCase() === sc.token.toLowerCase() ? sc.pair : ZERO]),
    );
    sc.node.setRead(sc.checker, 'checkV3(address,address,address,uint256,uint24)', REVERT_EMPTY);
    return sc;
}

function checkV3Calls(sc: Scenario<'v3'>): number {
    return sc.node.callLog.filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase()).length;
}

describe('AUD-BUY-017: a V3 alpha drop is passed block 0 and dropped unless a new Mint arrives within 30 s', () => {
    it('v3-alpha-drop-block-zero: a drop for a token whose V3 pool already holds liquidity is evaluated on that liquidity, not dropped waiting for a new Mint', async (ctx) => {
        const sc = await existingV3Pool();
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
        await stepUntil(deliverTelegramMessage({ text: `alpha ${sc.token}`, senderId: SENDER, chatId: '-1009876543210' }));
        // Bounded window: well past the handler's 30 s Mint wait.
        await stepFor(60_000);

        const droppedWaitingForMint = recordedLogs().some((l) => l.msg === 'No Mint event within timeout, dropping V3 opportunity');
        // closes-finding: AUD-BUY-017
        fixedBug(ctx, 'AUD-BUY-017', {
            claim: 'v3-alpha-drop-block-zero',
            correct: { droppedWaitingForMint: false, reachedHoneypotGate: true },
            actual: { droppedWaitingForMint, reachedHoneypotGate: checkV3Calls(sc) > 0 },
        });
        expect(sc.node.submitted).toHaveLength(0);
        // The routing outcome the listener saw for it.
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'telegram.routing.outcome')
                .map((l) => l.obj?.outcome),
        ).toEqual(['routed']);
    });

    it('a V3 alpha drop whose pool is below the V3 liquidity gate is skipped (alpha.v3.liquidity-low) before the handler, and stays retryable', async () => {
        const sc = await existingV3Pool();
        // The pool can no longer quote the threshold-size input: the V3 gate refuses it.
        sc.node.setRead(sc.dex.quoterAddress, 'quoteExactInputSingle((address,address,uint256,uint24,uint160))', REVERT_EMPTY);
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
        await stepUntil(deliverTelegramMessage({ text: `alpha ${sc.token}`, senderId: SENDER, chatId: '-1009876543210' }));
        await stepFor(60_000);

        const low = recordedLogs().filter((l) => l.obj?.op === 'alpha.v3.liquidity-low');
        expect(low).toHaveLength(1);
        expect(must(low[0], 'low[0]').obj).toMatchObject({
            token: sc.token.toLowerCase(),
            pool: sc.pair,
            feeTier: sc.feeTier,
            reason: expect.any(String) as unknown,
        });
        expect(recordedLogs().some((l) => l.msg === 'New V3 pool detected')).toBe(false);
        expect(checkV3Calls(sc)).toBe(0);
        expect(
            recordedLogs()
                .filter((l) => l.obj?.op === 'telegram.routing.outcome')
                .map((l) => l.obj?.outcome),
        ).toEqual(['no-pair']);
        expect(sc.node.submitted).toHaveLength(0);
    });
});
