// test/realpath/triage/AUD-TX-035.test.ts
// Phase 24 plan 24-24 Task 5 (D-120): AUD-TX-035 (24-REVIEW.md IN-17, S2).
//
// The finding: src/utils/provider.ts ChainWsOwner #backfill gives every backfill subscriber the window
// [last live block + 1, head] once after a reconnect. If a subscriber's backfill throws (only logged,
// ws.backfill.failed), if the head read fails, or if a new drop ends the loop early, that window is
// never read again: the owner records the head as covered and live blocks on the new socket move on,
// so the next reconnect backfills from there. For the DEX listener a launch mined while the socket
// was down is missed with no alert.
//
// How (the reviewer's case, on the real mechanism): the real DEX listener on the bot's real WebSocket
// owner; one block is delivered live. The fake node closes the socket from its side (dropSocket,
// 1006) and the token launches (its PairCreated is mined) while no socket is open. The DEX
// subscriber's reconnect eth_getLogs fails once (FakeNode failNext). Then 65 s of fake time pass
// (two of the owner's 30 s heartbeats) with a block mined every 12 s on the new socket.
//   Correct:  the failed window is read again, so the launch block's PairCreated is replayed.
//   Observed before the 24-24 fix: no DEX backfill window ever covers the launch block.
// Since the fix a window that is not read is owed by its subscriber and read again on the next
// heartbeat (op ws.backfill.retried); the claim below is a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { listen, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-TX-035: a failed DEX backfill window after a reconnect is never read again', () => {
    it(
        'failed-backfill-window-never-retried: a launch mined while the socket is down, whose reconnect backfill eth_getLogs fails once, is never replayed',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const owner = must(sc.ctx.wsOwner, 'sc.ctx.wsOwner');
            node.mine();
            await stepUntilTrue(() => owner.lastLiveBlock === node.head, { what: 'one block delivered live' });

            const fromLog = recordedLogs().length;
            node.dropSocket();
            const { block: launchBlock } = await sc.fireNewPair();
            const fault = node.failNext('eth_getLogs', { times: 1 });
            await stepUntilTrue(() => opLogged('ws.reconnected', fromLog) && opLogged('ws.backfill.failed', fromLog), {
                what: "the reconnect and the DEX subscriber's failed backfill",
                maxSteps: 5_000,
            });
            expect(fault.fired).toBe(1);

            for (let i = 0; i < 5; i++) {
                node.mine();
                await stepFor(13_000, 100);
            }

            const windows = opEntries('dex.backfill.window', fromLog) as Array<{ fromBlock: number; toBlock: number }>;
            // closes-finding: AUD-TX-035
            fixedBug(ctx, 'AUD-TX-035', {
                claim: 'failed-backfill-window-never-retried',
                correct: { launchWindowRead: true },
                actual: { launchWindowRead: windows.some((w) => w.fromBlock <= launchBlock && w.toBlock >= launchBlock) },
            });
            expect(opLogged('ws.backfill.retried', fromLog)).toBe(true);
        },
    );
});
