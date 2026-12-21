// test/realpath/triage/AUD-BUY-056.test.ts
// Phase 24 plan 24-25 Task 6 (D-120): AUD-BUY-056 (24-REVIEW.md IN-07).
//
// The finding: src/telegramListener.ts marks an alpha address processed on a chain whenever
// src/alphaDrop.ts handleAlphaDropForChain returns 'routed', and alphaDrop returns 'routed' whenever the
// buy handler returned. The handler also returns at once without judging the token when the risk gate
// refuses for a transient reason (a cooldown, the open-position cap) or the D-13 claim is held by
// another detection, so the signal is thrown away: the address is never routed on that chain again.
//
// Real path: a real ETH V2 launch is mined with no DEX listener running, so the bot learns of the token
// only from Telegram; the factory maps the token to its pair. A buy was just submitted on the chain (the
// real riskManager.recordSnipe, the stamp the buy path sets), so the real risk gate refuses with
// 'cooldown' (SNIPE_COOLDOWN_MS 30 s here). The real startTelegramListener on the harness's Telegram
// client fake gets a real-shaped message naming the token from an allowlisted sender; then, 40 s later
// (past the risk cooldown and the listener's own 5 s per-address cooldown), the same message again. The
// scenario's HoneypotChecker fails its V2 round trip, so a drop that is judged stops at the honeypot gate
// and buys nothing.
//   - transient-refusal-marked-processed: correct: the second message is routed again and judged (a
//     second routing outcome, a checkV2 call reached the checker). Observed: the address was marked
//     processed by the refused first routing and the second message is dropped.
// Fixed by plan 24-25 Task 6: the buy handlers return 'evaluated' or 'skipped-transient' (a held claim, a
// risk-gate refusal); alphaDrop answers 'routed' only for 'evaluated', and the listener marks only
// 'routed' processed. The claim is a fixedBug call (correct unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult, REVERT_EMPTY } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';

const SENDER = '111222333';
const CHAT = '-1009876543210';

async function send(text: string): Promise<void> {
    await stepUntil(deliverTelegramMessage({ text, senderId: SENDER, chatId: CHAT }));
}

describe('AUD-BUY-056: an alpha address refused for a transient reason is marked processed', () => {
    it('transient-refusal-marked-processed: an alpha drop the risk cooldown refused is never routed again', async (ctx) => {
        const sc = (await createScenario({
            chain: 'eth',
            dexType: 'v2',
            overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: SENDER, TELEGRAM_ALLOWED_CHANNELS: '', SNIPE_COOLDOWN_MS: '30000' },
        })) as Scenario<'v2'>;
        await sc.fireNewPair();
        sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', REVERT_EMPTY);
        const risk = await import('../../../src/risk/riskManager.ts');
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });

        // A buy was just submitted on this chain: the risk cooldown runs for 30 s.
        risk.recordSnipe(sc.ctx.chain.name);
        await send(`alpha ${sc.token}`);
        await stepFor(40_000);
        // Setup fact: the first routing reached the handler and the risk gate refused it with cooldown.
        expect(
            recordedLogs()
                .filter((l) => l.msg === 'Risk check failed, skipping snipe')
                .map((l) => l.obj?.reason),
        ).toEqual(['cooldown']);

        await send(`alpha again ${sc.token}`);
        await stepFor(20_000);
        const outcomes = recordedLogs().filter((l) => l.obj?.op === 'telegram.routing.outcome');
        const reachedHoneypotGate = sc.node.callLog.some((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase());
        expect(sc.node.submitted).toHaveLength(0);

        // closes-finding: AUD-BUY-056
        fixedBug(ctx, 'AUD-BUY-056', {
            claim: 'transient-refusal-marked-processed',
            correct: { routedAgain: true, reachedHoneypotGate: true },
            actual: { routedAgain: outcomes.length === 2, reachedHoneypotGate },
        });
        // The two routings: the refused one stayed retryable, the second was judged.
        expect(outcomes.map((l) => l.obj?.outcome)).toEqual(['skipped-transient', 'routed']);
    });
});
