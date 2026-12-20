// src/submission/broadcastAnswer.ts
// Phase 27 re-review (AUD-TX-072, card OD-93, operator ruling D-58; D-04): what a failed public broadcast
// (provider.broadcastTransaction) says about its transaction. Only a proven refusal of eth_sendRawTransaction itself means
// "no node holds it"; every other failure means "a node may hold it", so the caller keeps the wallet lock and settles it.
//
// The shapes, read in ethers 6.17.0 (provider-jsonrpc.js getRpcError, abstract-provider.js broadcastTransaction, geturl.js):
//
//   refused: the node answered eth_sendRawTransaction with a JSON-RPC error about this transaction.
//     - INSUFFICIENT_FUNDS, NONCE_EXPIRED, REPLACEMENT_UNDERPRICED: ethers makes these from that answer's own text. They
//       carry the answer (info.error) but not the method; on a broadcast only this method's answer produces them.
//     - UNKNOWN_ERROR ("could not coalesce error") and UNSUPPORTED_OPERATION, when the error carries both the answer and the
//       method eth_sendRawTransaction: "transaction underpriced", "intrinsic gas too low", "exceeds block gas limit",
//       "invalid sender", "txpool is full", a method the node does not serve.
//   known: such an answer saying the node already has this very transaction ("already known", "known transaction",
//     "already imported", ALREADY_EXISTS). It is in a pool: a success, not a refusal.
//   unanswered: everything else, because nothing proves that the transaction was refused.
//     - such an answer that says nothing about the transaction: an internal error (-32603), a request limit (-32005, 429), a
//       request timeout (-32002), or a text such as "context deadline exceeded" or "upstream ... timeout". A gateway or a
//       busy node sends these after it may have passed the transaction on.
//     - TIMEOUT, NETWORK_ERROR, SERVER_ERROR (a 502, a 429 after ethers' own retries), CANCELLED.
//     - a raw Node socket error (ECONNRESET, ECONNREFUSED, EPIPE): ethers passes it on unchanged.
//     - BAD_DATA "missing response for request", and the plain errors of a 200 whose body is not JSON or whose hash differs.
//     - any failure of eth_blockNumber, which broadcastTransaction reads beside the send: the send's own answer is lost.
//     - "provider destroyed": the send may have gone out before it.

import { isError } from 'ethers';

/** How a failed broadcast left its transaction (see the file header). */
export type BroadcastAnswer = 'refused' | 'known' | 'unanswered';

const SEND_METHOD = 'eth_sendRawTransaction';

/** The node holds this very transaction. `\b`: "unknown transaction type" is a refusal. */
const ALREADY_KNOWN = /already[ _]?known|\bknown transaction|already (?:been )?imported|already in (?:the )?(?:mem|tx|transaction )?pool|\balready_exists\b/i;

/** Error codes that say nothing about the transaction: internal error, limit exceeded, request timed out, too many requests. */
const SAYS_NOTHING_CODES: ReadonlySet<number> = new Set([-32603, -32005, -32002, 429]);
const SAYS_NOTHING =
    /internal (?:server |json-?rpc )?error|timed?[ -]?out|deadline exceeded|context cancell?ed|upstream|bad gateway|(?:service|temporarily) unavailable|too many requests|rate limit|request limit|compute units|connection (?:reset|refused|closed)/i;

/** The `error` member of a JSON-RPC answer. */
interface NodeAnswer {
    code?: unknown;
}

/** The JSON-RPC error the node answered eth_sendRawTransaction with, or null when `err` does not prove one. */
function sendRefusal(err: unknown): NodeAnswer | null {
    const e = err as {
        error?: NodeAnswer;
        payload?: { method?: unknown };
        operation?: unknown;
        info?: { error?: NodeAnswer; payload?: { method?: unknown }; info?: { error?: NodeAnswer } };
    } | null;
    if (isError(err, 'INSUFFICIENT_FUNDS') || isError(err, 'NONCE_EXPIRED') || isError(err, 'REPLACEMENT_UNDERPRICED')) return e?.info?.error ?? {};
    if (isError(err, 'UNKNOWN_ERROR') && e?.payload?.method === SEND_METHOD) return e.error ?? null;
    if (isError(err, 'UNSUPPORTED_OPERATION') && e?.operation === SEND_METHOD) return e.info?.error ?? e.info?.info?.error ?? null;
    return null;
}

/** What the failed broadcast `err` says about its transaction: only 'refused' proves that no node took it. */
export function broadcastAnswer(err: unknown): BroadcastAnswer {
    const answer = sendRefusal(err);
    if (answer === null) return 'unanswered';
    // The whole answer: some nodes put the reason in a nested data.message, as ethers' own reading allows for.
    const text = JSON.stringify(answer);
    if (ALREADY_KNOWN.test(text)) return 'known';
    // ethers read the transaction's own fault in the text, whatever code the node gave it.
    if (!isError(err, 'UNKNOWN_ERROR') && !isError(err, 'UNSUPPORTED_OPERATION')) return 'refused';
    if (SAYS_NOTHING_CODES.has(Number(answer.code)) || SAYS_NOTHING.test(text)) return 'unanswered';
    return 'refused';
}
