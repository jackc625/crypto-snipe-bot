// test/realpath/wiring/inProcessBoot.ts
// Phase 28 plan 28-19 (D-08): the wiring tests' driver. It starts the whole bot in this process on the scenario's
// fake chain (the real startMultiChainBot: preflight, the chain context, the reconciliations and resumes, the DEX
// listeners, the dashboard API on 127.0.0.1 port 0, the real two-stage signal handler), hands the test the signal
// listeners the boot added, and leaves the ending to the test: unlike triage/fixtures/AUD-API-002-restart.ts
// withRealBoot, it neither requires a boot with no position nor sends the signal itself.
//
// The recipe is test/realpath/ordering/boot.test.ts withInProcessBoot (plan 23-24): process.exit is the permitted
// spy (it records the code and returns), and the bound dashboard server is read from Node's
// tracing:net.server.listen diagnostics channel, which observes the listen and mocks nothing. Whatever happens, the
// SIGINT and SIGTERM listeners the boot added are removed, the channel is unsubscribed, the spy restored, and a
// server still listening (only when the test failed before its signal) is closed.

import * as dc from 'node:diagnostics_channel';
import type * as net from 'node:net';
import { expect, vi } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const LISTEN_END = 'tracing:net.server.listen:asyncEnd';
/** Runtime code for a deployed contract (the checker and the allowlist lockers are contracts). */
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
const DEAD = '0x000000000000000000000000000000000000dead';

/**
 * Env overrides the boot needs (set before the graph loads): the dashboard on a free loopback port, and an API key
 * of 16 characters or more (preflight cross-env rule 5; test/.env.test's sentinel is 13).
 */
export const WIRING_BOOT_ENV: Readonly<Record<string, string>> = {
    DASHBOARD_HOST: '127.0.0.1',
    DASHBOARD_PORT: '0',
    DASHBOARD_API_KEY: 'realpath-wiring-boot-key',
};

/** Give the checker and every anti-rug allowlist address contract code, as on mainnet (preflight reads them). */
export function deployWiringContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** The booted bot, as a test body sees it. */
export interface BootedBot {
    /** The SIGINT and SIGTERM listeners the boot added (the real two-stage handler). */
    sigint: () => void;
    sigterm: () => void;
    /** Codes process.exit was called with, in order. */
    exitCalls: unknown[];
    /** The dashboard server the boot bound. */
    server: net.Server;
    /** Log and node-call positions where the boot began. */
    fromLog: number;
    fromCall: number;
}

/** Start the whole bot in process and run `body` on it (see the file header). */
export async function withBootedBot(sc: Scenario, body: (bot: BootedBot) => Promise<void>): Promise<void> {
    const sigintBefore = process.listeners('SIGINT');
    const sigtermBefore = process.listeners('SIGTERM');
    const bound: net.Server[] = [];
    const onEnd = (m: unknown): void => void bound.push((m as { server: net.Server }).server);
    dc.subscribe(LISTEN_END, onEnd);
    const exitCalls: unknown[] = [];
    // process.exit's type returns never; the spy records the code and returns, as a process that is still running.
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null): never => {
        exitCalls.push(code);
        return undefined as never;
    });
    const fromLog = recordedLogs().length;
    const fromCall = sc.node.callLog.length;
    try {
        await stepUntil(sc.graph.bot.startMultiChainBot(), { maxSteps: 20_000 });
        await stepUntilTrue(
            () =>
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.msg === 'Dashboard API server started'),
            { what: "the API server's listen callback" },
        );
        const sigint = process.listeners('SIGINT').filter((l) => !sigintBefore.includes(l));
        const sigterm = process.listeners('SIGTERM').filter((l) => !sigtermBefore.includes(l));
        expect(sigint, 'SIGINT listeners the boot added').toHaveLength(1);
        expect(sigterm, 'SIGTERM listeners the boot added').toHaveLength(1);
        expect(bound, 'servers that started listening during the boot').toHaveLength(1);
        expect(exitCalls, 'process.exit calls during the boot').toEqual([]);
        await body({
            sigint: sigint[0] as () => void,
            sigterm: sigterm[0] as () => void,
            exitCalls,
            server: must(bound[0], 'the dashboard server'),
            fromLog,
            fromCall,
        });
    } finally {
        for (const l of process.listeners('SIGINT').filter((x) => !sigintBefore.includes(x))) process.removeListener('SIGINT', l);
        for (const l of process.listeners('SIGTERM').filter((x) => !sigtermBefore.includes(x))) process.removeListener('SIGTERM', l);
        dc.unsubscribe(LISTEN_END, onEnd);
        exitSpy.mockRestore();
        for (const s of bound) if (s.listening) s.close();
    }
    expect(process.listeners('SIGINT'), 'SIGINT listeners after removing what the boot added').toEqual(sigintBefore);
    expect(process.listeners('SIGTERM'), 'SIGTERM listeners after removing what the boot added').toEqual(sigtermBefore);
}

/**
 * Wait until no eth_subscribe or eth_unsubscribe has reached the node for one virtual second, so a signal never
 * destroys a provider under an in-flight subscription request (ethers would cancel it into an unhandled rejection).
 */
export async function settleSubscriptionTraffic(sc: Scenario, what: string): Promise<void> {
    const traffic = (): number => sc.node.callLog.filter((c) => c.method === 'eth_subscribe' || c.method === 'eth_unsubscribe').length;
    let last = traffic();
    let since = Date.now();
    await stepUntilTrue(
        () => {
            const n = traffic();
            if (n !== last) {
                last = n;
                since = Date.now();
            }
            return Date.now() - since >= 1_000;
        },
        { what: `the subscription traffic settling ${what}` },
    );
}
