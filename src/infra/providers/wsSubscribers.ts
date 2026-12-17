import { errText, wsLog, type WsDetach } from './wsCommon.ts';

export async function runDetach(detach: WsDetach, network: string, name: string): Promise<void> {
    try {
        await detach();
    } catch (err) {
        wsLog.warn({ chain: network, subscriber: name, err: errText(err), op: 'ws.detach.failed' }, 'Detaching a WebSocket subscriber failed (ignored)');
    }
}
