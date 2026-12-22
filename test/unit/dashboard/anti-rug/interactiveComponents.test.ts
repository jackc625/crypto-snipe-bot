// @vitest-environment jsdom
// test/unit/dashboard/anti-rug/interactiveComponents.test.ts
// Phase 19 / Plan 19-06 Task 2b — the interactive anti-rug components and their wiring, rendered.
//
// Plan 28-32 (D-20, AUD-TESTU-022): these were source-text checks; they now render each component with
// @testing-library/react, type and click with @testing-library/user-event, and check what the screen shows. Every
// API answer comes from a test HTTP and WebSocket server on 127.0.0.1 (test/helpers/dashboardServer.ts) that the
// components reach through their normal request path.
//
//   CircuitBreakerResetModal (Tests 19-27)
//     - Modal title verbatim per UI-SPEC
//     - N trigger sections with verbatim labels
//     - "I have reviewed this trigger" acknowledge checkboxes
//     - Reset Circuit Breaker confirm-text gate (RESET, case-sensitive)
//     - "Type RESET to confirm" input label
//     - POST /api/anti-rug/circuit-breaker/{chain}/reset endpoint
//     - Inline error rendering on failure
//
//   CircuitBreakerBanner (Tests 28-33)
//     - "ANTI-RUG HALTED ON {CHAIN}" headline
//     - the card-idiom red alert (plan 20-10; it replaced the full-bleed bg-loss strip)
//     - "Click to review and reset" CTA in accent
//     - No dismiss control (banner only hides on successful reset)
//     - Per-chain chip rendering
//
//   AntiRugExitDetailModal (Tests 41-45)
//     - w-[640px] width per UI-SPEC
//     - 3 variants (live / dry-run / pending-confirm)
//     - "Signals fired" section header
//     - "Exit transaction" section header
//     - "View on Etherscan" link
//     - Tx hash click-to-copy with Copied! toast
//     - No confirm button (read-only)
//
//   PositionTable wiring (Tests 52-53)
//     - Anti-Rug column header between Exit Mode and Time Held
//     - AntiRugStateBadge per row
//
//   Overview mounting (Tests 54-56)
//     - CircuitBreakerBanner mounted at top
//     - AntiRugMonitorTile mounted in grid
//     - FrontrunDistributionPanel mounted
//     - GapDetectedBanner mounted per chain

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { CircuitBreakerResetModal } from '../../../../dashboard/src/components/anti-rug/CircuitBreakerResetModal.tsx';
import { CircuitBreakerBanner } from '../../../../dashboard/src/components/anti-rug/CircuitBreakerBanner.tsx';
import { AntiRugExitDetailModal } from '../../../../dashboard/src/components/anti-rug/AntiRugExitDetailModal.tsx';
import { PositionTable } from '../../../../dashboard/src/components/PositionTable.tsx';
import { Overview } from '../../../../dashboard/src/pages/Overview.tsx';
import { WebSocketProvider } from '../../../../dashboard/src/hooks/WebSocketContext.tsx';
import type { CbTrippedPayload, Position, RugSignals, TriggerEvent } from '../../../../dashboard/src/types/api.ts';
import { pointPageAt, startDashboardServer, type DashboardServer } from '../../../helpers/dashboardServer.ts';
import { must } from '../../../helpers/must.ts';

const SIGNALS: RugSignals = {
    lpRemovedPct: 92,
    destination: '0x3333333333333333333333333333333333333333',
    allowlistHit: 'unsafe',
    sellSimSlippagePct: 48,
    v2ReservePctBelow: null,
};

const TRIGGERS: TriggerEvent[] = [1, 2].map((n) => ({
    token: `0x${String(n).repeat(40)}`,
    pair: `0x${String(n + 4).repeat(40)}`,
    signals: SIGNALS,
    outcome: 'dry-run-would-have-sold',
    timestamp: Date.now() - n * 60_000,
    chain: 'eth',
}));

const trip = (chain: string): CbTrippedPayload => ({ chain, triggers: TRIGGERS, windowHours: 1, triggerCount: 2, trippedAt: Date.now() - 600_000 });

let server: DashboardServer;
let restorePage: () => void;

beforeEach(async () => {
    server = await startDashboardServer();
    restorePage = pointPageAt(server.url);
});

afterEach(async () => {
    cleanup();
    restorePage();
    await server.close();
});

const disabled = (el: HTMLElement): boolean => el.hasAttribute('disabled');

// ---------------------------------------------------------------------------
// CircuitBreakerResetModal — highest-stakes interaction
// ---------------------------------------------------------------------------

describe('Phase 19 — CircuitBreakerResetModal', () => {
    const RESET_PATH = '/api/anti-rug/circuit-breaker/eth/reset';

    function renderModal() {
        const onConfirmed = vi.fn();
        const onDismiss = vi.fn();
        render(createElement(CircuitBreakerResetModal, { open: true, chain: 'eth', triggers: TRIGGERS, windowHours: 1, onConfirmed, onDismiss }));
        return { onConfirmed, onDismiss };
    }

    async function acknowledgeAndType(user: UserEvent, text: string): Promise<void> {
        for (const box of screen.getAllByRole('checkbox', { name: 'I have reviewed this trigger' })) await user.click(box);
        await user.type(screen.getByRole('textbox'), text);
    }

    it('Test 19/27: the modal title is the verbatim UI-SPEC string, with one section per trigger', () => {
        renderModal();
        expect(screen.getByRole('heading', { name: 'Review and Reset Anti-Rug Circuit Breaker — ETH' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: /^Trigger 1 of 2 — fired at / })).toBeTruthy();
        expect(screen.getByRole('heading', { name: /^Trigger 2 of 2 — fired at / })).toBeTruthy();
    });

    it('Test 20/21/22/23/24: Reset Circuit Breaker stays disabled until every trigger is acknowledged and "Type RESET to confirm" holds exactly RESET', async () => {
        const user = userEvent.setup();
        renderModal();
        const confirm = screen.getByRole('button', { name: 'Reset Circuit Breaker' });
        const boxes = screen.getAllByRole('checkbox', { name: 'I have reviewed this trigger' });
        expect(boxes).toHaveLength(2);
        expect(disabled(confirm)).toBe(true);
        expect(screen.queryByText('Type RESET to confirm')).toBeNull();

        // One of two acknowledged: still no RESET box.
        await user.click(must(boxes[0], 'the first acknowledge box'));
        expect(screen.queryByText('Type RESET to confirm')).toBeNull();
        expect(disabled(confirm)).toBe(true);
        await user.click(must(boxes[1], 'the second acknowledge box'));
        expect(screen.getByText('Type RESET to confirm')).toBeTruthy();

        // Anything but RESET keeps it disabled; RESET enables it.
        const input = screen.getByRole('textbox');
        for (const wrong of ['reset', 'RESE', 'RESET ']) {
            await user.clear(input);
            await user.type(input, wrong);
            expect(disabled(confirm), `typed ${JSON.stringify(wrong)}`).toBe(true);
            expect(screen.getByText('You must type RESET exactly to proceed.')).toBeTruthy();
        }
        await user.clear(input);
        await user.type(input, 'RESET');
        expect(disabled(confirm)).toBe(false);

        // Un-acknowledging a trigger disables it again.
        await user.click(must(boxes[0], 'the first acknowledge box'));
        expect(disabled(confirm)).toBe(true);
    });

    it('Test 25: the confirmed reset POSTs /api/anti-rug/circuit-breaker/{chain}/reset', async () => {
        server.answer('POST', RESET_PATH, { status: 200, body: { ok: true, chain: 'eth' } });
        const user = userEvent.setup();
        const { onConfirmed } = renderModal();
        await acknowledgeAndType(user, 'RESET');
        await user.click(screen.getByRole('button', { name: 'Reset Circuit Breaker' }));
        await waitFor(() => {
            expect(onConfirmed).toHaveBeenCalledTimes(1);
        });
        expect(server.requests.filter((r) => r.method === 'POST' && r.path === RESET_PATH)).toHaveLength(1);
    });

    it('Test 25b: a failed reset renders the inline "Reset failed" error per UI-SPEC step 7', async () => {
        server.answer('POST', RESET_PATH, { status: 500, body: { error: 'Reset failed: database write refused' } });
        const user = userEvent.setup();
        const { onConfirmed } = renderModal();
        await acknowledgeAndType(user, 'RESET');
        await user.click(screen.getByRole('button', { name: 'Reset Circuit Breaker' }));
        expect(await screen.findByText(/^Reset failed: .*database write refused\. The circuit breaker is still tripped\. Check the bot logs\.$/)).toBeTruthy();
        expect(onConfirmed).not.toHaveBeenCalled();
    });

    it('Test 21c: "Close without resetting" dismisses without a request', async () => {
        const user = userEvent.setup();
        const { onDismiss } = renderModal();
        await user.click(screen.getByRole('button', { name: 'Close without resetting' }));
        expect(onDismiss).toHaveBeenCalledTimes(1);
        expect(server.requests).toHaveLength(0);
    });
});

// ---------------------------------------------------------------------------
// CircuitBreakerBanner
// ---------------------------------------------------------------------------

describe('Phase 19 — CircuitBreakerBanner', () => {
    it('Test 31: the banner headline reads "ANTI-RUG HALTED ON" the chain', () => {
        render(createElement(CircuitBreakerBanner, { trips: { eth: trip('eth') }, onResetClick: vi.fn() }));
        expect(screen.getByRole('heading', { name: 'ANTI-RUG HALTED ON ETH — 2 triggers within 1 h when it tripped' })).toBeTruthy();
    });

    it('Test 29: a card-idiom red alert (plan 20-10), with an AlertOctagon lucide icon', () => {
        const { container } = render(createElement(CircuitBreakerBanner, { trips: { eth: trip('eth') }, onResetClick: vi.fn() }));
        const card = must(container.firstElementChild, 'the banner card');
        for (const cls of ['border-loss', 'border-l-4', 'bg-surface-light', 'rounded-lg']) expect(card.classList.contains(cls), cls).toBe(true);
        expect(card.querySelector('svg.lucide')).not.toBeNull();
    });

    it('Test 32/32b: the CTA is the verbatim "Click to review and reset", in the accent colour', () => {
        render(createElement(CircuitBreakerBanner, { trips: { eth: trip('eth') }, onResetClick: vi.fn() }));
        expect(screen.getByText('Click to review and reset').classList.contains('text-accent')).toBe(true);
    });

    it('Test 30: one ChainBadge chip per tripped chain', () => {
        render(createElement(CircuitBreakerBanner, { trips: { eth: trip('eth'), bsc: trip('bsc') }, onResetClick: vi.fn() }));
        const chips = screen.getAllByRole('button');
        expect(chips.map((b) => b.querySelector('span')?.textContent)).toEqual(['ETH', 'BSC']);
    });

    it('Test 33: no dismiss button — only successful reset hides it', () => {
        render(createElement(CircuitBreakerBanner, { trips: { eth: trip('eth') }, onResetClick: vi.fn() }));
        expect(screen.queryByRole('button', { name: /dismiss/i })).toBeNull();
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['ETHClick to review and reset']);
    });
});

// ---------------------------------------------------------------------------
// AntiRugExitDetailModal
// ---------------------------------------------------------------------------

describe('Phase 19 — AntiRugExitDetailModal', () => {
    const TX = '0x' + 'ab'.repeat(32);
    const base = { open: true, tokenSymbol: 'PEPE', chain: 'eth', signals: SIGNALS, onDismiss: vi.fn() };

    it('Test 41: the shell width is w-[640px] per UI-SPEC', () => {
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'live' }));
        const heading = screen.getByRole('heading', { name: 'Anti-Rug Exit — PEPE on ETH' });
        expect(must(heading.parentElement, 'the modal shell').classList.contains('w-[640px]')).toBe(true);
    });

    it('Test 42/42b/42c: three content variants — live, dry-run (verbatim copy), pending-confirm (verbatim copy)', () => {
        const live = render(createElement(AntiRugExitDetailModal, { ...base, variant: 'live', txHash: TX }));
        expect(screen.getByRole('heading', { name: 'Exit transaction' })).toBeTruthy();
        live.unmount();
        const dryRun = render(createElement(AntiRugExitDetailModal, { ...base, variant: 'dry-run' }));
        expect(screen.getByText(/^Dry-run only — no transaction submitted\./)).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Exit transaction' })).toBeNull();
        dryRun.unmount();
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'pending-confirm', confirmBlocksRemaining: 3 }));
        expect(screen.getByText(/^Exit pending confirmation\. .* after 3 blocks of confirmation delay\.$/)).toBeTruthy();
    });

    it('Test 43: a click on the tx hash copies it to the clipboard and shows the Copied! toast', async () => {
        const user = userEvent.setup();
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'live', txHash: TX }));
        await user.click(screen.getByTitle('Click to copy'));
        expect(await screen.findByText('Copied!')).toBeTruthy();
        expect(await navigator.clipboard.readText()).toBe(TX);
    });

    it('Test 45: the "View on Etherscan" link goes to the explorer URL', () => {
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'live', txHash: TX, explorerUrl: `https://etherscan.io/tx/${TX}` }));
        expect(screen.getByRole('link', { name: 'View on Etherscan' }).getAttribute('href')).toBe(`https://etherscan.io/tx/${TX}`);
    });

    it('Test 44: read-only — Close is the only action, no Reset Circuit Breaker', async () => {
        const onDismiss = vi.fn();
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'dry-run', onDismiss }));
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
        expect(screen.queryByText('Reset Circuit Breaker')).toBeNull();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('renders the "Signals fired" section with the UI-SPEC signal row labels', () => {
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'dry-run' }));
        expect(screen.getByRole('heading', { name: 'Signals fired' })).toBeTruthy();
        for (const label of ['LP removed', 'Destination address', 'Allowlist check', 'Sell-sim slippage']) expect(screen.getByText(label)).toBeTruthy();
        expect(screen.getByText('92%')).toBeTruthy();
    });

    it('renders the "Exit transaction" section header on the live variant', () => {
        render(createElement(AntiRugExitDetailModal, { ...base, variant: 'live', txHash: TX }));
        expect(screen.getByRole('heading', { name: 'Exit transaction' })).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------
// PositionTable wiring
// ---------------------------------------------------------------------------

describe('Phase 19 — PositionTable Anti-Rug column wiring', () => {
    const position = (tradeId: number, antiRugState: Position['antiRugState']): Position => ({
        tradeId,
        token: `0x${String(tradeId).repeat(40)}`,
        chain: 'eth',
        currency: 'ETH',
        entryPrice: 0.001,
        currentPrice: 0.0012,
        priceStale: false,
        valueWei: '1200000000000000',
        valueReason: null,
        unrealizedPnl: 0.0002,
        pnl: null,
        buyCost: '0.001',
        buyGas: '0.0001',
        buyTime: Math.floor(Date.now() / 1000) - 600,
        poolType: 'v2',
        feeTier: null,
        sellRevenue: 0,
        exitStatus: null,
        exitFailureCount: 0,
        exitState: null,
        antiRugState,
    });

    it('Test 52b: the "Anti-Rug" column header sits between "Exit Mode" and "Time Held"', () => {
        render(createElement(PositionTable, { positions: [position(1, 'live')], onForceSell: vi.fn() }));
        const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
        const antiRug = headers.indexOf('Anti-Rug');
        expect(antiRug).toBeGreaterThan(0);
        expect(headers[antiRug - 1]).toBe('Exit Mode');
        expect(headers[antiRug + 1]).toBe('Time Held');
    });

    it('Test 52/53: each row renders an AntiRugStateBadge with position.antiRugState, Unmonitored when it has none', () => {
        render(createElement(PositionTable, { positions: [position(1, 'live'), position(2, undefined)], onForceSell: vi.fn() }));
        expect(screen.getByRole('button', { name: 'Live' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Unmonitored' })).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------
// Overview mounting
// ---------------------------------------------------------------------------

describe('Phase 19 — Overview anti-rug surface mounting', () => {
    const CHAIN = {
        name: 'eth',
        displayName: 'Ethereum',
        status: 'running',
        wsConnected: true,
        snipeParams: { snipeAmount: '0.01', maxCapital: '1', minLiquidity: '1' },
        riskLimits: { maxOpenPositions: '5', maxTotalExposure: '1' },
    };

    function renderOverview(): void {
        server.answer('GET', '/api/chains', { status: 200, body: { chains: [CHAIN] } });
        server.answer('GET', '/api/anti-rug/circuit-breaker', { status: 200, body: { trips: { eth: trip('eth') } } });
        server.answer('GET', '/api/anti-rug/dry-run-events/eth', { status: 200, body: { chain: 'eth', events: [] } });
        render(createElement(WebSocketProvider, { children: createElement(Overview) }));
    }

    it('Test 54: mounts CircuitBreakerBanner from the standing trips, and its CTA opens CircuitBreakerResetModal', async () => {
        renderOverview();
        expect(await screen.findByRole('heading', { name: /^ANTI-RUG HALTED ON ETH/ })).toBeTruthy();
        expect(screen.queryByRole('heading', { name: /Review and Reset Anti-Rug Circuit Breaker/ })).toBeNull();
        await userEvent.setup().click(screen.getByText('Click to review and reset'));
        expect(screen.getByRole('heading', { name: 'Review and Reset Anti-Rug Circuit Breaker — ETH' })).toBeTruthy();
        expect(screen.getAllByRole('checkbox', { name: 'I have reviewed this trigger' })).toHaveLength(2);
    });

    it('Test 55/56: mounts an AntiRugMonitorTile and a FrontrunDistributionPanel for the enabled chain', async () => {
        renderOverview();
        expect(await screen.findByRole('heading', { name: 'Anti-Rug Monitor' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Anti-Rug Dry-Run Review' })).toBeTruthy();
    });

    it('Test 56b: mounts a GapDetectedBanner for a chain once its gap-detected event is pushed', async () => {
        renderOverview();
        await screen.findByRole('heading', { name: 'Anti-Rug Monitor' });
        expect(screen.queryByText(/\[GAP DETECTED\]/)).toBeNull();
        server.push('antirug_event', { chain: 'eth', kind: 'gap-detected', gapBlocks: 120, fromBlock: 100, toBlock: 220, timestamp: Date.now() });
        expect(await screen.findByText(/^\[GAP DETECTED\] ETH missed 120 blocks \(100—220\)\./)).toBeTruthy();
    });
});
