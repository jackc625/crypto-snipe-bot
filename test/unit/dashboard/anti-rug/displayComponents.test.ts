// @vitest-environment jsdom
// test/unit/dashboard/anti-rug/displayComponents.test.ts
// Phase 19 / Plan 19-06 Task 2a — the display-only anti-rug components, rendered.
//
// Plan 28-32 (D-20, AUD-TESTU-022): these were source-text checks that the UI-SPEC copy ships in the component
// source; they now render each component with @testing-library/react and check what the screen shows and what a
// press does. The dry-run review reads its records from a test HTTP and WebSocket server on 127.0.0.1
// (test/helpers/dashboardServer.ts) through the real WebSocketProvider.
//
// Tests:
//   AntiRugStateBadge (Tests 15-18)
//   AntiRugMonitorTile (Tests 34-37)
//   WsHealthIndicator (Tests 38-40)
//   GapDetectedBanner (Tests 49-51)
//   FrontrunDistributionPanel (the dry-run review, plan 24-19 Task 10)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AntiRugStateBadge } from '../../../../dashboard/src/components/anti-rug/AntiRugStateBadge.tsx';
import { AntiRugMonitorTile } from '../../../../dashboard/src/components/anti-rug/AntiRugMonitorTile.tsx';
import { WsHealthIndicator } from '../../../../dashboard/src/components/anti-rug/WsHealthIndicator.tsx';
import { GapDetectedBanner } from '../../../../dashboard/src/components/anti-rug/GapDetectedBanner.tsx';
import { FrontrunDistributionPanel } from '../../../../dashboard/src/components/anti-rug/FrontrunDistributionPanel.tsx';
import { WebSocketProvider } from '../../../../dashboard/src/hooks/WebSocketContext.tsx';
import type { AntiRugEvent, AntiRugMonitorState } from '../../../../dashboard/src/types/api.ts';
import { pointPageAt, startDashboardServer, type DashboardServer } from '../../../helpers/dashboardServer.ts';
import { must } from '../../../helpers/must.ts';

afterEach(() => {
    cleanup();
    localStorage.clear();
});

// ---------------------------------------------------------------------------
// AntiRugStateBadge
// ---------------------------------------------------------------------------

describe('Phase 19 — AntiRugStateBadge', () => {
    const BADGES: [AntiRugMonitorState, string, string[]][] = [
        ['live', 'Live', ['bg-profit']],
        ['dry-run', 'Dry-run', ['bg-warning']],
        ['would-have-sold', 'Would-have-sold', ['bg-warning']],
        ['exit-fired', 'Exit fired', ['bg-loss']],
        ['halted', 'Halted (CB)', ['bg-[#1f2937]', 'border-loss']],
        ['unmonitored', 'Unmonitored', ['text-text-disabled']],
    ];

    it('Test 15/16: each of the 6 states renders its own badge with the verbatim UI-SPEC label', () => {
        const labels = BADGES.map(([state]) => {
            const { unmount } = render(createElement(AntiRugStateBadge, { state, chain: 'eth' }));
            const text = screen.getByRole('button').textContent;
            unmount();
            return text;
        });
        expect(labels).toEqual(BADGES.map(([, label]) => label));
    });

    it('Test 16b: each state uses its semantic colour tokens (no new theme tokens)', () => {
        for (const [state, label, classes] of BADGES) {
            const { unmount } = render(createElement(AntiRugStateBadge, { state, chain: 'eth' }));
            const badge = screen.getByRole('button', { name: label });
            for (const cls of classes) expect(badge.classList.contains(cls), `${state} has ${cls}`).toBe(true);
            unmount();
        }
    });

    it('Test 17: a click runs the badge onClick and does not reach the row underneath', async () => {
        const onBadge = vi.fn();
        const onRow = vi.fn();
        render(createElement('div', { onClick: onRow }, createElement(AntiRugStateBadge, { state: 'live', chain: 'eth', onClick: onBadge })));
        await userEvent.setup().click(screen.getByRole('button', { name: 'Live' }));
        expect(onBadge).toHaveBeenCalledTimes(1);
        expect(onRow).not.toHaveBeenCalled();
    });

    it('Test 18: the tooltip text is the badge title attribute', () => {
        render(createElement(AntiRugStateBadge, { state: 'halted', chain: 'eth', title: 'Circuit breaker tripped on ETH.' }));
        expect(screen.getByRole('button', { name: 'Halted (CB)' }).getAttribute('title')).toBe('Circuit breaker tripped on ETH.');
    });
});

// ---------------------------------------------------------------------------
// AntiRugMonitorTile
// ---------------------------------------------------------------------------

describe('Phase 19 — AntiRugMonitorTile', () => {
    it('Test 34/35: the "Anti-Rug Monitor" title, the per-chain stat labels and the "Last 10 events" header', () => {
        render(createElement(AntiRugMonitorTile, { chain: 'eth', events: [] }));
        expect(screen.getByRole('heading', { name: 'Anti-Rug Monitor' })).toBeTruthy();
        expect(screen.getByText('Dry-run events today')).toBeTruthy();
        expect(screen.getByText('Suppressed today')).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Last 10 events' })).toBeTruthy();
    });

    it('Test 36/36b: with no events, the empty state heading and the UI-SPEC body with the chain protection sentence', () => {
        render(createElement(AntiRugMonitorTile, { chain: 'eth', events: [], wsHealth: { chain: 'eth', state: 'connected' } }));
        expect(screen.getByText('No anti-rug events yet')).toBeTruthy();
        expect(
            screen.getByText('Anti-rug monitoring is active on ETH. Confirmed rug signals and allowlist suppressions will appear here as the bot operates.'),
        ).toBeTruthy();
    });

    it('Test 37: an allowlist-suppression event renders as an "Allowlist hit" row', () => {
        const suppression: AntiRugEvent = {
            chain: 'eth',
            kind: 'allowlist-suppression',
            pair: '0x1111111111111111111111111111111111111111',
            lockerName: 'Unicrypt',
            timestamp: Date.now(),
        };
        render(createElement(AntiRugMonitorTile, { chain: 'eth', events: [suppression] }));
        expect(screen.getByText('Allowlist hit — Unicrypt')).toBeTruthy();
        expect(screen.queryByText('No anti-rug events yet')).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// WsHealthIndicator
// ---------------------------------------------------------------------------

describe('Phase 19 — WsHealthIndicator', () => {
    it('Test 38: connected, reconnecting and disconnected each show their status dot in the semantic palette', () => {
        const dots: ['connected' | 'reconnecting' | 'disconnected', string][] = [
            ['connected', 'bg-profit'],
            ['reconnecting', 'bg-warning'],
            ['disconnected', 'bg-loss'],
        ];
        for (const [state, colour] of dots) {
            const { unmount } = render(createElement(WsHealthIndicator, { chain: 'eth', state }));
            const dot = screen.getByRole('status', { name: state });
            expect(dot.classList.contains(colour), `${state} dot is ${colour}`).toBe(true);
            unmount();
        }
    });

    it('Test 39: the tooltip text matches UI-SPEC for each state', () => {
        const tips: ['connected' | 'reconnecting' | 'disconnected', string][] = [
            ['connected', 'WebSocket connected to ETH.'],
            ['reconnecting', 'WebSocket reconnecting to ETH.'],
            ['disconnected', 'WebSocket disconnected from ETH for 2m.'],
        ];
        for (const [state, tip] of tips) {
            const { container, unmount } = render(createElement(WsHealthIndicator, { chain: 'eth', state, disconnectedDurationSec: 120 }));
            expect(must(container.firstElementChild, 'the indicator').getAttribute('title')).toContain(tip);
            unmount();
        }
    });

    it('Test 40: one indicator per chain, its tooltip naming its own chain', () => {
        const { container } = render(
            createElement(
                'div',
                null,
                createElement(WsHealthIndicator, { chain: 'eth', state: 'connected' }),
                createElement(WsHealthIndicator, { chain: 'bsc', state: 'connected' }),
            ),
        );
        const titles = [...container.querySelectorAll('[title]')].map((el) => el.getAttribute('title'));
        expect(titles).toHaveLength(2);
        expect(titles[0]).toContain('WebSocket connected to ETH.');
        expect(titles[1]).toContain('WebSocket connected to BSC.');
    });
});

// ---------------------------------------------------------------------------
// GapDetectedBanner
// ---------------------------------------------------------------------------

describe('Phase 19 — GapDetectedBanner', () => {
    const gap = (fromBlock: number): AntiRugEvent => ({
        chain: 'eth',
        kind: 'gap-detected',
        gapBlocks: 120,
        fromBlock,
        toBlock: fromBlock + 120,
        timestamp: Date.now(),
    });

    it('Test 49/50: the banner copy is the verbatim UI-SPEC string with the "[GAP DETECTED]" prefix', () => {
        render(createElement(GapDetectedBanner, { chain: 'eth', event: gap(100) }));
        expect(
            screen.getByText('[GAP DETECTED] ETH missed 120 blocks (100—220). Backfill skipped. Review anti-rug events manually before resuming live mode.'),
        ).toBeTruthy();
    });

    it('Test 51: a dismissal is stored in localStorage under the chain and fromBlock, so a new gap shows again', async () => {
        const user = userEvent.setup();
        const { rerender } = render(createElement(GapDetectedBanner, { chain: 'eth', event: gap(100) }));
        await user.click(screen.getByRole('button', { name: 'Dismiss gap-detected banner' }));
        expect(screen.queryByText(/\[GAP DETECTED\]/)).toBeNull();
        expect(localStorage.getItem('antirug-gap-dismissed-eth-100')).toBe('1');
        rerender(createElement(GapDetectedBanner, { chain: 'eth', event: gap(500) }));
        expect(await screen.findByText(/\[GAP DETECTED\] ETH missed 120 blocks \(500—620\)/)).toBeTruthy();
        rerender(createElement(GapDetectedBanner, { chain: 'bsc', event: { ...gap(100), chain: 'bsc' } }));
        expect(await screen.findByText(/\[GAP DETECTED\] BSC missed 120 blocks \(100—220\)/)).toBeTruthy();
    });

    it('uses the warning-border pattern from the ChainStatusCard precedent', () => {
        const { container } = render(createElement(GapDetectedBanner, { chain: 'eth', event: gap(100) }));
        expect(must(container.firstElementChild, 'the banner').classList.contains('border-warning')).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// FrontrunDistributionPanel
// ---------------------------------------------------------------------------

describe('Phase 19 — FrontrunDistributionPanel (the dry-run review, plan 24-19 Task 10, AUD-DASH-003)', () => {
    const PATH = '/api/anti-rug/dry-run-events/eth';
    const HOUR_MS = 60 * 60 * 1000;
    const record = (id: number, token: string, outcome: unknown) => ({
        id,
        chain: 'eth',
        token,
        pool: '0x2222222222222222222222222222222222222222',
        block: 19_000_000 + id,
        detectedAt: Date.now() - 2 * HOUR_MS,
        signals: [{ name: 'lp-removed-pct', value: 85 }],
        verdict: 'would-have-sold',
        tradeId: null,
        priceAtDetection: '0.001',
        outcome,
        outcomeAt: null,
    });
    const TOKEN_A = '0xaaaa00000000000000000000000000000000aaaa';
    const TOKEN_B = '0xbbbb00000000000000000000000000000000bbbb';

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

    const served = (): number => server.requests.filter((r) => r.method === 'GET' && r.path === PATH).length;
    const renderPanel = () => render(createElement(WebSocketProvider, { children: createElement(FrontrunDistributionPanel, { chain: 'eth' }) }));

    it('loads the server record of dry-run detections and refetches on each connect and each anti-rug push', async () => {
        server.answer('GET', PATH, { status: 200, body: { chain: 'eth', events: [record(1, TOKEN_A, null)] } });
        renderPanel();
        expect(await screen.findByTitle(TOKEN_A)).toBeTruthy();
        // The mount's read, then the refetch the socket's connect signals.
        await waitFor(() => {
            expect(served()).toBe(2);
        });
        server.answer('GET', PATH, { status: 200, body: { chain: 'eth', events: [record(2, TOKEN_B, null), record(1, TOKEN_A, null)] } });
        server.push('antirug_event', { chain: 'eth', kind: 'trigger', timestamp: Date.now() });
        expect(await screen.findByTitle(TOKEN_B)).toBeTruthy();
        expect(served()).toBe(3);
    });

    it('shows the seven columns and the five counts, with the outcome text from dryRunRows', async () => {
        server.answer('GET', PATH, {
            status: 200,
            body: {
                chain: 'eth',
                events: [
                    record(1, TOKEN_A, null),
                    record(2, TOKEN_B, { position: 'held', change_pct: 12.5, late_ms: 10 * 60 * 1000 }),
                    record(3, '0xcccc00000000000000000000000000000000cccc', { position: 'sold', change_pct: -40 }),
                    record(4, '0xdddd00000000000000000000000000000000dddd', { position: 'held', status: 'price-unavailable', reason: 'no quote' }),
                ],
            },
        });
        renderPanel();
        await screen.findByTitle(TOKEN_A);
        expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
            'Detected',
            'Token',
            'Pool',
            'Block',
            'Signals',
            'Verdict',
            'Outcome after 1 h',
        ]);
        for (const count of ['Total: 4', 'Pending: 1', 'Held: 1', 'Sold: 1', 'Price unavailable: 1']) {
            expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === count)).toBeTruthy();
        }
        expect(screen.getByText(/^held, \+12\.50% \(late by /)).toBeTruthy();
        expect(screen.getByText('held, price unavailable')).toBeTruthy();
    });

    it('no placeholder charts, no inert signal-source filter, no live-switch advice; the empty state says no detection is recorded', async () => {
        server.answer('GET', PATH, { status: 200, body: { chain: 'eth', events: [] } });
        const { container } = renderPanel();
        expect(await screen.findByText('No dry-run detections recorded yet.')).toBeTruthy();
        expect(container.querySelector('canvas')).toBeNull();
        expect(screen.queryAllByRole('button')).toHaveLength(0);
        for (const absent of ['Detection latency', 'ANTIRUG_LIVE_EXECUTE', '7-day']) expect(container.textContent).not.toContain(absent);
    });
});
