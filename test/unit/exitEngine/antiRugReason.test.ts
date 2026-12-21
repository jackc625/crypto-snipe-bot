// test/unit/exitEngine/antiRugReason.test.ts
// Phase 19 Plan 19-05 / Task 1a — extend exitEngine.ts `executeFullSell` reason
// union to include 'anti-rug', wire elevated-gas branch reading
// ctx.chain.antiRug.gasMultiplier, and call unsubscribeAntiRug
// (an alias of the anti-rug registry's unregisterAntiRugPosition, plan 25-17) on every full-close path
// per CONTEXT.md D-TERMINATION.
//
// Tests (1-7):
//
//   Test 1: executeFullSell(..., reason='anti-rug', ...) compiles — the union
//           accepts the new variant (verified via source grep + tsc clean).
//   Test 2: When reason='anti-rug', the gas-multiplier branch reads
//           ctx.chain.antiRug.gasMultiplier (default 2.0×) — verified by
//           source-grep for the conditional gasMultiplier derivation.
//   Test 3: When reason='trailing-stop' (existing variant), executeFullSell
//           still uses ctx.chain.gas.multiplier — verified by source-grep that
//           the gasMultiplier conditional preserves the original branch for
//           non-anti-rug reasons.
//   Test 4: On the full-close success path (line 504 area), executeFullSell
//           calls unsubscribeAntiRug(ctx.chain.name, tradeId) once after
//           deleteExitState.run(tradeId).
//   Test 5: On the early-zero-balance branch (line 442-447), executeFullSell
//           ALSO calls unsubscribeAntiRug (zero-balance still closes position).
//   Test 6 (INVERTED — Phase 21.2 / Plan 21.2-07, Finding D): on a failed exit
//           of a STILL-HELD position (re-fetched balanceOf > dust), executeFullSell
//           does NOT call unsubscribeAntiRug and does NOT call deleteExitState —
//           it KEEPS anti-rug + the poll timer and persists exit_failed_held. The
//           PRE-21.2-07 assertion (the error path unsubscribes "per D-TERMINATION")
//           ENCODED THE CAPITAL-SAFETY BUG (it stripped rug protection from a still-
//           held position — the LADYS harm). D-TERMINATION correctly means "tear
//           down when the position CLOSES"; balanceOf is the source of truth.
//   Test 7: The partial-sell path (executePartialSell at line 531+) does NOT
//           call unsubscribeAntiRug — partial sells leave position open and
//           rug risk persists per CONTEXT.md D-TERMINATION explicit phrasing.
//
// Tests 1-3 are source-text assertions because the gas-multiplier threading
// involves the builder closures which would require deep mocking of
// sendTxWithRetry / Contract / ABI to observe; the source-text check is the
// unambiguous structural assertion and the integration path is covered by
// the existing exit-engine integration tests.
//
// Tests 4-7 are mock-based runtime assertions of unsubscribeAntiRug call
// sites.

import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ts from 'typescript';
import { REPO_ROOT } from '../../helpers/sourceGraph.ts';
import { initForTest } from '../../rails/initSetup.ts';

// -----------------------------------------------------------------------------
// Mocks: db, logger, notifier, txManager, receiptDecoder, exitManager, detector
// -----------------------------------------------------------------------------

const insertTradeRun = vi.fn();
const updateTradeStatusRun = vi.fn();
const deleteExitStateRun = vi.fn();
// Phase 21.2 / Plan 21.2-07 (Finding D): the balance-truth catch persists
// exit_failed_held via markExitFailedHeld INSTEAD of deleteExitState on a still-
// held failure. getExitState is now consulted for the dust threshold's
// original_token_amount + the re-read exit_failure_count, so it returns a
// controllable row (the inverted Test 6 dials a large original so a held balance
// reads as > dust).
const markExitFailedHeldRun = vi.fn();
let exitStateRow: Record<string, unknown> | undefined = undefined;
function setExitStateRow(row: Record<string, unknown> | undefined) {
    exitStateRow = row;
}

// Plan 24-12 Task 12 (AUD-EXIT-009, OD-54, D-04, D-05): the exit approvals and the public fallback sell settle
// through the bounded settle helper; this file's stub sends are modelled by their stub wait(), exactly what
// the old `await tx.wait()` read (test/helpers/exitSettleStub.ts). Every other settle is the real helper.
vi.mock('../../../src/submission/txSettle.ts', async () => {
    const actual = await vi.importActual<typeof import('../../../src/submission/txSettle.ts')>('../../../src/submission/txSettle.ts');
    const { exitSettleStub } = await import('../../helpers/exitSettleStub.ts');
    return { ...actual, settleUnderLock: exitSettleStub(actual.settleUnderLock as unknown as (...a: unknown[]) => Promise<unknown>) };
});

vi.mock('../../../src/infra/db/index.ts', () => ({
    db: {},
    insertTrade: { run: insertTradeRun },
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the exit attempt statements (schema 15); a landed sell's row goes through insertTrade.
    insertExitAttempt: vi.fn(() => 1),
    appendExitAttemptHash: vi.fn(),
    resolveExitAttempt: vi.fn(() => true),
    markExitAttemptReorgedOut: vi.fn(() => true),
    getExitAttempt: vi.fn(() => undefined),
    selectUnresolvedExitAttempts: vi.fn(() => []),
    hasUnresolvedExitAttempt: vi.fn(() => false),
    // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): the anti-rug circuit breaker state (schema 16).
    recordBreakerTrip: vi.fn(),
    updateBreakerTripEvents: vi.fn(),
    recordBreakerReset: vi.fn(() => true),
    selectTrippedBreakers: vi.fn(() => []),
    getBreakerRow: vi.fn(() => undefined),
    selectOtherExitAttemptsOnChain: vi.fn(() => []),
    parseExitAttemptHashes: vi.fn(() => []),
    runInTransaction: vi.fn((fn: () => unknown) => fn()),
    recordLandedExitSell: vi.fn((_id: number | null, row: unknown, also?: (rowId: number, inserted: boolean) => void) => {
        const r = (insertTradeRun as (r: unknown) => unknown)(row) as { lastInsertRowid?: number | bigint } | undefined;
        const rowId = Number(r?.lastInsertRowid ?? 1);
        also?.(rowId, true);
        return { rowId, inserted: true };
    }),
    updateTradeStatus: { run: updateTradeStatusRun },
    upsertExitState: { run: vi.fn() },
    rebaselineExitState: { run: vi.fn() }, // plan 24-17 Task 3 (D-30): the legacy-row re-baseline statement
    getExitState: { get: () => exitStateRow },
    deleteExitState: { run: deleteExitStateRun },
    markExitFailedHeld: { run: markExitFailedHeldRun },
    // Plan 24-27 (AUD-EXIT-036, AUD-EXIT-043): the db statements the exit engine added.
    resetExitFailures: { run: vi.fn() },
    deleteClosedTradeExitStates: vi.fn(() => []),
    getTradeIdForPendingToken: { get: vi.fn() },
}));

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
            fatal: vi.fn(),
        }),
    },
}));

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. Its mock here also kept the boot's settings
// validation from running; the validation module is mocked instead, so that still holds.
vi.mock('../../../src/config/requiredEnv.ts', () => ({ validateEnvVars: () => {} }));

const clearAllTimersForTokenMock = vi.fn();
const tryAcquireSellLockMock = vi.fn();
const releaseSellLockMock = vi.fn();
// Phase 21.2-07: hasExitMonitorTimer gates the re-arm decision; registerExitMonitor
// is the observable effect of a re-arm (resumeExitMonitor re-creates the interval).
const hasExitMonitorTimerMock = vi.fn();
const registerExitMonitorMock = vi.fn();
vi.mock('../../../src/infra/concurrency/exitManager.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): the same-token anti-rug upgrade (no routine exit to upgrade here).
    requestAntiRugUpgrade: () => null,
    markAntiRugAttempt: () => {},
    tryAcquireSellLock: tryAcquireSellLockMock,
    releaseSellLock: releaseSellLockMock,
    clearAllTimersForToken: clearAllTimersForTokenMock,
    registerExitMonitor: registerExitMonitorMock,
    hasExitMonitorTimer: hasExitMonitorTimerMock,
    tryEnqueuePosition: vi.fn().mockReturnValue(true),
    releasePositionQueue: vi.fn(),
}));

// Phase 21.2-07: the still-held keep-monitoring path re-arms via resumeExitMonitor,
// which (for a row present) only re-creates the interval; the nonce authority +
// reconciliation are mocked so any code path that touches them stays in-process.
const withNonceLockMock = vi.fn(async (_chain: string, _addr: string, op: () => Promise<unknown>) => op());
vi.mock('../../../src/infra/concurrency/nonceAuthority.ts', () => ({
    // Phase 24 plan 24-05 (AUD-EXIT-014): every exit run creates a nonce-lock ticket.
    createNonceLockTicket: () => ({ promoted: false, promote: () => {}, finish: () => {} }),
    // Plan 24-12 Task 10 (D-57): every exit acquisition body reads its takeover grant through the lock
    // scope first; this mocked lock has no scope, so there is no grant (the path these cases test).
    currentNonceLockScope: () => null,
    withNonceLock: withNonceLockMock,
}));
vi.mock('../../../src/submission/mev/reconciliation.ts', () => ({
    reconcileInclusion: vi.fn().mockResolvedValue({ outcome: 'not-landed', hash: null }),
    buildReconcileConfig: vi.fn().mockReturnValue({ confirmWindowMs: 1000, pollMs: 100 }),
}));

const sendCtxAlertMock = vi.fn();
vi.mock('../../../src/infra/notifier.ts', () => ({
    sendCtxAlert: sendCtxAlertMock,
}));

const sendTxWithRetryMock = vi.fn();
// Phase 21.2 / Plan 21.2-06: executeFullSell's private leg now routes through
// escalatePrivateSell (the Finding A inclusion ladder). Default LANDED so these
// Phase 19 reason-union / cleanup tests keep their original success semantics.
const escalatePrivateSellMock = vi.fn();
vi.mock('../../../src/submission/txManager.ts', () => ({
    sendTxWithRetry: sendTxWithRetryMock,
    escalatePrivateSell: escalatePrivateSellMock,
}));

const decodeReceiptMock = vi.fn();
vi.mock('../../../src/submission/receiptDecoder.ts', () => ({
    decodeReceipt: decodeReceiptMock,
}));

// registry mock: unregisterAntiRugPosition is the symbol called from
// exitEngine via the `unregisterAntiRugPosition as unsubscribeAntiRug`
// import rename (from src/anti-rug/registry since plan 25-17). We mock the actual export name.
const unregisterAntiRugPositionMock = vi.fn();
vi.mock('../../../src/anti-rug/registry.ts', () => ({
    unregisterAntiRugPosition: unregisterAntiRugPositionMock,
}));

// Mock ethers Contract to short-circuit the on-chain calls inside
// executeFullSell. We need balanceOf to be controllable and allowance/
// approve to no-op so the tests stay in pure-process land.
//
// Use a `function` constructor so `new Contract(...)` works — vi.fn()-based
// implementations are not callable as constructors per vitest's spy
// implementation.
let mockBalance: bigint = 1_000n;
function setMockBalance(b: bigint) {
    mockBalance = b;
}
vi.mock('ethers', async () => {
    const actual = await vi.importActual<typeof import('ethers')>('ethers');
    function MockContract(this: {
        balanceOf: () => Promise<bigint>;
        decimals: () => Promise<bigint>;
        allowance: () => Promise<bigint>;
        approve: () => Promise<{ wait: () => Promise<null> }>;
        getAmountsOut: (amountIn: bigint) => Promise<bigint[]>;
        interface: { encodeFunctionData: () => string };
    }) {
        this.balanceOf = () => Promise.resolve(mockBalance);
        // Plan 24-16 (AUD-EXIT-001, D-28): the router's quote of the amount sold, which a routine sell's floor needs.
        this.getAmountsOut = (amountIn: bigint) => Promise.resolve([amountIn, 1_000_000_000_000_000n]);
        // Phase 24 plan 24-09 Task 5 (AUD-EXIT-022, OD-46, D-22): the dust check reads the token's
        // decimals; a real 18-decimal token answers 18 (its floor, 1e14 raw units, is below every
        // threshold this file relies on).
        this.decimals = () => Promise.resolve(18n);
        // Plan 24-16 Task 4 (AUD-EXIT-004): a sufficient allowance, so no exit-time approval is sent (these
        // cases are not about approvals; a short allowance now goes through the private approval path).
        this.allowance = () => Promise.resolve(2n ** 256n - 1n);
        this.approve = () => Promise.resolve({ wait: () => Promise.resolve(null) });
        this.interface = {
            encodeFunctionData: () => '0xdeadbeef',
        };
    }
    return {
        ...actual,
        Contract: MockContract,
    };
});

// -----------------------------------------------------------------------------
// Test fixtures
// -----------------------------------------------------------------------------

function buildCtx(opts: { liveExecute?: boolean; gasMultiplier?: number } = {}) {
    return {
        chain: {
            name: 'eth',
            displayName: '[ETH]',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            // Phase 21.2-07: the still-held re-arm path calls resumeExitMonitor,
            // which reads ctx.chain.snipeAmount as the buy-amount baseline
            // (parseEther) — mirror the startup resume convention (bot.ts:1289).
            snipeAmount: '0.01',
            gas: {
                multiplier: 1.2,
                maxGasLimit: 500_000n,
            },
            // Plan 24-16 (AUD-EXIT-001, D-28): the buy gate's maximum sell tax, which a routine V2 sell floor assumes for a position with no measured tax.
            honeypotChecker: { maxSellTaxBps: 1000 },
            antiRug: {
                liveExecute: opts.liveExecute ?? true,
                gasMultiplier: opts.gasMultiplier ?? 2.0,
            },
        },
        wallet: {
            address: '0x1111111111111111111111111111111111111111',
        },
        httpProvider: {},
        log: {
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
        },
    } as unknown as Parameters<typeof import('../../../src/exit/exitEngine.ts').executeFullSell>[0];
}

const V2_DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

beforeEach(() => {
    insertTradeRun.mockReset();
    updateTradeStatusRun.mockReset();
    deleteExitStateRun.mockReset();
    markExitFailedHeldRun.mockReset();
    clearAllTimersForTokenMock.mockReset();
    tryAcquireSellLockMock.mockReset().mockReturnValue(true);
    releaseSellLockMock.mockReset();
    registerExitMonitorMock.mockReset();
    // Default: the poll timer is still armed (a failed ROUTINE exit never cleared
    // it). The inverted Test 6 flips this to false to observe the anti-rug re-arm.
    hasExitMonitorTimerMock.mockReset().mockReturnValue(true);
    sendCtxAlertMock.mockReset();
    sendTxWithRetryMock.mockReset().mockResolvedValue('0xtxhash');
    // Default: the private leg LANDS (inclusion ladder happy path) so the
    // success / zero-balance cleanup assertions are unchanged from Phase 19.
    escalatePrivateSellMock.mockReset().mockResolvedValue({ landed: true, txHash: '0xtxhash' });
    decodeReceiptMock.mockReset().mockResolvedValue({
        amountOut: '1000000000',
        gasCost: '0',
        blockNumber: 18_000_000,
    });
    unregisterAntiRugPositionMock.mockReset();
    // Default: no exit_state row → dust threshold falls to its absolute floor, so
    // the default 1_000n mockBalance reads as a genuine close on the success path
    // (Tests 4/5 unchanged). Tests that exercise the still-held branch set a row.
    setExitStateRow(undefined);
    setMockBalance(1_000n);
});

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// Test 1 helper (plan 23-30, CHAR-06): a real type-checker query, not a text match.
// tsconfig.json includes only src/ and excludes tests, so a
// compile-time assertion written inside this file would never be type-checked.
// Instead: walk a source root for the one file declaring the exported function
// executeFullSell, build a ts.createProgram for it with the repo's compiler
// options, and read the string-literal members of its `reason` parameter's type.
// -----------------------------------------------------------------------------

const REQUIRED_REASONS = ['anti-rug', 'trailing-stop', 'stop-loss', 'urgency-market-sell'] as const;
type ExitReason = 'trailing-stop' | 'stop-loss' | 'urgency-market-sell' | 'anti-rug';

function walkTs(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkTs(full, out);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(full);
    }
    return out;
}

function exportedFunction(sf: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
    return sf.statements.find(
        (s): s is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(s) && s.name?.text === name && (ts.getCombinedModifierFlags(s) & ts.ModifierFlags.Export) !== 0,
    );
}

function repoCompilerOptions(): ts.CompilerOptions {
    const read = ts.readConfigFile(path.join(REPO_ROOT, 'tsconfig.json'), ts.sys.readFile);
    if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
    return { ...ts.parseJsonConfigFileContent(read.config, ts.sys, REPO_ROOT).options, noEmit: true };
}

/** The string-literal members of executeFullSell's `reason` type, found under `root` by symbol. */
function reasonLiteralMembers(root: string): { files: string[]; members: string[] } {
    const files = walkTs(root).filter((file) => {
        const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
        return exportedFunction(sf, 'executeFullSell') !== undefined;
    });
    if (files.length !== 1) return { files, members: [] };
    const program = ts.createProgram([files[0]], repoCompilerOptions());
    const checker = program.getTypeChecker();
    const sf = program.getSourceFile(files[0]);
    const fn = sf && exportedFunction(sf, 'executeFullSell');
    const param = fn?.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === 'reason');
    if (!param) return { files, members: [] };
    const type = checker.getTypeAtLocation(param.name);
    const parts = type.isUnion() ? type.types : [type];
    const members = parts.filter((t): t is ts.StringLiteralType => t.isStringLiteral()).map((t) => t.value);
    return { files, members };
}

/** For each run, the final argument the real executeFullSell passes to the private escalation. */
async function escalationMultipliers(runs: { reason: ExitReason; gasMultiplier: number }[]): Promise<unknown[]> {
    const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
    await initForTest();
    const finals: unknown[] = [];
    for (const [i, run] of runs.entries()) {
        escalatePrivateSellMock.mockClear();
        const ctx = buildCtx({ gasMultiplier: run.gasMultiplier });
        const result = await executeFullSell(
            ctx,
            V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
            `0xToken0000000000000000000000000000000G${String(i).padStart(2, '0')}`,
            null,
            run.reason,
            { kind: 'trade', tradeId: 70 + i },
            `gas multiplier run ${run.reason}`,
        );
        expect(result).toBe(true);
        expect(escalatePrivateSellMock).toHaveBeenCalledTimes(1);
        finals.push(escalatePrivateSellMock.mock.calls[0][3]);
    }
    return finals;
}

describe('Phase 19 — executeFullSell reason union + elevated-gas branch + unsubscribeAntiRug cleanup', () => {
    // The first import of the exit engine runs here, against hookTimeout, not
    // inside the first test's body (deferred-items.md, cold imports).
    beforeAll(async () => {
        await import('../../../src/exit/exitEngine.ts');
        await initForTest();
    });

    // The describe title still says "source assertions": test-identity honours a
    // rename of a test's own title only (deferred-items.md, plan 23-18). Since plan
    // 23-30 these tests read no source text: Test 1 queries the type checker and
    // Tests 2-3b drive the real executeFullSell through this file's mocks.
    describe('Reason union + gas-multiplier source assertions (Tests 1-3)', () => {
        // 60 s: builds a TypeScript program over src/; the unit default is 5 s.
        it("Test 1: the reason parameter type includes 'anti-rug'", { timeout: 60_000 }, () => {
            // The query can fail: a temp-directory source whose union omits
            // 'anti-rug' is reported as missing it (not as a missing symbol).
            const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-23-30-reason-'));
            try {
                fs.mkdirSync(path.join(tmp, 'nested'));
                fs.writeFileSync(
                    path.join(tmp, 'nested', 'engine.ts'),
                    "export async function executeFullSell(reason: 'trailing-stop' | 'stop-loss' | 'urgency-market-sell'): Promise<boolean> {\n    return reason.length > 0;\n}\n",
                );
                fs.writeFileSync(path.join(tmp, 'other.ts'), 'export const unrelated = 1;\n');
                const omitted = reasonLiteralMembers(tmp);
                expect(omitted.files).toHaveLength(1);
                expect([...omitted.members].sort()).toEqual(['stop-loss', 'trailing-stop', 'urgency-market-sell']);
                expect(REQUIRED_REASONS.filter((r) => !omitted.members.includes(r))).toEqual(['anti-rug']);
            } finally {
                fs.rmSync(tmp, { recursive: true, force: true });
            }

            // The real source: exactly one file under src/ declares it.
            const real = reasonLiteralMembers(path.join(REPO_ROOT, 'src'));
            expect(real.files).toHaveLength(1);
            expect(REQUIRED_REASONS.filter((r) => !real.members.includes(r))).toEqual([]);
        });

        it("Test 2: when reason='anti-rug', gasMultiplier is derived from ctx.chain.antiRug.gasMultiplier", async () => {
            // Two different anti-rug multipliers; the chain's routine gas.multiplier
            // (1.2 in buildCtx) must not be what arrives.
            const finals = await escalationMultipliers([
                { reason: 'anti-rug', gasMultiplier: 2.0 },
                { reason: 'anti-rug', gasMultiplier: 3.5 },
            ]);
            expect(finals).toEqual([2.0, 3.5]);
        });

        it("Test 3: when reason !== 'anti-rug', gasMultiplier is undefined (raw feeData; prior behavior preserved)", async () => {
            const finals = await escalationMultipliers([
                { reason: 'trailing-stop', gasMultiplier: 3.5 },
                { reason: 'stop-loss', gasMultiplier: 3.5 },
                { reason: 'urgency-market-sell', gasMultiplier: 3.5 },
            ]);
            expect(finals).toEqual([undefined, undefined, undefined]);
        });

        it('Test 3b: gasMultiplier is threaded into the private escalation (Gap-1 closure + Finding A)', async () => {
            // Phase 21.2-06: the private leg is escalatePrivateSell(txBuilder, ctx,
            // attempts, gasMultiplier); the multiplier is its final positional arg
            // (the pre-Gap-1 code discarded it with `void gasMultiplier`).
            const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();
            const ctx = buildCtx({ gasMultiplier: 3.5 });
            const result = await executeFullSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
                '0xToken000000000000000000000000000000003B',
                null,
                'anti-rug',
                { kind: 'trade', tradeId: 79 },
                'gas multiplier threading',
            );
            expect(result).toBe(true);
            expect(escalatePrivateSellMock).toHaveBeenCalledTimes(1);
            const call = escalatePrivateSellMock.mock.calls[0];
            // Phase 24 plan 24-05 (AUD-TX-012, D-04): a fifth argument, the sell's reorg repair
            // (onFinality), follows the multiplier. AUD-EXIT-014 (OD-45, D-03): a sixth, the upgrade
            // hook, which an anti-rug exit never gets (it cannot be upgraded). Plan 24-12 (AUD-TX-010,
            // OD-55, D-17): a seventh, the sell's leg, 'antirug-sell' for an anti-rug exit. Plan 24-12
            // Task 10 (D-57): an eighth, the takeover input, unset with no takeover grant (this exit was
            // not lent a settling nonce). Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): a ninth, the
            // exit's onSigned hook (its per-attempt signedAny flag), always passed.
            expect(call).toHaveLength(9);
            expect(call[5]).toBeUndefined();
            expect(call[6]).toBe('antirug-sell');
            expect(call[7]).toBeUndefined();
            expect(typeof call[8]).toBe('function');
            expect(typeof call[0]).toBe('function');
            expect(call[1]).toBe(ctx);
            expect(typeof call[2]).toBe('number');
            expect(call[3]).toBe(3.5);
            expect(typeof call[4]).toBe('function');
        });
    });

    describe('unsubscribeAntiRug call sites (Tests 4-7)', () => {
        it('Test 4: full-close success path calls unsubscribeAntiRug at once and deletes exit_state only when the sell is final', async () => {
            const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();

            const ctx = buildCtx();
            const result = await executeFullSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
                '0xToken00000000000000000000000000000000T01',
                null,
                'anti-rug',
                { kind: 'trade', tradeId: 42 },
                'LP removed 80% by 0xdEaD; 90% sell-sim slippage',
            );

            expect(result).toBe(true);
            expect(unregisterAntiRugPositionMock).toHaveBeenCalledWith('eth', { kind: 'trade', tradeId: 42 });
            // Phase 24 plan 24-05 (AUD-EXIT-020, OD-42, D-36): the exit_state row is deleted only once
            // the sell is final at the confirmation depth. The private leg's finality handler is the
            // fifth argument of escalatePrivateSell; until it reports 'final', nothing is deleted.
            expect(deleteExitStateRun).not.toHaveBeenCalled();
            const onFinality = escalatePrivateSellMock.mock.calls[0][4] as (o: { kind: 'final' }, info: unknown) => Promise<void>;
            await onFinality({ kind: 'final' }, { hash: '0xtxhash', submittedNonce: 7, blockNumber: 1, blockHash: '0x01', lastTargetBlock: null });
            expect(deleteExitStateRun).toHaveBeenCalledWith(42);
            // unsubscribe is called BEFORE the final deleteExitState — assert call order
            const deleteOrder = deleteExitStateRun.mock.invocationCallOrder[0];
            const unsubscribeOrder = unregisterAntiRugPositionMock.mock.invocationCallOrder[0];
            expect(unsubscribeOrder).toBeLessThan(deleteOrder);
        });

        it('Test 5: zero-balance branch ALSO calls unsubscribeAntiRug', async () => {
            const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();

            // Force balanceOf to return 0n by flipping the shared mockBalance
            // variable consumed by the MockContract constructor in vi.mock above.
            setMockBalance(0n);

            const ctx = buildCtx();
            const result = await executeFullSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
                '0xToken00000000000000000000000000000000T02',
                null,
                'anti-rug',
                { kind: 'trade', tradeId: 43 },
                'Zero balance test',
            );

            // Restore for other tests.
            setMockBalance(1_000n);

            // The zero-balance branch returns true and cleans up
            expect(result).toBe(true);
            expect(deleteExitStateRun).toHaveBeenCalledWith(43);
            expect(unregisterAntiRugPositionMock).toHaveBeenCalledWith('eth', { kind: 'trade', tradeId: 43 });
        });

        it('Test 6 (INVERTED — Finding D): a failed exit on a STILL-HELD position KEEPS anti-rug + the poll timer + persists exit_failed_held (does NOT unsubscribe / deleteExitState)', async () => {
            const { executeFullSell, _resetRoutinePauseForTesting } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();
            _resetRoutinePauseForTesting();

            // Force the private escalation to throw → executeFullSell takes the
            // catch branch. The CATCH now re-fetches balanceOf and gates teardown
            // on it (21.2-07 balance-truth). Configure the position as STILL HELD:
            //   * a large original_token_amount so the dust threshold is large…
            //   * …but a balanceOf WAY above dust (the LADYS evidence amount).
            escalatePrivateSellMock.mockReset().mockRejectedValueOnce(new Error('tx revert'));
            setExitStateRow({
                trade_id: 44,
                entry_price: 1,
                probe_amount_raw: '10000000000000000', // plan 24-17 Task 3 (D-30): the stored probe (1e16) and decimals (16) price as the mocked quote
                token_decimals: 16,
                high_water_mark: 1,
                trailing_activated: 0,
                partial_tiers_completed: '[]',
                original_token_amount: '252930777000000000000', // ~252.9 (the LADYS held amount)
                urgency_start_ts: Date.now(),
                volatility_samples: '[1]',
                exit_failure_count: 1,
                exit_status: 'exit_failed_held',
            });
            // balanceOf returns the still-held LADYS amount (>> dust) on BOTH the
            // initial read and the catch re-fetch.
            setMockBalance(252_930_777_000_000_000_000n);
            // The anti-rug live-exit path cleared the poll timer before the sell
            // (exitTrigger.ts:222); simulate that so the re-arm is observable.
            hasExitMonitorTimerMock.mockReturnValue(false);

            const ctx = buildCtx();
            const result = await executeFullSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
                '0xToken00000000000000000000000000000000T03',
                null,
                'anti-rug',
                { kind: 'trade', tradeId: 44 },
                'Still-held failed exit (keep monitoring)',
            );

            // Restore default balance for sibling tests.
            setMockBalance(1_000n);

            expect(result).toBe(false);
            // THE CROWN-JEWEL INVERSION: a failed STILL-HELD exit must NOT strip
            // rug protection and must NOT delete the restart-resume state.
            expect(unregisterAntiRugPositionMock).not.toHaveBeenCalled();
            expect(deleteExitStateRun).not.toHaveBeenCalled();
            // It persists the distinct failed-held lifecycle status instead.
            expect(markExitFailedHeldRun).toHaveBeenCalledWith(44);
            // And it re-arms the routine poll timer (the position keeps being
            // monitored AND retried — BOTH anti-rug + a poll timer present).
            expect(registerExitMonitorMock).toHaveBeenCalled();
        });

        it('Test 7: executePartialSell does NOT call unsubscribeAntiRug', async () => {
            // Partial sells leave the position open (D-TERMINATION). A real
            // SUCCESSFUL partial sell through this file's mocks must record its
            // partial_sell row and leave anti-rug registered (Test 8 covers the
            // failure path).
            const { executePartialSell, VolatilityTracker } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();
            const ctx = buildCtx();
            // Plan 24-27 (AUD-EXIT-040): a partial sell that leaves the wallet at or below dust closes the position,
            // so the wallet here holds a whole-token amount (this file's 1000 raw units of an 18-decimal token are
            // dust: its floor is 10^14 raw units).
            setMockBalance(10n ** 21n);
            const state = {
                tradeId: 70,
                entryPrice: 1,
                highWaterMark: 2,
                trailingActivated: true,
                completedTierIndices: new Set<number>(),
                originalTokenAmount: 10n ** 21n,
                urgencyStartTs: Date.now(),
                volatilityTracker: new VolatilityTracker(),
            };

            const result = await executePartialSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executePartialSell>[1],
                '0xToken00000000000000000000000000000000T07',
                null,
                500n,
                [{ tier: { multiple: 2, percent: 50 }, index: 0 }],
                state,
                2.0,
            );

            expect(result).toBe(true);
            expect(insertTradeRun).toHaveBeenCalledTimes(1);
            expect(insertTradeRun.mock.calls[0][0]).toMatchObject({ action: 'partial_sell', status: 'sold' });
            expect(unregisterAntiRugPositionMock.mock.calls).toEqual([]);
            expect(deleteExitStateRun).not.toHaveBeenCalled();
        });

        it('Test 8 (Finding D verification): a FAILED executePartialSell leaves the position open — no double-sell teardown, anti-rug NOT torn down', async () => {
            // RESEARCH Candidate-Escalation #1: executePartialSell shares the
            // "submit-report may lie" class but is lower-stakes. It must NOT tear
            // down anti-rug on a failure (it leaves the position open for the next
            // cycle). Runtime assertion (complements Test 7's source-text guard).
            const { executePartialSell, VolatilityTracker } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();

            // Force the partial submit to throw → the partial catch (Pitfall 6:
            // does NOT kill the monitor, returns false, leaves the position open).
            sendTxWithRetryMock.mockReset().mockRejectedValueOnce(new Error('partial revert'));

            const ctx = buildCtx();
            const state = {
                tradeId: 60,
                entryPrice: 1,
                highWaterMark: 2,
                trailingActivated: true,
                completedTierIndices: new Set<number>(),
                originalTokenAmount: 1_000n,
                urgencyStartTs: Date.now(),
                volatilityTracker: new VolatilityTracker(),
            };

            const result = await executePartialSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executePartialSell>[1],
                '0xToken00000000000000000000000000000000T08',
                null,
                500n,
                [{ tier: { multiple: 2, percent: 50 }, index: 0 }],
                state,
                2.0,
            );

            expect(result).toBe(false);
            // The position stays OPEN: no teardown of anti-rug, no exit_state delete.
            expect(unregisterAntiRugPositionMock).not.toHaveBeenCalled();
            expect(deleteExitStateRun).not.toHaveBeenCalled();
            // It did not record a 'sold' close (no double-sell / no false success).
            expect(insertTradeRun).not.toHaveBeenCalled();
        });

        it('Test 9 (D-NONCE-AUTHORITY-ALL): the anti-rug-triggered exit submit routes through withNonceLock', async () => {
            // The anti-rug sell flows detector → triggerAntiRugExit → executeFullSell,
            // whose every signing submit (approval + the escalated sell, and the
            // worker drain) is wrapped in withNonceLock(ctx.wallet.address, ...).
            // Assert the authority layer is exercised on a (successful) anti-rug exit.
            const { executeFullSell } = await import('../../../src/exit/exitEngine.ts');
            await initForTest();
            withNonceLockMock.mockClear();

            const ctx = buildCtx();
            const result = await executeFullSell(
                ctx,
                V2_DEX as unknown as Parameters<typeof executeFullSell>[1],
                '0xToken00000000000000000000000000000000T09',
                null,
                'anti-rug',
                { kind: 'trade', tradeId: 61 },
                'nonce-wrapped anti-rug exit',
            );

            expect(result).toBe(true);
            // The approval submit (V2 path) routes through the per-wallet nonce lock.
            expect(withNonceLockMock).toHaveBeenCalled();
            expect(withNonceLockMock.mock.calls[0][0]).toBe(ctx.chain.name);
            expect(withNonceLockMock.mock.calls[0][1]).toBe(ctx.wallet.address);
        });
    });
});
