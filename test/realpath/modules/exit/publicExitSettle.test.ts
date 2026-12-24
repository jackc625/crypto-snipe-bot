// test/realpath/modules/exit/publicExitSettle.test.ts
// Phase 28 plan 28-52 (TEST-10): how an exit ends when its own public transaction does not do what it was signed for
// (src/exit/sellTx.ts settleExitSend and sendDueTakeover): its nonce is used by another transaction of the wallet, or it
// mines and reverts. Nothing of the exit is assumed: the balance decides, and the position stays held.
//
// Each case runs on Base, a chain with public sends only: a real V3 position of the bot whose exit must approve the router
// first (its approve-at-buy was refused once), with that approval held out of blocks. An approval another position's
// anti-rug exit takes over is triage/AUD-EXIT-039; the settle helper itself is characterization/settleUnderLock.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { REVERT_EMPTY, encodeResult } from '../../harness/chain.ts';
import { stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { exitStatusOf } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { approvalsSubmitted, type DecodedApprove } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { dispatchExit, driveWallet, heldT } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, oneOp, sellsFrom, startSell, walletElsewhere, type RunningSell } from './exitWorld.ts';

const TIMEOUT_MS = 180_000;

interface StuckApproval {
    sc: Scenario<'v3'>;
    tradeId: number;
    exit: RunningSell;
    approval: DecodedApprove;
    fromSubmit: number;
    fromLog: number;
    fromAlert: number;
}

/** A routine exit whose public approval was accepted by the node and is in no block yet. */
async function exitWaitingForItsApproval(): Promise<StuckApproval> {
    const { sc, tradeId } = await heldT('base');
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    const [fromSubmit, fromLog, fromAlert] = [sc.node.submitted.length, recordedLogs().length, recordedAlerts().length];
    const exit = startSell(sc, 'stop-loss', { kind: 'trade', tradeId });
    const sent = (): DecodedApprove | undefined => approvalsSubmitted(sc).find((a) => sc.node.submitted.findIndex((s) => s.hash === a.hash) >= fromSubmit);
    await stepUntilTrue(() => sent() !== undefined, { what: "the exit's approval", maxSteps: 20_000 });
    const approval = must(sent(), 'the approval');
    expect(approval.route).toBe('public');
    return { sc, tradeId, exit, approval, fromSubmit, fromLog, fromAlert };
}

/** The exit ended as a counted failure that kept the position, its one alert naming `cause`; no sell was signed. */
function expectFailedHeld(w: StuckApproval, cause: string): void {
    expect(w.exit.result()).toBe(false);
    expect(oneOp('exit.failed.held', w.fromLog)).toMatchObject({ why: 'exit-error', failureCount: 1 });
    expect(alertsSince(w.fromAlert).filter((m) => m.includes('sell failed:*'))).toEqual([expect.stringContaining(cause)]);
    expect(sellsFrom(w.sc, w.fromSubmit)).toEqual([]);
    expect(exitStatusOf(w.sc, w.tradeId)).toMatchObject({ exit_status: 'exit_failed_held' });
    expect(buyRow(w.sc)?.status).toBe('pending');
}

describe('a public exit transaction whose nonce another transaction of the wallet uses', () => {
    it('the other transaction is found on chain: the exit ends naming it, and the position stays held', { timeout: TIMEOUT_MS }, async () => {
        const w = await exitWaitingForItsApproval();
        const other = await walletElsewhere(w.sc, w.approval.nonce);
        w.sc.node.mine({ include: [other] });
        await driveWallet(w.sc, { forMs: 60_000, held: new Set([w.approval.hash]), until: w.exit.done });
        expect(oneOp('exit.public.nonce-consumed', w.fromLog)).toMatchObject({ nonce: w.approval.nonce, consumedBy: other, signedTxHash: w.approval.hash });
        expectFailedHeld(w, `the nonce was consumed by ${other}`);
    });

    it(
        'the other transaction is further back than the settle reads: the exit ends saying so, and the position stays held',
        { timeout: TIMEOUT_MS },
        async () => {
            const w = await exitWaitingForItsApproval();
            w.sc.node.mine({ include: [await walletElsewhere(w.sc, w.approval.nonce)] });
            for (let i = 0; i < 260; i++) w.sc.node.mine({ include: [] });
            await stepUntilTrue(w.exit.done, { what: 'the exit ending', maxSteps: 20_000 });
            expect(oneOp('exit.public.nonce-consumed', w.fromLog).consumedBy).toBeNull();
            expectFailedHeld(w, 'the nonce was consumed by a transaction the bot could not find');
        },
    );
});

describe('a public exit approval that mines and reverts', () => {
    it('is logged as a reverted approval and ends the exit: no sell is signed over an allowance that was never set', { timeout: TIMEOUT_MS }, async () => {
        const w = await exitWaitingForItsApproval();
        // The token refuses the approval by the time it is mined.
        w.sc.node.setRead(w.sc.token, 'approve(address,uint256)', REVERT_EMPTY);
        w.sc.node.mine({ include: [w.approval.hash] });
        expect(w.sc.node.succeeded(w.approval.hash)).toBe(false);
        w.sc.node.setRead(w.sc.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
        await stepUntilTrue(w.exit.done, { what: 'the exit ending', maxSteps: 20_000 });
        expect(oneOp('exit.approval.reverted', w.fromLog)).toMatchObject({ txHash: w.approval.hash, reason: 'stop-loss' });
        expect(opLogged('exit.fallback.public.reverted', w.fromLog)).toBe(false);
        expectFailedHeld(w, `the exit approval ${w.approval.hash} mined but reverted (status 0)`);
    });
});

describe('an exit upgraded by an anti-rug exit of its token while its approval settles (sendDueTakeover)', () => {
    it(
        "another transaction of the wallet uses the approval's nonce before the takeover signs: the upgraded exit does not go on as if its approval had mined, and the anti-rug exit sells the position",
        { timeout: TIMEOUT_MS },
        async () => {
            const w = await exitWaitingForItsApproval();
            const nonceRead = w.sc.node.hold('eth_getTransactionCount', { after: () => opLogged('tx.takeover.upgraded-exit', w.fromLog) });
            const rug = await dispatchExit(w.sc, w.sc.dex, w.sc.token, w.sc.feeTier, w.tradeId);
            const held = new Set([w.approval.hash]);
            await driveWallet(w.sc, { forMs: 60_000, held, until: () => nonceRead.parkedNow > 0 });
            w.sc.node.mine({ include: [await walletElsewhere(w.sc, w.approval.nonce)] });
            await stepFor(500, 50);
            nonceRead.release();
            await driveWallet(w.sc, { forMs: 5 * 60_000, held, until: () => rug.settled() && w.exit.done() });
            expect(oneOp('tx.takeover.upgraded-exit', w.fromLog)).toMatchObject({ nonce: w.approval.nonce, what: 'approval' });
            expect(opEntries('tx.takeover.signed', w.fromLog)).toEqual([]);
            const failed = oneOp('exit.full.failed', w.fromLog);
            expect((failed.err as Error).message).toBe(
                `the upgraded exit's approval at nonce ${String(w.approval.nonce)} found its nonce consumed by a transaction that is not one of its hashes`,
            );
            expect(w.exit.result()).toBe(false);
            expect(rug.result()).toBe(true);
            expect(sellsFrom(w.sc, w.fromSubmit).filter((s) => w.sc.node.isMined(s.hash))).toHaveLength(1);
            expect(buyRow(w.sc)?.status).toBe('sold');
        },
    );
});
