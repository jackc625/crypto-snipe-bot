/** The socket internals of a WebSocketProvider the acknowledged Mint subscription uses. */
export interface MintSocketProvider {
    send(method: string, params: unknown[]): Promise<unknown>;
    _register(filterId: unknown, subscriber: { _handleMessage(message: unknown): void }): void;
    readonly destroyed: boolean;
}
