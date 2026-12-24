// test/realpath/triage/AUD-TX-034.test.ts
// Phase 24 plan 24-24 Task 4 (D-120): AUD-TX-034 (24-REVIEW.md WR-23, S2).
//
// The finding: src/utils/provider.ts ChainWsOwner settles a reconnect attempt's outcome when its
// socket emits 'open', but #finishAttempt runs only once the owner's serialized queue reaches it. If
// the socket closes in between, its close handler sees an opened socket and calls #onDown, which
// returns at once because the reconnect loop is still marked running, and invalidates nothing.
// #finishAttempt then finds the same generation and provider, marks the owner up, re-attaches every
// subscriber onto the closed socket and emits 'reconnected'. No reconnect loop is running: the chain
// stays on a dead socket with isUp() true (anti-rug health reads connected) until a restart.
//
// How (the reviewer's case, on the real mechanism): the real DEX listener on the bot's real
// WebSocket owner. The fake node closes the socket from its side (dropSocket, 1006); the reconnect
// attempt's handshake is held (hangSocketOpens) until another change is queued in the owner (through
// its own serialize, standing in for any slow queued change: a register, a pause), then the handshake
// completes ('open', the attempt's outcome) and the node closes that socket at once, while the
// owner's queue is still busy. Then the queue is released and 30 s of fake time pass.
//   Correct:  the owner is up on an open socket (the closed attempt counted as failed and the loop
//             opened a new one).
//   Observed before the 24-24 fix: the owner reports up with no socket open, and nothing reconnects.
// Since the fix an opened attempt socket that closes during the reconnect invalidates its generation,
// and #finishAttempt counts an 'open' outcome whose socket is not OPEN as failed; the claim below is
// a fixedBug.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { listen, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

describe('AUD-TX-034: a reconnect socket that closes before #finishAttempt leaves the owner up on a dead socket', () => {
    it(
        'attempt-closed-before-finish-counted-up: a reconnect socket that opens and closes while the owner queue is busy leaves isUp() true with no socket open and no reconnect',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const owner = must(sc.ctx.wsOwner, 'sc.ctx.wsOwner');
            expect(owner.isUp()).toBe(true);

            const fromLog = recordedLogs().length;
            const genBefore = owner.generation;
            node.dropSocket();
            node.hangSocketOpens(true);
            await stepUntilTrue(() => owner.reconnecting && owner.generation > genBefore, {
                what: 'the reconnect attempt building its socket',
                maxSteps: 5_000,
            });
            // Another change is queued in the owner while the attempt's handshake is held.
            let releaseBusy!: () => void;
            const busy = owner.serialize(() => new Promise<void>((resolve) => (releaseBusy = resolve)));
            node.hangSocketOpens(false);
            await stepUntilTrue(() => node.openSocketCount === 1, { what: "the attempt's socket opening" });
            await stepFor(200);
            // The node closes the just-opened socket while the owner's queue is still busy.
            node.dropSocket();
            await stepFor(200);
            expect(node.openSocketCount).toBe(0);
            releaseBusy();
            await busy;
            await stepFor(30_000, 50);

            // closes-finding: AUD-TX-034
            fixedBug(ctx, 'AUD-TX-034', {
                claim: 'attempt-closed-before-finish-counted-up',
                correct: { ownerUp: true, openSockets: 1 },
                actual: { ownerUp: owner.isUp(), openSockets: node.openSocketCount },
            });
            expect(opLogged('ws.reconnected', fromLog)).toBe(true);
        },
    );
});
