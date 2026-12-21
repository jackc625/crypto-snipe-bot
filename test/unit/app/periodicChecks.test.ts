// test/unit/app/periodicChecks.test.ts
// Phase 27 plan 27-21 (QUAL-05; AC-33 to AC-35, NAC-9; card OD-80, ruling D-26): the repeating async loops
// skip a tick while their previous tick still runs (the D-33 skip rule), and every await in a guarded tick
// is bounded, so a call that never answers cannot silence its loop for good.
//
// Each case loads a fresh module graph (vi.resetModules), with the loop's outside calls mocked (the MEV
// strategy and the notifier), then installs fake timers: the registry reads the timer globals when it is
// called (27-20), so the loop and the RPC_TIMEOUT_MS bound both run on the fake clock. RPC_TIMEOUT_MS is
// the test env's 15000. The skip line is read from a spy on the bot logger's debug.

import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

const FAKE = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'] as const;
const MEV_HEALTH_INTERVAL_MS = 5 * 60 * 1000;
const RPC_TIMEOUT_MS = 15_000;
/** A little more than ethers' JsonRpcProvider batch window (batchStallTime, 10 ms), after which a request is sent. */
const BATCH_MS = 50;

const healthCheck = vi.fn<() => Promise<boolean>>();
const sendCtxAlert = vi.fn<(ctx: unknown, message: string) => Promise<void>>();

interface FakeCtx {
    chain: { name: string; displayName: string };
    log: { debug: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
}

function fakeCtx(name = 'eth'): FakeCtx {
    return { chain: { name, displayName: `[${name.toUpperCase()}]` }, log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
}

/** The ops of the bot logger's debug lines (the spy's first argument). */
function debugOps(spy: ReturnType<typeof vi.spyOn>): unknown[] {
    return spy.mock.calls.map((c: unknown[]) => (c[0] as { op?: unknown } | undefined)?.op);
}

/** The error lines a context logged with `op`. */
function errorsWithOp(ctx: FakeCtx, op: string): Array<{ err?: unknown }> {
    return ctx.log.error.mock.calls.map((c) => c[0] as { op?: string; err?: unknown }).filter((f) => f?.op === op);
}

async function loadMevHealth(): Promise<{ start: (contexts: FakeCtx[]) => void; debug: ReturnType<typeof vi.spyOn> }> {
    vi.resetModules();
    vi.doMock('../../../src/submission/txManager.ts', () => ({ createMevStrategy: () => ({ healthCheck }) }));
    vi.doMock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert }));
    const mod = await import('../../../src/app/periodicChecks.ts');
    const { log } = await import('../../../src/infra/botLog.ts');
    await initForTest();
    const debug = vi.spyOn(log, 'debug');
    vi.useFakeTimers({ toFake: [...FAKE] });
    sendCtxAlert.mockResolvedValue(undefined);
    return { start: (contexts) => void mod.startMevHealthCheck(contexts as never), debug };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.doUnmock('../../../src/submission/txManager.ts');
    vi.doUnmock('../../../src/infra/notifier.ts');
});

describe('the periodic MEV health check (OD-80, AC-33 to AC-35, NAC-9)', () => {
    it('a tick that comes while the previous check still runs is dropped (not queued, not caught up) and logged at debug with op mev.health.skipped-in-flight', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        // The first check finds the relay down and its alert is still being sent at the next interval.
        const alert = deferred();
        healthCheck.mockResolvedValue(false);
        sendCtxAlert.mockReturnValueOnce(alert.promise);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck, 'the overlapping tick made no second check').toHaveBeenCalledTimes(1);
        expect(debugOps(debug)).toEqual(['mev.health.skipped-in-flight']);

        // The first tick ends; the dropped tick is not run late.
        alert.resolve();
        await vi.advanceTimersByTimeAsync(0);
        expect(healthCheck, 'nothing queued').toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck, 'the next interval checks again').toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual(['mev.health.skipped-in-flight']);
    });

    it('a check that rejects ends its tick (escalated as today) and the next tick checks again', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        healthCheck.mockRejectedValueOnce(new Error('relay down')).mockResolvedValue(true);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(errorsWithOp(ctx, 'mev.health-check.failed')).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual([]);
    });

    it('a check that never answers ends its tick after RPC_TIMEOUT_MS (escalated), and the next tick checks again (NAC-9)', async () => {
        const { start, debug } = await loadMevHealth();
        const ctx = fakeCtx();
        healthCheck.mockReturnValueOnce(new Promise<boolean>(() => {})).mockResolvedValue(true);
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS);
        expect(healthCheck).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS - 1);
        expect(errorsWithOp(ctx, 'mev.health-check.failed'), 'still within the bound').toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1);
        const failed = errorsWithOp(ctx, 'mev.health-check.failed');
        expect(failed).toHaveLength(1);
        expect(String((failed[0].err as Error | undefined)?.message)).toMatch(/after 15000 ?ms/);

        await vi.advanceTimersByTimeAsync(MEV_HEALTH_INTERVAL_MS - RPC_TIMEOUT_MS);
        expect(healthCheck, 'the next tick ran').toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual([]);
    });
});

// ---- The mid-run wallet check ----
//
// The overlap and rejection cases mock the check (the preflight module's checkWalletBalance, the specifier the
// tick imports). The never-answering case runs the real check on the real HTTP provider the bot builds
// (buildHttpProvider): its request goes through a transport that never answers, so the bound that ends the
// tick is the provider's own RPC_TIMEOUT_MS transport bound (boundedGetUrl). The pause state, the WAL
// checkpoint and the broadcast are mocked (the database is not opened).

const MID_RUN_INTERVAL_MS = 300_000;
const walletCheck = vi.fn<(chain: unknown) => Promise<{ passed: boolean; reason?: string }>>();
const pauseGet = vi.fn<() => { paused: number }>();
const pauseRun = vi.fn();
const walCheckpoint = vi.fn();
const broadcastSpy = vi.fn();

interface WalletCtx extends FakeCtx {
    log: FakeCtx['log'] & { fatal: ReturnType<typeof vi.fn> };
    chain: FakeCtx['chain'] & { snipeAmount: string; gasBuffer: string; nativeCurrency: string };
    httpProvider: unknown;
    wallet: { address: string };
}

function walletCtx(httpProvider: unknown = {}): WalletCtx {
    const base = fakeCtx();
    return {
        chain: { ...base.chain, snipeAmount: '0.01', gasBuffer: '0.05', nativeCurrency: 'ETH' },
        log: { ...base.log, fatal: vi.fn() },
        httpProvider,
        wallet: { address: '0x000000000000000000000000000000000000dEaD' },
    };
}

async function loadWalletCheck(opts: { realCheck: boolean }): Promise<{
    start: (contexts: WalletCtx[]) => void;
    debug: ReturnType<typeof vi.spyOn>;
    buildHttpProvider: (url: string, chainId: number) => unknown;
}> {
    vi.resetModules();
    vi.doMock('../../../src/submission/txManager.ts', () => ({ createMevStrategy: () => ({ healthCheck }) }));
    vi.doMock('../../../src/infra/notifier.ts', () => ({ sendCtxAlert }));
    vi.doMock('../../../src/infra/db/index.ts', () => ({
        getPauseState: { get: pauseGet },
        setPauseState: { run: pauseRun },
        forceWalCheckpoint: walCheckpoint,
    }));
    vi.doMock('../../../src/infra/broadcast.ts', () => ({ broadcast: broadcastSpy }));
    if (opts.realCheck) {
        vi.doMock('../../../src/ops/preflight/index.ts', async () => ({
            checkWalletBalance: (await import('../../../src/risk/walletFloor.ts')).checkWalletBalance,
        }));
    } else {
        vi.doMock('../../../src/ops/preflight/index.ts', () => ({ checkWalletBalance: walletCheck }));
    }
    const mod = await import('../../../src/app/periodicChecks.ts');
    const { log } = await import('../../../src/infra/botLog.ts');
    await initForTest();
    const providers = await import('../../../src/infra/providers/index.ts');
    const debug = vi.spyOn(log, 'debug');
    vi.useFakeTimers({ toFake: [...FAKE, 'Date'] });
    sendCtxAlert.mockResolvedValue(undefined);
    pauseGet.mockReturnValue({ paused: 0 });
    return {
        start: (contexts) => void mod.startMidRunWalletCheck(contexts as never, MID_RUN_INTERVAL_MS),
        debug,
        buildHttpProvider: providers.buildHttpProvider,
    };
}

/** A FetchRequest transport that records each request and never answers it; restored after the case. */
const transportCalls: string[] = [];
let restoreTransport: (() => void) | null = null;
async function neverAnsweringTransport(): Promise<void> {
    const { FetchRequest } = await import('ethers');
    const original = new FetchRequest('http://127.0.0.1:1').getUrlFunc;
    transportCalls.length = 0;
    FetchRequest.registerGetUrl((req) => {
        transportCalls.push(String(req.body === null ? '' : new TextDecoder().decode(req.body)));
        return new Promise(() => {});
    });
    restoreTransport = () => FetchRequest.registerGetUrl(original);
}

afterEach(() => {
    restoreTransport?.();
    restoreTransport = null;
    vi.doUnmock('../../../src/infra/db/index.ts');
    vi.doUnmock('../../../src/infra/broadcast.ts');
    vi.doUnmock('../../../src/ops/preflight/index.ts');
});

describe('the mid-run wallet check (OD-80, AC-33 to AC-35, NAC-9)', () => {
    it('a tick that comes while the previous check still runs is dropped and logged at debug with op wallet.midrun.skipped-in-flight', async () => {
        const { start, debug } = await loadWalletCheck({ realCheck: false });
        const ctx = walletCtx();
        let answer!: (r: { passed: boolean }) => void;
        walletCheck.mockReturnValueOnce(new Promise((r) => (answer = r))).mockResolvedValue({ passed: true });
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS);
        expect(walletCheck).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS);
        expect(walletCheck, 'the overlapping tick made no second check').toHaveBeenCalledTimes(1);
        expect(debugOps(debug)).toEqual(['wallet.midrun.skipped-in-flight']);

        answer({ passed: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(walletCheck, 'nothing queued').toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS);
        expect(walletCheck, 'the next interval checks again').toHaveBeenCalledTimes(2);
        expect(pauseRun, 'no pause on a passing check').not.toHaveBeenCalled();
    });

    it('a check that rejects ends its tick (escalated as today) and the next tick checks again', async () => {
        const { start, debug } = await loadWalletCheck({ realCheck: false });
        const ctx = walletCtx();
        walletCheck.mockRejectedValueOnce(new Error('read failed')).mockResolvedValue({ passed: true });
        start([ctx]);

        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS);
        expect(errorsWithOp(ctx, 'wallet.mid-run-check.failed')).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS);
        expect(walletCheck).toHaveBeenCalledTimes(2);
        expect(debugOps(debug)).toEqual([]);
    });

    it("a balance read that never answers ends the tick at RPC_TIMEOUT_MS with today's failed-read pause, and the next tick reads again (NAC-9)", async () => {
        await neverAnsweringTransport();
        const { start, debug, buildHttpProvider } = await loadWalletCheck({ realCheck: true });
        const ctx = walletCtx(buildHttpProvider('http://127.0.0.1:1', 1));
        start([ctx]);

        // The provider sends each request after its 10 ms batch window (ethers' batchStallTime).
        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS + BATCH_MS);
        expect(transportCalls.filter((b) => b.includes('eth_getBalance'))).toHaveLength(1);
        expect(ctx.log.fatal, 'still within the bound').not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
        // Today's outcome of a failed balance read: the check fails closed and the bot pauses, once.
        expect(ctx.log.fatal).toHaveBeenCalledTimes(1);
        expect(String((ctx.log.fatal.mock.calls[0][0] as { reason?: string }).reason)).toMatch(/^wallet balance check threw: /);
        expect(pauseRun).toHaveBeenCalledTimes(1);
        expect(sendCtxAlert).toHaveBeenCalledTimes(1);

        pauseGet.mockReturnValue({ paused: 1 });
        await vi.advanceTimersByTimeAsync(MID_RUN_INTERVAL_MS - RPC_TIMEOUT_MS);
        expect(
            transportCalls.filter((b) => b.includes('eth_getBalance')),
            'the next tick read again',
        ).toHaveLength(2);
        expect(debugOps(debug)).toEqual([]);
    });
});

// ---- The WebSocket health check (D-18) ----
//
// A real chain WebSocket owner on a fake socket: the ws module's WebSocket export is replaced for the case (the
// owner reads that export at each build, src/infra/providers/wsOwner.ts wsModule), so the real ethers provider
// gets a socket that opens on demand and answers no JSON-RPC (no block ever arrives over it). With a 12 s block
// time the health check runs every 36 s. The skip line is read from a spy on the owner's own child logger.

const STALE_MS = 36_000;

class FakeSocket extends EventEmitter {
    static instances: FakeSocket[] = [];
    readyState = 0;
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onclose: ((e: unknown) => void) | null = null;
    readonly url: string;
    constructor(url: string) {
        super();
        this.url = url;
        FakeSocket.instances.push(this);
    }
    open(): void {
        this.readyState = 1;
        this.emit('open');
        this.onopen?.({});
    }
    send(): void {}
    ping(): void {
        queueMicrotask(() => this.emit('pong'));
    }
    terminate(): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.emit('close', 1006);
        this.onclose?.({ code: 1006 });
    }
    close(): void {
        this.terminate();
    }
}

let restoreWs: (() => void) | null = null;

async function loadWsOwner(): Promise<{
    Owner: typeof import('../../../src/infra/providers/wsOwner.ts').ChainWsOwner;
    debug: ReturnType<typeof vi.spyOn>;
    warnOps: () => unknown[];
    buildHttpProvider: (url: string, chainId: number) => { getBlockNumber(): Promise<number> };
}> {
    vi.resetModules();
    const wsModule = createRequire(createRequire(import.meta.filename).resolve('ethers'))('ws') as { WebSocket: unknown };
    const original = wsModule.WebSocket;
    wsModule.WebSocket = FakeSocket;
    restoreWs = () => (wsModule.WebSocket = original);
    FakeSocket.instances = [];
    const { logger } = await import('../../../src/infra/logger.ts');
    const realChild = logger.child.bind(logger);
    let wsLog: { debug: (...a: unknown[]) => void; warn: (...a: unknown[]) => void } | null = null;
    vi.spyOn(logger, 'child').mockImplementation(((bindings: { module?: string }, o?: never) => {
        const c = realChild(bindings, o);
        if (bindings?.module === 'wsOwner') wsLog = c as never;
        return c;
    }) as never);
    const { ChainWsOwner } = await import('../../../src/infra/providers/wsOwner.ts');
    await initForTest();
    const providers = await import('../../../src/infra/providers/index.ts');
    if (wsLog === null) throw new Error('the owner made no wsOwner child logger');
    const owned = wsLog as { debug: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
    const debug = vi.spyOn(owned, 'debug');
    const warn = vi.spyOn(owned, 'warn');
    vi.useFakeTimers({ toFake: [...FAKE, 'Date'] });
    return { Owner: ChainWsOwner, debug, warnOps: () => debugOps(warn), buildHttpProvider: providers.buildHttpProvider as never };
}

afterEach(() => {
    restoreWs?.();
    restoreWs = null;
});

describe('the WebSocket health check (OD-80, D-18, AC-33 to AC-35, NAC-9)', () => {
    it('a check that comes while the previous head read still runs is dropped and logged at debug with op ws.health.skipped-in-flight', async () => {
        const { Owner, debug } = await loadWsOwner();
        let answer!: (head: number) => void;
        const readHead = vi
            .fn<() => Promise<number>>()
            .mockReturnValueOnce(new Promise((r) => (answer = r)))
            .mockResolvedValue(100);
        const owner = new Owner('eth', 'ws://127.0.0.1:1', 1);
        owner.configure({ blockTimeMs: 12_000, readHead });
        owner.create();
        FakeSocket.instances[0].open();

        await vi.advanceTimersByTimeAsync(STALE_MS);
        expect(readHead).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(STALE_MS);
        expect(readHead, 'the overlapping check read no second head').toHaveBeenCalledTimes(1);
        expect(debugOps(debug).filter((op) => op === 'ws.health.skipped-in-flight')).toHaveLength(1);

        answer(100);
        await vi.advanceTimersByTimeAsync(0);
        expect(readHead, 'nothing queued').toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(STALE_MS);
        expect(readHead, 'the next interval checks again').toHaveBeenCalledTimes(2);
        await owner.destroy();
    });

    it('a head read that never answers ends the check at RPC_TIMEOUT_MS and the next check reads again (NAC-9)', async () => {
        await neverAnsweringTransport();
        const { Owner, debug, warnOps, buildHttpProvider } = await loadWsOwner();
        const http = buildHttpProvider('http://127.0.0.1:1', 1);
        const owner = new Owner('eth', 'ws://127.0.0.1:1', 1);
        owner.configure({ blockTimeMs: 12_000, readHead: () => http.getBlockNumber() });
        owner.create();
        FakeSocket.instances[0].open();

        await vi.advanceTimersByTimeAsync(STALE_MS + BATCH_MS);
        expect(transportCalls.filter((b) => b.includes('eth_blockNumber'))).toHaveLength(1);
        expect(
            warnOps().filter((op) => op === 'ws.health.check-failed'),
            'still within the bound',
        ).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
        expect(warnOps().filter((op) => op === 'ws.health.check-failed')).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(STALE_MS - RPC_TIMEOUT_MS);
        expect(
            transportCalls.filter((b) => b.includes('eth_blockNumber')),
            'the next check read again',
        ).toHaveLength(2);
        expect(debugOps(debug).filter((op) => op === 'ws.health.skipped-in-flight')).toEqual([]);
        await owner.destroy();
    });
});
