import { ethers } from 'ethers';
import { sendCtxAlert } from '../infra/notifier.ts';
import { type DexConfigV2, type ChainContext, isDexV2 } from '../chain/index.ts';
import { reserveRiskBudget, releaseRiskBudget, evaluateDeliberateBuyGuards, DELIBERATE_BUY_GUARDS, type RiskReservation } from '../risk/riskManager.ts';
import * as readline from 'readline';
import { log } from '../infra/botLog.ts';
import { escalate } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { buyClaims, buyClaimKey, claimBuy, releaseBuyClaim, isBuyPreempted } from './buyState.ts';
import { DeliberateBuyRefused, deliberateHeldReason, logDeliberateHeld, type DeliberateBuyAuthorization, deliberateGuardState } from './deliberateGuards.ts';
import { executeDeliberateBuy } from './deliberateExecute.ts';

// ---------------------------------------------------------------------------
// Multi-chain bot orchestrator (replaces startBot)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The deliberate buy inside the main bot (Phase 24 plan 24-13, AUD-BUY-001, OD-26, D-24)
//
// The operator stops the bot, then starts it with a one-shot instruction on the command line
// (`node.exe src/app/main.ts --deliberate-buy --chain eth --token <0x…> --amount <eth>` with Node 26, parsed by src/main.ts,
// or scripts/deliberate-buy.ts, a thin launcher of that command). It is never written to .env, config or
// the database, so a later plain start can never buy. startMultiChainBot takes its locks, boots,
// reconciles the buy intents, resumes and arms every open position and starts everything else, and
// only then runs the instruction: the guard check (checkDeliberateBuyGuards), the banner and the
// confirmation (confirmDeliberateBuy), the buy (executeDeliberateBuy, under its own nonce lock and the
// D-12 intent path, which records and arms the landed position by the id its insert returned). It then
// keeps running as the normal bot, monitoring the new position with the others (exit monitor and
// anti-rug in this same long-lived process). A refused, failed or cancelled deliberate buy is logged
// and alerted, never retried, and the bot keeps running; the step never throws into the start.
// ---------------------------------------------------------------------------

/** The operator's one-shot deliberate-buy instruction (command line only, never stored). */
export interface DeliberateBuyInstruction {
    /** An enabled chain's name (lowercase). */
    chain: string;
    /** The token to buy (checksummed). */
    token: string;
    /** The native amount to spend, in wei (above 0). */
    amountWei: bigint;
    /** The amount exactly as the operator typed it. */
    amountText: string;
}

/**
 * Where the deliberate-buy step talks to the operator. Default: stdout and stdin read line by line
 * (stdioDeliberateBuyIo; no TTY needed). A test seam through a function parameter only.
 */
export interface DeliberateBuyIo {
    write(text: string): void;
    /** The next line the operator typed, or null at end of input. */
    readLine(): Promise<string | null>;
    /** Release the input (the step calls it when it is done). */
    close?(): void;
}

/** The process's own stdout and stdin (readline, line by line; end of input reads null). */
export function stdioDeliberateBuyIo(): DeliberateBuyIo {
    let rl: readline.Interface | null = null;
    let ended = false;
    const lines: string[] = [];
    const waiters: Array<(line: string | null) => void> = [];
    const open = (): void => {
        if (rl || ended) return;
        rl = readline.createInterface({ input: process.stdin, terminal: false });
        rl.on('line', (line) => {
            const w = waiters.shift();
            if (w) w(line);
            else lines.push(line);
        });
        rl.on('close', () => {
            ended = true;
            for (const w of waiters.splice(0)) w(null);
        });
    };
    return {
        write: (text) => void process.stdout.write(text),
        readLine: () => {
            open();
            if (lines.length > 0) return Promise.resolve(lines.shift() as string);
            if (ended) return Promise.resolve(null);
            return new Promise<string | null>((resolve) => waiters.push(resolve));
        },
        close: () => {
            rl?.close();
        },
    };
}

/**
 * The deliberate buy's hold and guard verdict (plan 24-13 Task 2, D-13, D-26): the chain:token claim and
 * the forced risk reservation it took (null when the claim was refused) and every guard that refuses it.
 * @public Read by tests through the bot view (test/helpers/botModules.ts), whose dynamic import knip cannot follow.
 */
export interface DeliberateBuyGuardVerdict {
    passed: boolean;
    refusals: string[];
    claim: string | null;
    reservation: RiskReservation | null;
    /** D-70: why the chain still holds the token (refusal 'held', never overridable), when it does. */
    heldDetail?: string;
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26, D-13; review L313@0b6e6a0): synchronously, before the
 * step's first await, the deliberate buy takes the token's chain:token claim (already claimed by a buy in
 * progress: refused, op deliberate.skip.claimed) and its risk reservation, with force (recorded even over a
 * cap, so it blocks the snipes while the operator types; a cap it exceeds is reported as an overridable
 * guard), then evaluates every guard against the state with that reservation held (its own reservation
 * excluded). The caller releases both (releaseDeliberateHold) when the step ends. Operator ruling D-70:
 * before the claim, a token the chain still holds (an open position in it, or a buy of it in flight:
 * deliberateHeldReason, the same check the nonce lock repeats) refuses at once with refusal 'held'
 * (logged deliberate.skip.held and alerted; not overridable), so the operator is never asked to confirm a
 * buy that would be refused.
 * @public Read by tests through the bot view (test/helpers/botModules.ts), whose dynamic import knip cannot follow.
 */
export function checkDeliberateBuyGuards(ctx: ChainContext, instruction: DeliberateBuyInstruction): DeliberateBuyGuardVerdict {
    if (buyClaims.has(buyClaimKey(ctx.chain.name, instruction.token))) {
        ctx.log.warn(
            { op: 'deliberate.skip.claimed', token: instruction.token, chain: ctx.chain.name },
            'Deliberate buy REFUSED: a buy of this token is already in progress on this chain; nothing was sent',
        );
        return { passed: false, refusals: ['claimed'], claim: null, reservation: null };
    }
    const held = deliberateHeldReason(ctx, instruction.token);
    if (held) {
        logDeliberateHeld(ctx, instruction.token, held, 'before-confirmation');
        return { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail };
    }
    const claim = claimBuy(ctx, instruction.token, 'deliberate');
    // Plan 24-25 Task 1 (AUD-BUY-048, WR-03, D-46): claimBuy refuses (null, logged) only when the chain is
    // stopped from the dashboard or (Task 2, AUD-BUY-045, D-63) a shutdown began; a claim held by another
    // buy is refused above. A null claim refuses the deliberate buy as 'shutting-down' or 'chain-stopped',
    // which no override covers (the confirmation step prints, logs and alerts the refusal); no reservation
    // is taken.
    if (claim === null) return { passed: false, refusals: [isShuttingDown() ? 'shutting-down' : 'chain-stopped'], claim: null, reservation: null };
    const { reservation } = reserveRiskBudget(ctx.chain.name, ethers.formatEther(instruction.amountWei), ctx.chain.maxCapital, { force: true });
    const refusals = evaluateDeliberateBuyGuards(ctx, instruction, { excludeReservation: reservation, state: deliberateGuardState(ctx) });
    return { passed: refusals.length === 0, refusals, claim, reservation };
}

/**
 * Release the deliberate buy's claim and reservation (idempotent; the trades row or the intent row then holds the token).
 * @public Read by tests through the bot view (test/helpers/botModules.ts), whose dynamic import knip cannot follow.
 */
export function releaseDeliberateHold(verdict: DeliberateBuyGuardVerdict | null): void {
    if (!verdict) return;
    releaseRiskBudget(verdict.reservation);
    if (verdict.claim) releaseBuyClaim(verdict.claim);
}

/** What each guard checks, for its refusal line. */
const DELIBERATE_GUARD_TEXT: Record<string, string> = {
    'max-position-size': 'the amount is above MAX_POSITION_SIZE',
    'max-open-positions': 'the open positions are at MAX_OPEN_POSITIONS',
    'max-total-exposure': 'the exposure would exceed MAX_TOTAL_EXPOSURE',
    'max-capital': "the chain's deployed capital would exceed its MAX_CAPITAL",
    cooldown: "the chain's snipe cooldown is active (or another buy is in flight on it)",
    'daily-loss': "the chain's daily loss limit is reached",
    'circuit-breaker': "the chain's anti-rug circuit breaker is tripped",
    pause: 'the bot is paused',
    'chain-stopped': 'the chain is stopped from the dashboard',
    'shutting-down': 'the bot is shutting down',
};

/** Log and alert a deliberate buy refused before signing (op deliberate.refused); not awaited (D-33). */
function logDeliberateRefused(ctx: ChainContext, instruction: DeliberateBuyInstruction, reason: string, guards: readonly string[], detail: string): void {
    ctx.log.warn(
        { op: 'deliberate.refused', chain: ctx.chain.name, token: instruction.token, reason, guards: [...guards], detail },
        `Deliberate buy REFUSED (${detail}); nothing was sent. The bot keeps running.`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED]* \`${instruction.token}\` on ${ctx.chain.name}: ${detail}; nothing was sent.`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent');
    });
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; replaces Task 1's timed press-to-abort pause): each guard
 * that refuses is printed and one line read: `OVERRIDE <guard>` overrides that guard for this one buy
 * (logged deliberate.override and alerted); anything else, or end of input, refuses. Then the
 * address/value banner (HIGH-STAKES OPS PROTOCOL: before any signing; no private key is ever printed) and
 * one line that must be exactly `BUY <amount> <chain> <token>` (the amount as given on the command line,
 * the chain's name, the token address in any letter case); anything else, or end of input, refuses
 * (reason confirmation). Returns the authorization for exactly this instruction, or null when refused
 * (logged deliberate.refused and alerted). A claim refused by another buy in progress refuses at once.
 * Overrides are never stored: a later buy asks again.
 * @public Read by tests through the bot view (test/helpers/botModules.ts), whose dynamic import knip cannot follow.
 */
export async function confirmDeliberateBuy(
    io: DeliberateBuyIo,
    ctx: ChainContext,
    dex: DexConfigV2,
    instruction: DeliberateBuyInstruction,
    verdict?: DeliberateBuyGuardVerdict,
): Promise<DeliberateBuyAuthorization | null> {
    const chain = ctx.chain;
    const held = verdict ? null : deliberateHeldReason(ctx, instruction.token);
    if (held) logDeliberateHeld(ctx, instruction.token, held, 'before-confirmation');
    const v: DeliberateBuyGuardVerdict =
        verdict ??
        (held
            ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail }
            : { passed: true, refusals: evaluateDeliberateBuyGuards(ctx, instruction, { state: deliberateGuardState(ctx) }), claim: null, reservation: null });
    if (v.refusals.includes('claimed')) {
        logDeliberateRefused(ctx, instruction, 'claimed', ['claimed'], 'a buy of this token is already in progress on this chain');
        io.write('\n--- RESULT: DELIBERATE BUY REFUSED ---\n  A buy of this token is already in progress on this chain; nothing was sent.\n');
        return null;
    }
    if (v.refusals.includes('held')) {
        // D-70: refused before the banner; logged deliberate.skip.held and alerted by the check itself.
        io.write(
            `\n--- RESULT: DELIBERATE BUY REFUSED ---\n  ${v.heldDetail ?? 'the chain still holds this token'}; nothing was sent. Close that position first; a fully closed token can be bought again.\n`,
        );
        return null;
    }
    const overriddenGuards: string[] = [];
    for (const guard of v.refusals) {
        const overridable = (DELIBERATE_BUY_GUARDS as readonly string[]).includes(guard);
        io.write(`\n  GUARD REFUSES THIS BUY: ${guard} (${DELIBERATE_GUARD_TEXT[guard] ?? guard})\n`);
        if (!overridable) {
            const rest = v.refusals.filter((g) => !overriddenGuards.includes(g));
            logDeliberateRefused(ctx, instruction, 'guard', rest, `${guard} refuses this buy and cannot be overridden`);
            io.write(`  ${guard} cannot be overridden; nothing was sent.\n`);
            return null;
        }
        io.write(`  Type OVERRIDE ${guard} to override it for this one buy; anything else refuses:\n`);
        const line = await io.readLine();
        if (line === null || line.trim().toUpperCase() !== `OVERRIDE ${guard.toUpperCase()}`) {
            const rest = v.refusals.filter((g) => !overriddenGuards.includes(g));
            logDeliberateRefused(ctx, instruction, 'guard', rest, `refused by ${rest.join(', ')}${line === null ? ' (end of input)' : ''}`);
            io.write(`  Not overridden: refused by ${rest.join(', ')}; nothing was sent.\n`);
            return null;
        }
        overriddenGuards.push(guard);
        ctx.log.warn(
            { op: 'deliberate.override', chain: chain.name, token: instruction.token, guard, amountWei: instruction.amountWei.toString() },
            `Deliberate buy: the operator overrode the ${guard} guard for this one buy`,
        );
        sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY OVERRIDE]* \`${instruction.token}\` on ${chain.name}: the operator overrode the ${guard} guard (${DELIBERATE_GUARD_TEXT[guard] ?? guard}) for this one buy.`,
        ).catch((e: unknown) => {
            ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent');
        });
    }
    const net = await ctx.httpProvider.getNetwork();
    const walletBalance = await ctx.httpProvider.getBalance(ctx.wallet.address);
    const phrase = `BUY ${instruction.amountText} ${chain.name} ${instruction.token}`;
    io.write('\n');
    io.write('=== DELIBERATE BUY (signs + broadcasts a REAL tx — no dry-run) ===\n');
    io.write(`  Chain:         ${chain.name} (${chain.displayName}) chainId=${net.chainId}\n`);
    io.write(`  Wallet:        ${ctx.wallet.address}\n`);
    io.write(`  Wallet balance: ${ethers.formatEther(walletBalance)} ${chain.nativeCurrency}\n`);
    io.write(`  Token:         ${instruction.token}\n`);
    io.write(`  DEX:           ${dex.name} (router ${dex.routerAddress})\n`);
    io.write(`  Spend (value): ${ethers.formatEther(instruction.amountWei)} ${chain.nativeCurrency}\n`);
    io.write('  Path:          hardened-PRIVATE first → (no-double-buy guard) → public fee-on-transfer buy\n');
    if (overriddenGuards.length > 0) io.write(`  Overridden for this buy only: ${overriddenGuards.join(', ')}\n`);
    io.write(`  Type exactly: ${phrase}\n  to sign and send it; anything else (or end of input) refuses.\n`);
    ctx.log.info(
        {
            op: 'deliberate-buy.banner',
            chain: chain.name,
            chainId: Number(net.chainId),
            wallet: ctx.wallet.address,
            token: instruction.token,
            dex: dex.name,
            valueWei: instruction.amountWei.toString(),
            overriddenGuards,
        },
        'Deliberate buy address/value banner (pre-signing); waiting for the typed confirmation',
    );
    const line = await io.readLine();
    const parts = line === null ? [] : line.trim().split(/\s+/);
    const confirmed =
        parts.length === 4 &&
        parts[0] === 'BUY' &&
        parts[1] === instruction.amountText &&
        parts[2] === chain.name &&
        parts[3]?.toLowerCase() === instruction.token.toLowerCase();
    if (!confirmed) {
        logDeliberateRefused(ctx, instruction, 'confirmation', [], line === null ? 'no confirmation (end of input)' : 'the confirmation line does not match');
        io.write(`  Not confirmed (${line === null ? 'end of input' : 'the line does not match'}); nothing was sent.\n`);
        return null;
    }
    return {
        chain: chain.name,
        token: instruction.token,
        amountWei: instruction.amountWei,
        overriddenGuards,
        confirmedAt: Date.now(),
        reservation: v.reservation,
    };
}

/**
 * Plan 24-13 Task 1 (D-24): run the operator's deliberate-buy instruction once the bot is fully started.
 * Contained: it never throws into the start (the bot keeps running and monitoring whatever happens).
 */
export async function runDeliberateBuy(contexts: ChainContext[], instruction: DeliberateBuyInstruction, io: DeliberateBuyIo): Promise<void> {
    const ctx = contexts.find((c) => c.chain.name === instruction.chain);
    const refuse = (reason: string, alertCtx: ChainContext | undefined): void => {
        log.warn(
            { op: 'deliberate.refused', chain: instruction.chain, token: instruction.token, reason },
            `Deliberate buy REFUSED: ${reason}; nothing was sent. The bot keeps running.`,
        );
        io.write(`\n--- RESULT: DELIBERATE BUY REFUSED ---\n  ${reason}; nothing was sent. The bot keeps running and monitoring its open positions.\n`);
        if (alertCtx) {
            sendCtxAlert(alertCtx, `*[DELIBERATE BUY REFUSED]* \`${instruction.token}\`: ${reason}; nothing was sent.`).catch((e: unknown) => {
                alertCtx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent');
            });
        }
    };
    if (!ctx) {
        refuse(`the chain ${instruction.chain} is not enabled in this bot`, contexts[0]);
        return;
    }
    const dex = ctx.chain.dexes.find(isDexV2);
    if (!dex) {
        refuse(`the chain ${instruction.chain} has no V2 DEX configured for the deliberate public buy`, ctx);
        return;
    }
    // Plan 24-13 Task 2 (D-13, D-26): the claim and the forced reservation are taken synchronously, before
    // the first await, and held through the buy; released in the finally on every path (after a recorded
    // buy its trades row holds the token, after an unresolved buy its intent row does; a D-57 takeover has
    // its intent resolved not-landed, so nothing holds it afterwards).
    const verdict = checkDeliberateBuyGuards(ctx, instruction);
    try {
        const authorization = await confirmDeliberateBuy(io, ctx, dex, instruction, verdict);
        if (!authorization) {
            io.write('\n--- RESULT: DELIBERATE BUY REFUSED ---\n  Nothing was sent. The bot keeps running and monitoring its open positions.\n');
            return;
        }
        io.write('\nSubmitting deliberate buy (private-first)...\n');
        const txHash = await executeDeliberateBuy(ctx, instruction.token, instruction.amountWei, dex, authorization);
        if (txHash) {
            const explorer = ctx.chain.explorerUrl ? `${ctx.chain.explorerUrl}/tx/${txHash}` : txHash;
            io.write(
                `\n--- RESULT: BUY LANDED ---\n  tx hash: ${txHash}\n  explorer: ${explorer}\n  The bot keeps running and monitors this position (exit monitor and anti-rug) with the others.\n`,
            );
            ctx.log.info(
                { op: 'deliberate-buy.landed', chain: ctx.chain.name, token: instruction.token, txHash },
                'Deliberate buy landed; the running bot monitors the position',
            );
            return;
        }
        // null = the buy was correctly NOT broadcast (the affordability gate refused, or the no-double-buy
        // guard failed closed, or a public-leg check refused); the structured logs and alerts inside
        // executeDeliberateBuy explain which. Capital is safe (no double-spend).
        io.write(
            '\n--- RESULT: NO BUY BROADCAST (fail-clean / aborted) ---\n  The buy was NOT broadcast — see the op:buy.* structured logs + Telegram for the reason. The bot keeps running.\n',
        );
        ctx.log.warn(
            { op: 'deliberate-buy.no-broadcast', chain: ctx.chain.name, token: instruction.token },
            'Deliberate buy did not broadcast (fail-clean / aborted)',
        );
    } catch (err) {
        if (err instanceof DeliberateBuyRefused) {
            refuse(err.message, ctx);
            return;
        }
        if (isBuyPreempted(err) && (err.cause as { via?: string } | undefined)?.via === 'nonce-takeover') {
            // D-57: an anti-rug sell took the settling public buy's nonce over; the settle sent the ONE
            // alert naming both transactions, so none here. Not retried (a new deliberate buy needs a new command).
            ctx.log.warn(
                { op: 'deliberate.preempted-by-antirug', chain: ctx.chain.name, token: instruction.token, reason: err.message },
                'Deliberate buy cancelled: an anti-rug sell took its settling nonce over; nothing was bought, it is not retried, and the bot keeps running',
            );
            io.write('\n--- RESULT: DELIBERATE BUY CANCELLED (anti-rug takeover) ---\n  Nothing was bought and it is not retried. The bot keeps running.\n');
            return;
        }
        if (isBuyPreempted(err)) {
            ctx.log.warn(
                { op: 'deliberate.preempted', chain: ctx.chain.name, token: instruction.token, reason: err.message },
                'Deliberate buy gave the wallet up to an anti-rug exit; nothing was bought, it is not retried',
            );
            io.write('\n--- RESULT: DELIBERATE BUY CANCELLED (anti-rug exit) ---\n  Nothing was bought and it is not retried. The bot keeps running.\n');
            return;
        }
        escalate(
            ctx,
            'deliberate.failed',
            err,
            `DELIBERATE BUY FAILED for ${instruction.token}: its outcome is decided from chain truth and tracked if it landed; the bot keeps running`,
            { token: instruction.token },
        );
        io.write(
            `\n--- RESULT: DELIBERATE BUY FAILED ---\n  ${err instanceof Error ? err.message : String(err)}\n  A landed buy is tracked from chain truth. The bot keeps running.\n`,
        );
    } finally {
        releaseDeliberateHold(verdict);
        io.close?.();
    }
}
