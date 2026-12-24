import { JsonRpcProvider, Wallet, id } from 'ethers';
import { logger } from '../../infra/logger.ts';
import { boundedFetchRequest } from '../../infra/boundedRequest.ts';
import { readEnvNumber } from '../../config/envNumber.ts';
import { delay } from '../../infra/timers.ts';

export const log = logger.child({ module: 'mev-flashbots' });

/** How a bounded head wait ended: the head reached the block, or the bound passed first. */
export type HeadWaitEnd = 'reached' | 'bound';

/**
 * AUD-TX-009 (OD-6, D-01, D-04): the bot's own bounded wait for a block, in place of the Flashbots
 * library's bundle wait. The library's wait registers an async handler on the provider's 'block'
 * event that throws "Unable to get block" when getBlock(target) answers null; ethers drops the
 * promise an async listener returns, so one such answer was an unhandled rejection that ended the
 * process. This loop registers no listener and asks for no block: it polls provider.getBlockNumber()
 * (each call bounded by RPC_TIMEOUT_MS through the bot's provider, AUD-TX-008) every `pollMs` and
 * returns 'reached' once the head is at or past `block`, or 'bound' once `boundMs` passed first. A
 * failed read is logged (op flashbots.wait.head-error) and retried on the next poll within the
 * bound; nothing is ever thrown out of it.
 */
export async function waitForHead(provider: Pick<JsonRpcProvider, 'getBlockNumber'>, block: number, boundMs: number, pollMs: number): Promise<HeadWaitEnd> {
    const end = Date.now() + Math.max(0, boundMs);
    const step = Math.max(1, Math.floor(pollMs));
    for (;;) {
        try {
            if ((await provider.getBlockNumber()) >= block) return 'reached';
        } catch (err) {
            log.warn(
                { op: 'flashbots.wait.head-error', block, err },
                'Bundle wait: the head read failed, no information this poll; polling on within the bound',
            );
        }
        const left = end - Date.now();
        if (left <= 0) return 'bound';
        await delay('flashbots.bundle-wait-poll', Math.min(step, left));
    }
}

/**
 * AUD-TX-009 (OD-6, D-01, D-04): wait, with no listener, until the head is past `lastTarget`, a
 * bundle's last target block, after which the bundle can no longer land: 'passed', or 'bound' if
 * `boundMs` passed first. Built for the AUD-TX-003 priority lane (D-02: a buy that yields waits only
 * until its attempt can no longer land). The strategy's own attempt wait does not use it: by the
 * operator's ruling BUNDLE-WAIT-REVIEW-01 it waits for the FIRST target block, as the library did.
 */
export async function waitPastTargetBlock(
    provider: Pick<JsonRpcProvider, 'getBlockNumber'>,
    lastTarget: number,
    boundMs: number,
    pollMs: number,
): Promise<'passed' | 'bound'> {
    return (await waitForHead(provider, lastTarget + 1, boundMs, pollMs)) === 'reached' ? 'passed' : 'bound';
}

/** Default builder name-tags for the raw `eth_sendBundle` `builders` fanout
 *  (D-PRIVATE-INCLUSION-HARDEN mech 1). Byte-matches the MEV_BUILDERS default
 *  registered in config.ts / .env.example. Casing matters (`Titan`,
 *  `beaverbuild.org`, lowercase `flashbots`). This is PRIVATE builder-to-builder
 *  routing, NOT public-mempool exposure (research Pitfall 3). */
const DEFAULT_MEV_BUILDERS =
    'flashbots,f1b.io,rsync,beaverbuild.org,builder0x69,Titan,EigenPhi,Gambit Labs,payload,Loki,JetBuilder,tbuilder,bobthebuilder,BTCS,bloXroute,Blockbeelder,Quasar,Eureka,Bombora';

/** Parse a comma-separated MEV_BUILDERS list: trim each, drop empties; fall back
 *  to the verified default registry when unset/empty so the fanout is never empty
 *  (D-PRIVATE-INCLUSION-HARDEN — a non-empty `builders` array is the fix). */
export function parseBuilders(raw: string | undefined): string[] {
    const source = raw === undefined || raw.trim() === '' ? DEFAULT_MEV_BUILDERS : raw;
    const builders = source
        .split(',')
        .map((b) => b.trim())
        .filter((b) => b.length > 0);
    // Defensive: an entirely-malformed override (e.g. all commas) falls back to the default.
    return builders.length > 0 ? builders : DEFAULT_MEV_BUILDERS.split(',').map((b) => b.trim());
}

/**
 * Plan 24-18 Task 6 (AUD-API-004, D-48): the number of consecutive blocks one private attempt targets
 * (MEV_BUY_TARGET_BLOCKS, default 3), read the same way the strategy reads it, for the dashboard sell
 * budget (src/utils/exitBudget.ts). Plan 24-23 Task 4 (AUD-DB-033, WR-34): through the one strict
 * parser, range 1..8; a malformed or out-of-range value throws EnvNumberError naming the key (the boot
 * and the preflight's settings stage refuse it first) instead of being clamped or replaced by 3, so
 * it can never produce 0 targets or an unbounded fanout.
 */
export function bundleTargetBlocks(): number {
    return readEnvNumber('MEV_BUY_TARGET_BLOCKS');
}

/**
 * Multi-builder fanout via a RAW `eth_sendBundle` JSON-RPC call (research Pattern 1).
 *
 * LANDMINE (research §Q2 / Pitfall 1): the installed
 * `@flashbots/ethers-provider-bundle@1.0.0` SILENTLY DROPS the `builders` field
 * from `sendBundle`/`sendRawBundle`. So the multi-builder fix CANNOT go through the
 * library — it is this raw signed `eth_sendBundle` body carrying the `builders`
 * array, reusing the library's exact `X-Flashbots-Signature` scheme
 * (`address:signMessage(id(body))`, verified against the lib at index.js:793-797).
 *
 * This is still PRIVATE builder-to-builder routing — `builders` widens which
 * private builders receive the bundle, it does NOT broadcast to the public mempool
 * (D-BUY-INCLUSION-PRIVATE-FIRST + research Pitfall 3).
 *
 * @param signedTxs the bundle signed ONCE per attempt (Pitfall 2) — the SAME bytes
 *                  are reused across every target block to preserve the
 *                  deterministic reconcile hash.
 */
export async function rawSendBundle(
    relayUrl: string,
    authSigner: Wallet,
    signedTxs: string[],
    targetBlock: number,
    builders: string[],
): Promise<{ bundleHash?: string; error?: { message: string; code: number } }> {
    const params = {
        txs: signedTxs,
        blockNumber: `0x${targetBlock.toString(16)}`,
        builders, // ← the field the library omits (eth_sendBundle v2 param)
    };
    const body = JSON.stringify({ method: 'eth_sendBundle', params: [params], id: 1, jsonrpc: '2.0' });
    // Bounded by RPC_TIMEOUT_MS like every relay request (AUD-TX-008).
    const req = boundedFetchRequest(relayUrl);
    req.setHeader('Content-Type', 'application/json');
    // SAME auth scheme the library uses (index.js:796): address:signMessage(id(body)).
    req.setHeader('X-Flashbots-Signature', `${await authSigner.getAddress()}:${await authSigner.signMessage(id(body))}`);
    req.body = body;
    const resp = await req.send();
    resp.assertOk();
    const json = resp.bodyJson as { result?: { bundleHash?: string }; error?: { message: string; code: number } } | null | undefined;
    if (json?.error) return { error: json.error };
    return { bundleHash: json?.result?.bundleHash };
}
