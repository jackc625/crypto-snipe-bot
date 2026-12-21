import { type PreflightChain, errorText, type PreflightResult } from '../../../risk/checkResult.ts';
import { readEnvText } from '../../../config/envNumber.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const SEVEN_DAYS_SEC = 7 * 86400;
const ANTIRUG_DOC = 'docs/operations/anti-rug-rollout.md';

// ---------------------------------------------------------------------------
// Anti-rug 7-day live-gate — D-ANTIRUG-LIVE-GATE-CODE
// ---------------------------------------------------------------------------

export async function checkAntiRugLiveGate(
    chain: PreflightChain,
    // Plan 24-14 Task 4 (AUD-DB-026): the CLI passes the dry-run start it read through the probe copy;
    // the boot passes nothing and the bot's own statement is read.
    dryRunStarted?: { antirug_dry_run_started: number | null },
): Promise<PreflightResult> {
    const envKey = `${chain.name.toUpperCase()}_ANTIRUG_LIVE_EXECUTE`;
    const liveExecute = readEnvText(envKey) === 'true';
    if (!liveExecute) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: true,
            details: { liveExecute: false },
        };
    }

    let row: { antirug_dry_run_started?: number | null } | undefined;
    try {
        row =
            dryRunStarted ??
            ((await import('../../../infra/db/index.ts')).getAntirugDryRunStarted.get(chain.name) as { antirug_dry_run_started?: number | null } | undefined);
    } catch (err) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `antirug-live-gate DB read threw: ${errorText(err)} — see ${ANTIRUG_DOC}`,
            details: { err: errorText(err) },
        };
    }

    const ts = row?.antirug_dry_run_started ?? null;
    if (ts === null || ts === undefined) {
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `${envKey}=true but no dry-run timestamp recorded for ${chain.name} (dry-run never started) — see ${ANTIRUG_DOC}`,
            details: { liveExecute: true, antirug_dry_run_started: null, requiredDays: 7 },
        };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const ageSec = nowSec - Number(ts);
    const ageDays = ageSec / 86400;
    if (ageSec < SEVEN_DAYS_SEC) {
        const daysRemaining = Math.ceil((SEVEN_DAYS_SEC - ageSec) / 86400);
        return {
            chain: chain.name,
            check: 'antirug-live-gate',
            passed: false,
            reason: `${envKey}=true but 7-day dry-run floor not met: ${daysRemaining} days remaining (current age ${ageDays.toFixed(2)} days) — see ${ANTIRUG_DOC}`,
            details: {
                liveExecute: true,
                antirug_dry_run_started: ts,
                ageSec,
                ageDays,
                requiredDays: 7,
                daysRemaining,
            },
        };
    }

    return {
        chain: chain.name,
        check: 'antirug-live-gate',
        passed: true,
        details: {
            liveExecute: true,
            antirug_dry_run_started: ts,
            ageSec,
            ageDays,
            requiredDays: 7,
        },
    };
}
