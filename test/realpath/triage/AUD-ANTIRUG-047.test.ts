// test/realpath/triage/AUD-ANTIRUG-047.test.ts
// Phase 28 plan 28-53 (NAC-7): AUD-ANTIRUG-047 (S2, STRAND). After a WebSocket reconnect the bot reads the blocks it
// missed in chunks and stores the checkpoint after each (src/anti-rug/backfill.ts runBackfill). When the database
// refuses that write, the error leaves the read through lifecycle.ts 'reconnected', which only logs it: unlike a failed
// chain read (backfillFailed), it does not mark the read as failed. The gap stays open, and advanceCheckpointFromLive
// returns on every heartbeat (cp.gap and not cp.failed): the chunks after the first are never read and nobody is told,
// until the next reconnect, registration or restart.
//
// How, on the real path: a held ETH V2 position; the socket drops, 12 empty blocks and a 90 percent liquidity pull are
// mined meanwhile (a chunk is 10 blocks), the socket comes back, and the first checkpoint write is refused by a trigger.
// The database takes writes again and two heartbeats pass.
//   Correct:  the missed blocks are read again and the pull is acted on (the dry-run dispatch), with the
//             [ANTI-RUG BACKFILL FAILED] alert in between.
//   Observed: neither.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { stepFor, stepUntilTrue } from '../harness/world.ts';
import { RUGGER, armed, blocks, mineRugLogs, refuseCheckpointWrites, setPair, v2Burn } from '../modules/anti-rug/antiRugWorld.ts';
import { alertsSince } from '../modules/exit/exitWorld.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

describe('AUD-ANTIRUG-047: a refused checkpoint write after a reconnect ends the read of the missed blocks for good', () => {
    it('missed-blocks-never-read: a pull in the second chunk of the missed blocks is never judged, and no alert is sent', { timeout: 120_000 }, async (ctx) => {
        const a = await armed('v2');
        const { sc } = a;
        const from = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        sc.node.refuseSocketOpens(true);
        sc.node.dropSocket();
        await stepUntilTrue(() => opLogged('antirug.ws.disconnected', from), { what: 'the disconnect' });
        for (let i = 0; i < 12; i++) sc.node.mine({ include: [] });
        setPair(a, 10n);
        await mineRugLogs(sc, [v2Burn(RUGGER.address)]);
        const clear = refuseCheckpointWrites(sc);
        sc.node.refuseSocketOpens(false);
        await stepUntilTrue(() => opLogged('antirug.backfill.failed', from), { what: 'the refused checkpoint write', stepMs: 50, maxSteps: 4_000 });
        expect(opEntries('antirug.backfill.failed', from)).toMatchObject([{ err: 'test: checkpoint write fault' }]);
        clear();
        await stepFor(60_000, 100);
        await blocks(sc, 2);

        knownBug(ctx, 'AUD-ANTIRUG-047', {
            claim: 'missed-blocks-never-read',
            correct: { pullActedOn: true, alerted: true },
            observed: { pullActedOn: false, alerted: false },
            actual: {
                pullActedOn: opEntries('antirug.dry-run.would-have-sold', from).some((e) => e.tradeId === a.tradeId),
                alerted: alertsSince(fromAlert).some((m) => m.includes('[ANTI-RUG BACKFILL FAILED]')),
            },
            expectedPlain: 'The missed blocks are read again on the next heartbeat, the pull is acted on, and an alert names the failed read.',
            actualPlain: 'The rest of the missed blocks is not read until the next reconnect or restart, and no alert is sent.',
        });
    });
});
