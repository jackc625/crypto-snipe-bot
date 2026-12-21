import type { WebSocketProvider } from 'ethers';
import { errText, wsLog, type WsDetach, type WsEntry, type WsLifecycleEvent, type WsOwnerState } from './wsCommon.ts';

async function runDetach(detach: WsDetach, network: string, name: string): Promise<void> {
    try {
        await detach();
    } catch (err) {
        wsLog.warn({ chain: network, subscriber: name, err: errText(err), op: 'ws.detach.failed' }, 'Detaching a WebSocket subscriber failed (ignored)');
    }
}

export function emitLifecycle(s: WsOwnerState, event: Omit<WsLifecycleEvent, 'chain'>): void {
    const full: WsLifecycleEvent = { ...event, chain: s.network };
    for (const e of s.entries) {
        if (e.state !== 'active' || !e.sub.onLifecycle) continue;
        try {
            e.sub.onLifecycle(full);
        } catch (err) {
            wsLog.error(
                { chain: s.network, subscriber: e.sub.name, event: event.type, err: errText(err), op: 'ws.lifecycle.handler-failed' },
                'A WebSocket lifecycle handler threw (caught)',
            );
        }
    }
}

export async function attachEntry(s: WsOwnerState, entry: WsEntry, provider: WebSocketProvider, gen: number, reconnect: boolean): Promise<void> {
    let detach: WsDetach;
    try {
        detach = await entry.sub.attach(provider, { reconnect, generation: gen });
    } catch (err) {
        wsLog.error(
            { chain: s.network, subscriber: entry.sub.name, generation: gen, err: errText(err), op: 'ws.attach.failed' },
            'Attaching a WebSocket subscriber failed',
        );
        return;
    }
    if (gen !== s.generation || s.destroyed || entry.state !== 'active' || provider !== s.current || !s.entries.includes(entry)) {
        wsLog.info(
            {
                chain: s.network,
                subscriber: entry.sub.name,
                generation: gen,
                currentGeneration: s.generation,
                state: entry.state,
                destroyed: s.destroyed,
                op: 'ws.attach.stale',
            },
            'A subscriber attach completed for a replaced connection or a detached subscriber; detached at once',
        );
        await runDetach(detach, s.network, entry.sub.name);
        return;
    }
    entry.detach = detach;
    entry.generation = gen;
}

export async function detachEntry(s: WsOwnerState, entry: WsEntry): Promise<void> {
    const detach = entry.detach;
    entry.detach = null;
    entry.generation = null;
    if (detach) await runDetach(detach, s.network, entry.sub.name);
}
