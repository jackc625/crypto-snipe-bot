// test/realpath/triage/fixtures/AUD-DB-001-limits.ts
// Phase 23 plan 23-11 Task 2 (AUDIT-02): the one setup helper of AUD-DB-001.test.ts and
// AUD-DB-003.test.ts. src/riskManager.ts parses its five limits once, when the module loads
// (loadRiskConfig at import), so a different limit needs a whole-graph reload: restartGraph on the
// scenario's temp database file, which keeps every row and the simulated chain and loads the whole
// graph again under the new env. Nothing here mocks anything and nothing writes a row.
//
// - reloadAndCheck: reload the graph under `env`, rebuild the in-memory state with `prepare` (the
//   cooldown map lives in the riskManager module, so a reload empties it), then call the real
//   canSnipe. Only a refusal of the one limit under test (`refusable`) is returned as
//   { loaded: false }: a fix that refuses to start on that bad limit. Every other reload failure is
//   rethrown (review CR-02), so it can never read as the limit being enforced: a stop step of the
//   old graph (restartGraph applies the env only after every stop step passed, so the variable
//   still holds its earlier value), a harness check after the load (its message starts with
//   `restartGraph:` or `loadGraph:`), or an import-time error that does not name the variable. The
//   connection a failed load had opened is closed either way, so teardown can remove the temp
//   folder.
// - Phase 27 plan 27-19 (OD-63): since 27-17 the boot's settings validation (src/config/requiredEnv.ts
//   validateEnvVars) refuses a malformed setting before anything parses it: one fatal log line,
//   'Invalid environment variables' with the `invalid` list in the parser's words, then
//   process.exit(1). Each reload runs with process.exit replaced by a function that throws
//   (vi.spyOn(process, 'exit'), the one spy the real-path mock gate allows), and that exit counts as
//   the refusal of `refusable` only when all of these hold: the code is 1, the variable holds the
//   new value, the reload's last log line is its only fatal line, that line is the validation's
//   'Invalid environment variables', and every entry of its `invalid` list names the variable. The
//   refusal's error is that list joined with '; '. Any other exit (another message, another
//   variable, a missing-setting refusal, another code, a later log line, an exit on the valid run) is
//   rethrown, and a reload that completes after an exit was called fails too, so an exit can never
//   read as the limit being enforced unless it is the validation refusing this variable.
// - bootRefusal (plan 27-21, OD-63): the same recognition for a fresh boot (AUD-TX-019's cross-key
//   rule, whose one refusal names both keys): the boot's refusal text, null when it booted, and any
//   other failure or exit rethrown.
// - limitPair: the same database and the same in-memory state, once under a valid limit and once
//   with the variable set to `abc`. canSnipe stops at the first rule that fails, so the valid run
//   names the rule that decided it (its own reason and details), and an abc run that is allowed
//   passed that rule and every rule after it.
// - openPosition / nearTotalLoss: database states built only by the real buy and sell paths.

import { vi } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { restartGraph, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { heldPosition, type HeldPosition } from './AUD-API-001-dashboard-sell.ts';
import { canSnipeNow, tradeRows, type RiskCheckResult } from './AUD-DB-002-risk.ts';
import { foreignTrade, landNextSell } from './AUD-EXIT-001-sell-path.ts';
import { buyRow } from './AUD-EXIT-002-position.ts';
import { settleAntiRugArming } from './AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

export type LoadOutcome = { loaded: true; result: RiskCheckResult } | { loaded: false; error: string };

/** The reasons src/riskManager.ts canSnipe returns, one per rule, in the order it checks them. */
const RISK_RULE_REASONS = ['position_size', 'daily_loss_limit', 'max_positions', 'cooldown', 'exposure_cap'] as const;
export type RiskRuleReason = (typeof RISK_RULE_REASONS)[number];

async function closeLeakedConnection(): Promise<void> {
    try {
        const m = await import('../../../../src/infra/db/index.ts');
        if (m.requireDb().open) m.closeDb();
    } catch {
        // The database module itself did not load, so it opened nothing.
    }
}

/** process.exit, called during a reload (the spy in reloadAndCheck throws this instead of exiting). */
class ExitDuringReload extends Error {
    readonly code: unknown;
    constructor(code: unknown) {
        super(`process.exit(${String(code)}) was called during the reload`);
        this.name = 'ExitDuringReload';
        this.code = code;
    }
}

function namesVariable(text: string, variable: string): boolean {
    return new RegExp(`(^|[^A-Za-z0-9_])${variable}([^A-Za-z0-9_]|$)`).test(text);
}

/** True when `e`, thrown by restartGraph under `env`, is the new graph refusing `variable` itself. */
function isRefusalOf(e: unknown, variable: string, env: Record<string, string | undefined>): boolean {
    // A stop-step failure is raised before the env is applied, so the variable still holds its
    // earlier value; a refusal of the new value can only come after it was applied.
    if (process.env[variable] !== env[variable]) return false;
    // Harness-raised failures (stop steps, the post-load chain, checker, DEX and wallet checks, the
    // database-file check) are never a refusal by src/.
    if (e instanceof AggregateError) return false;
    if (e instanceof ExitDuringReload) return false;
    const msg = e instanceof Error ? e.message : String(e);
    if (/^(restartGraph|loadGraph): /.test(msg)) return false;
    // The refusal names the variable it refused.
    return namesVariable(msg, variable);
}

/**
 * Plan 27-19 (OD-63): the settings validation's refusal naming every one of `variables` (see the file
 * header), as the refusal's error text, or null when `e` is anything else. `logsFrom` is the log count
 * before the load. Plan 27-21 takes a list (AUD-TX-019's cross-key refusal names two keys).
 */
function validationRefusalOf(e: unknown, variables: readonly string[], logsFrom: number): string | null {
    if (!(e instanceof ExitDuringReload) || e.code !== 1) return null;
    const lines = recordedLogs().slice(logsFrom);
    const fatal = lines.filter((l) => l.level === 'fatal');
    if (fatal.length !== 1 || lines.at(-1) !== fatal[0]) return null;
    if (must(fatal[0], 'fatal[0]').msg !== 'Invalid environment variables') return null;
    const invalid = must(fatal[0], 'fatal[0]').obj?.invalid;
    if (!Array.isArray(invalid) || invalid.length === 0) return null;
    if (!invalid.every((m) => typeof m === 'string' && variables.every((v) => namesVariable(m, v)))) return null;
    return (invalid as string[]).join('; ');
}

/** process.exit replaced by a function that throws ExitDuringReload; `exits` lists every code it was called with. */
function throwOnExit(): { exits: unknown[]; restore: () => void } {
    const exits: unknown[] = [];
    const spy = vi.spyOn(process, 'exit').mockImplementation((code?: unknown) => {
        exits.push(code);
        throw new ExitDuringReload(code);
    });
    return {
        exits,
        restore: () => {
            spy.mockRestore();
        },
    };
}

/**
 * Plan 27-21 (OD-63): a fresh boot (`load`, e.g. createScenario with overrides) under the settings
 * validation. Returns null when it booted with no exit, or the validation's refusal text when the
 * boot ended in that refusal naming every one of `variables` (the file header's rules: code 1, the
 * one fatal 'Invalid environment variables' line is the last log line, every `invalid` entry names
 * each variable). Any other failure or exit is rethrown, and a boot that completes after an exit fails.
 */
export async function bootRefusal(load: () => Promise<unknown>, variables: readonly string[]): Promise<string | null> {
    // createScenario starts a new log list, so a boot that replaced it is read from its start.
    const before = recordedLogs();
    const exit = throwOnExit();
    try {
        await load();
    } catch (e) {
        exit.restore();
        const refused = validationRefusalOf(e, variables, recordedLogs() === before ? before.length : 0);
        if (refused === null) throw e;
        return refused;
    }
    exit.restore();
    if (exit.exits.length > 0) throw new Error(`bootRefusal: the boot completed after process.exit(${exit.exits.map(String).join(', ')}) was called`);
    return null;
}

/** See the file header. `refusable` names the one variable whose refusal counts as a load result. */
export async function reloadAndCheck(
    sc: Scenario,
    env: Record<string, string | undefined>,
    prepare?: () => Promise<void> | void,
    refusable?: string,
): Promise<LoadOutcome> {
    const logsFrom = recordedLogs().length;
    const { exits, restore } = throwOnExit();
    try {
        await restartGraph(sc, { env });
    } catch (e) {
        restore();
        // Read before the leaked connection closes: its close logs a line of its own. A refusal of the
        // new value can only come after restartGraph applied it (a stop step fails before).
        const refused = refusable === undefined || process.env[refusable] !== env[refusable] ? null : validationRefusalOf(e, [refusable], logsFrom);
        await closeLeakedConnection();
        if (refused !== null) return { loaded: false, error: refused };
        if (refusable === undefined || !isRefusalOf(e, refusable, env)) throw e;
        return { loaded: false, error: e instanceof Error ? e.message : String(e) };
    }
    restore();
    // An exit that something caught, after which the load went on, is never a load result.
    if (exits.length > 0) throw new Error(`reloadAndCheck: the reload completed after process.exit(${exits.map(String).join(', ')}) was called`);
    await prepare?.();
    return { loaded: true, result: await canSnipeNow(sc) };
}

export interface LimitPair<F = undefined> {
    valid: LoadOutcome;
    abc: LoadOutcome;
    /** What `facts` read on the valid run's graph, before the abc reload (which a fix may refuse). */
    facts: F;
}

/** See the file header. `extra` is applied to both runs. */
export async function limitPair<F = undefined>(
    sc: Scenario,
    opts: {
        variable: string;
        valid: string;
        extra?: Record<string, string | undefined>;
        prepare?: () => Promise<void> | void;
        facts?: (sc: Scenario) => F | Promise<F>;
    },
): Promise<LimitPair<F>> {
    // The valid run must load: any failure there is rethrown.
    const valid = await reloadAndCheck(sc, { ...opts.extra, [opts.variable]: opts.valid }, opts.prepare);
    const facts = opts.facts ? await opts.facts(sc) : (undefined as F);
    const abc = await reloadAndCheck(sc, { ...opts.extra, [opts.variable]: 'abc' }, opts.prepare, opts.variable);
    return { valid, abc, facts };
}

/** True when the limit was enforced: the graph refused to load naming the variable (reloadAndCheck), or canSnipe refused. */
export function enforced(o: LoadOutcome): boolean {
    return !o.loaded || !o.result.allowed;
}

/** The reason of another rule that refused the run, or null (refusals by `own` or a new reason count as this limit's). */
export function otherRuleRefusal(o: LoadOutcome, own: RiskRuleReason): string | null {
    if (!o.loaded || o.result.allowed) return null;
    const reason = o.result.reason as RiskRuleReason | undefined;
    return reason !== undefined && RISK_RULE_REASONS.includes(reason) && reason !== own ? reason : null;
}

/** One open position, bought and armed on the real path, with its anti-rug arming settled. */
export async function openPosition(sc: Scenario): Promise<HeldPosition> {
    const pos = await heldPosition(sc);
    await settleAntiRugArming(sc, 1);
    return pos;
}

/**
 * One position bought on the real path and sold by the real stop-loss for almost nothing: another
 * wallet dumps a thousand times the pool's token reserve, so the proceeds are below the sell's own
 * gas. A loss that size is counted even by today's mixed-unit SQL (AUD-DB-002), and by any fix of
 * it, so it decides the daily-loss rule under every finding's fix.
 */
export async function nearTotalLoss(sc: Scenario): Promise<HeldPosition> {
    const pos = await heldPosition(sc);
    const fromSubmit = sc.node.submitted.length;
    await foreignTrade(sc, { sellTokens: sc.reserves.token * 1000n });
    await landNextSell(sc, { fromSubmit });
    await stepUntilTrue(() => buyRow(sc)?.status === 'sold' && tradeRows(sc).some((r) => r.action === 'sell'), {
        what: 'the near-total-loss sell row',
        maxSteps: 20_000,
    });
    await settleAntiRugArming(sc, 1);
    return pos;
}
