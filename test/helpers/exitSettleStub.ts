// test/helpers/exitSettleStub.ts
// Plan 24-12 Task 12 (AUD-EXIT-009, OD-54, D-04, D-05): the exit engine no longer awaits an exit public
// transaction's wait() (its approvals and the public fallback sell). Each one settles through the bounded
// settle helper (src/utils/txSettle.ts settleUnderLock, called by exitEngine's settleExitSend with
// opts.what 'exit approval' or 'exit sell'). Unit files that drive the exit engine on stub contracts give
// those sends a stub wait() (an approval's resolves null, a sell's resolves a receipt, or it rejects) and a
// stub chain that never mines anything, the state in which the real helper (correctly, D-05) keeps waiting
// with the lock held. This module models such a send's settle by its stub wait(), exactly what the old
// `await tx.wait()` read: a resolved wait is 'mined' under the send's own hash (a status-0 receipt is
// 'reverted'), and a rejection propagates unchanged, as the old await's did. Every other settle (the
// passthrough strategy's sends) goes to `otherwise`, the file's own handling. The helper itself is proven
// on the real path (test/realpath/txSettle.test.ts, test/realpath/triage/AUD-TX-002.test.ts).

type StubSent = { hash: string; nonce?: number; wait?: () => Promise<unknown> };
type SettleArgs = [StubSent, unknown, unknown, unknown, { what?: string } | undefined];

/** True for the settle of an exit approval or exit sell (exitEngine settleExitSend). */
export function isExitSettle(args: readonly unknown[]): boolean {
    const opts = args[4] as { what?: string } | undefined;
    return typeof opts?.what === 'string' && opts.what.startsWith('exit ');
}

/** The settle outcome the old `await tx.wait()` of a stub exit send stood for. */
export async function settleExitByStubWait(sent: StubSent): Promise<unknown> {
    const receipt = (await sent.wait?.()) as { status?: number | null } | null | undefined;
    if (receipt && receipt.status === 0) return { kind: 'reverted', hash: sent.hash, receipt };
    return { kind: 'mined', hash: sent.hash, receipt: receipt ?? { status: 1 }, replaced: false };
}

/** A settleUnderLock stand-in: exit sends by their stub wait(), every other settle by `otherwise`. */
export function exitSettleStub(otherwise: (...args: unknown[]) => Promise<unknown>): (...args: SettleArgs) => Promise<unknown> {
    return async (...args: SettleArgs) => (isExitSettle(args) ? settleExitByStubWait(args[0]) : otherwise(...args));
}
