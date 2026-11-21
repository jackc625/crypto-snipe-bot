// test/realpath/triage/AUD-ANTIRUG-032.test.ts
// Phase 24 plan 24-24 Task 3 (D-120): AUD-ANTIRUG-032 (24-REVIEW.md WR-19, S2).
//
// The finding: src/utils/provider.ts ChainWsOwner documents lastLiveBlock as the highest block a
// connection delivered live (the anti-rug detector uses it as "the OBSERVED head of the socket's
// newHeads stream", the bound its heartbeat advances the processed checkpoint to). But the owner
// also writes HTTP-read heads into it: #backfill sets it to the HTTP head after a reconnect's
// backfill, and #checkStale sets it to the HTTP head when no block was seen yet. A block the new
// socket never delivered (one that landed before its subscriptions were live, or one the HTTP node
// had and the WebSocket node had not yet) is then counted as delivered live.
//
// How (the reviewer's case, on the real mechanism): the real DEX listener (the owner's backfill
// subscriber) on the bot's real WebSocket owner; one block is delivered live. The fake node closes
// the socket from its side (dropSocket, 1006) and three blocks are mined while no socket is open.
// The owner reconnects and runs its backfill over HTTP; no block is mined after the reconnect.
//   Correct:  lastLiveBlock is still the last block a socket delivered.
//   Observed: lastLiveBlock is the HTTP head the backfill read.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world';
import { listen, opLogged } from './fixtures/AUD-EXIT-002-position';

describe('AUD-ANTIRUG-032: the WebSocket owner writes HTTP heads into lastLiveBlock', () => {
    it('reconnect-backfill-head-counted-live: after a drop and reconnect, before any block on the new socket, lastLiveBlock is the HTTP head of the reconnect backfill', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        const owner = sc.ctx.wsOwner!;
        node.mine();
        await stepUntilTrue(() => owner.lastLiveBlock === node.head, { what: 'one block delivered live' });
        const lastSocketBlock = owner.lastLiveBlock;

        const fromLog = recordedLogs().length;
        node.dropSocket();
        for (let i = 0; i < 3; i++) node.mine();
        const httpHead = node.head;
        await stepUntilTrue(() => opLogged('ws.reconnected', fromLog) && opLogged('dex.backfill.window', fromLog), { what: "the reconnect and the owner's backfill", maxSteps: 5_000 });
        await stepFor(1_000);
        expect(node.head).toBe(httpHead);

        knownBug(ctx, 'AUD-ANTIRUG-032', {
            claim: 'reconnect-backfill-head-counted-live',
            correct: { lastLiveBlockAfterReconnect: lastSocketBlock },
            observed: { lastLiveBlockAfterReconnect: httpHead },
            actual: { lastLiveBlockAfterReconnect: owner.lastLiveBlock },
            expectedPlain: 'After the reconnect, lastLiveBlock stays the last block a socket delivered until the new socket delivers one.',
            actualPlain: "After the reconnect, lastLiveBlock is the HTTP head the owner's backfill read, though no socket delivered it.",
        });
    });
});
