// dashboard/src/lib/emergencyJob.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): the Emergency Sell All dialog's job handling,
// as a pure module (no React, no DOM) so its behavior has unit evidence (test/unit/emergencyJob.test.ts).
// The dialog only renders what these functions return:
//   - startOrReuse: a press while a job is shown reuses that job (no second poll loop); an answer saying the pause
//     before the sells failed (paused false) carries that failure (pauseFailed), which the page shows;
//   - nextPoll: one GET /api/controls/jobs/:jobId answer turns into rows, whether to keep polling (while the
//     job's status is running) and a summary (only once the job is finished); a network error or another
//     failed answer keeps the last rows and keeps polling. Plan 24-28 Task 6 (AUD-DASH-019, WR-41): a job is
//     in the bot's memory only, so 5 404s in a row (a restart, or the job pruned) stop the polling with "The job
//     is no longer known to the bot (restarted?). Check positions.";
//   - initialJobView / currentJobView: the view a new poll loop starts from, and the one GET
//     /api/controls/jobs/current gives when the page mounts (a reload re-attaches to the running job);
//   - rowLabel: the state a row shows ("sold (late)" for a late sale).

import { sentText } from '../utils/formatters.ts';

export type JobPositionState = 'queued' | 'waiting-for-wallet' | 'blocked' | 'selling' | 'settling' | 'sold' | 'failed-held' | 'skipped';

export interface JobPosition {
  tradeId: number;
  chain: string;
  token: string;
  state: JobPositionState;
  reason: string | null;
  late: boolean;
  txHash: string | null;
}

export interface EmergencyJob {
  jobId: string;
  startedAt: number;
  status: 'running' | 'finished';
  positions: JobPosition[];
}

/** An HTTP answer as the dialog saw it (status 0: the request itself failed). */
export interface HttpAnswer {
  status: number;
  body: unknown;
}

export interface JobRow {
  tradeId: number;
  chain: string;
  token: string;
  label: string;
  reason: string | null;
  txHash: string | null;
}

export interface JobSummary {
  sold: number;
  soldLate: number;
  failed: number;
  skipped: number;
  total: number;
}

export interface JobView {
  jobId: string | null;
  keepPolling: boolean;
  /** Consecutive 404 answers (AUD-DASH-019); at MAX_MISSED_POLLS the job is gone. */
  missedPolls: number;
  /** True once the bot no longer knows the job (polling stopped). */
  gone: boolean;
  rows: JobRow[];
  summary: JobSummary | null;
  /** The last request problem, shown beside the rows (null when the last poll answered). */
  error: string | null;
}

export interface StartDecision {
  jobId: string | null;
  /** True only when a new poll loop must start (a job id the dialog is not already polling). */
  startPolling: boolean;
  error: string | null;
  /**
   * Plan 24-28 Task 5 (AUD-DASH-012, 24-REVIEW.md WR-40): why the pause Emergency Sell All sets before it sells
   * failed, when the answer says it did (paused false; the route sells anyway), else null. Buying is still live.
   */
  pauseFailed: string | null;
}

const LABELS: Record<JobPositionState, string> = {
  queued: 'queued',
  'waiting-for-wallet': 'waiting for wallet',
  blocked: 'blocked (wallet stuck)',
  selling: 'selling',
  settling: 'settling',
  sold: 'sold',
  'failed-held': 'failed (still held)',
  skipped: 'skipped',
};

/** Consecutive 404 answers after which a polled job is taken as no longer known to the bot. */
export const MAX_MISSED_POLLS = 5;

export const JOB_GONE_MESSAGE = 'The job is no longer known to the bot (restarted?). Check positions.';

/** The view a new poll loop of job `jobId` starts from. */
export function initialJobView(jobId: string): JobView {
  return { jobId, keepPolling: true, missedPolls: 0, gone: false, rows: [], summary: null, error: null };
}

/**
 * The view GET /api/controls/jobs/current gives when the page mounts: the running job's, or null (no job running,
 * or the answer is not one).
 */
export function currentJobView(answer: HttpAnswer): JobView | null {
  if (answer.status !== 200) return null;
  const job = (answer.body as { job?: unknown } | null | undefined)?.job;
  if (!isJob(job) || job.status !== 'running') return null;
  return nextPoll(null, { status: 200, body: job });
}

/** Plan 28-12 (D-11): the labels by any state text, as the server may send a state this dashboard has no label for. */
const LABEL_BY_STATE: Readonly<Record<string, string>> = LABELS;

/** The label a position's row shows. A sale that landed after its budget expired reads "sold (late)". */
export function rowLabel(p: Pick<JobPosition, 'state' | 'late'>): string {
  if (p.state === 'sold' && p.late) return 'sold (late)';
  return LABEL_BY_STATE[p.state] ?? sentText(p.state);
}

function jobIdIn(body: unknown): string | null {
  const id = (body as { jobId?: unknown } | null | undefined)?.jobId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * What a press of Emergency Sell All does with the POST answer. The server answers a press during a running
 * job with that job's id, so a press while `currentJobId` is shown reuses it and starts no second poll loop.
 */
export function startOrReuse(currentJobId: string | null, postResponse: HttpAnswer): StartDecision {
  const pauseFailed = pauseFailureIn(postResponse.body);
  const id = postResponse.status === 200 ? jobIdIn(postResponse.body) : null;
  if (id === null) {
    const msg = (postResponse.body as { error?: unknown } | null | undefined)?.error;
    return {
      jobId: currentJobId,
      startPolling: false,
      error: typeof msg === 'string' ? msg : `Emergency Sell All failed to start (HTTP ${postResponse.status})`,
      pauseFailed,
    };
  }
  return { jobId: id, startPolling: id !== currentJobId, error: null, pauseFailed };
}

/** The pause failure an Emergency Sell All answer reports (paused false), with its reason, or null. */
function pauseFailureIn(body: unknown): string | null {
  const b = body as { paused?: unknown; pauseError?: unknown } | null | undefined;
  if (b?.paused !== false) return null;
  return typeof b.pauseError === 'string' && b.pauseError.length > 0 ? b.pauseError : 'unknown error';
}

function isJob(body: unknown): body is EmergencyJob {
  const j = body as Partial<EmergencyJob> | null | undefined;
  return !!j && typeof j.jobId === 'string' && (j.status === 'running' || j.status === 'finished') && Array.isArray(j.positions);
}

function summarize(job: EmergencyJob): JobSummary {
  const sold = job.positions.filter((p) => p.state === 'sold');
  return {
    sold: sold.length,
    soldLate: sold.filter((p) => p.late).length,
    failed: job.positions.filter((p) => p.state === 'failed-held').length,
    skipped: job.positions.filter((p) => p.state === 'skipped').length,
    total: job.positions.length,
  };
}

/**
 * One poll of the job. A job answer replaces the rows; polling continues while its status is running and
 * stops at finished, when the summary appears (never before). A failed request keeps the last rows and keeps
 * polling (the network blinked); a 404 does too until MAX_MISSED_POLLS in a row, then polling stops with
 * JOB_GONE_MESSAGE (the bot restarted or pruned the job: it will never answer again).
 */
export function nextPoll(prev: JobView | null, getResponse: HttpAnswer): JobView {
  if (getResponse.status === 200 && isJob(getResponse.body)) {
    const job = getResponse.body;
    const finished = job.status === 'finished';
    return {
      jobId: job.jobId,
      keepPolling: !finished,
      missedPolls: 0,
      gone: false,
      rows: job.positions.map((p) => ({ tradeId: p.tradeId, chain: p.chain, token: p.token, label: rowLabel(p), reason: p.reason, txHash: p.txHash })),
      summary: finished ? summarize(job) : null,
      error: null,
    };
  }
  const base = { jobId: prev?.jobId ?? null, rows: prev?.rows ?? [], summary: null };
  if (getResponse.status === 404) {
    const missedPolls = (prev?.missedPolls ?? 0) + 1;
    if (missedPolls >= MAX_MISSED_POLLS) return { ...base, keepPolling: false, missedPolls, gone: true, error: JOB_GONE_MESSAGE };
    return { ...base, keepPolling: true, missedPolls, gone: false, error: `Could not read the job (HTTP 404); retrying` };
  }
  const error = getResponse.status === 0 ? 'Network error while reading the job; retrying' : `Could not read the job (HTTP ${getResponse.status}); retrying`;
  return { ...base, keepPolling: true, missedPolls: 0, gone: false, error };
}
