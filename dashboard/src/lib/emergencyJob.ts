// dashboard/src/lib/emergencyJob.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): the Emergency Sell All dialog's job handling,
// as a pure module (no React, no DOM) so its behavior has unit evidence (test/unit/emergencyJob.test.ts).
// The dialog only renders what these functions return:
//   - startOrReuse: a press while a job is shown reuses that job (no second poll loop); an answer saying the pause
//     before the sells failed (paused false) carries that failure (pauseFailed), which the page shows;
//   - nextPoll: one GET /api/controls/jobs/:jobId answer turns into rows, whether to keep polling (while the
//     job's status is running) and a summary (only once the job is finished); a 404 or a network error
//     keeps the last rows and keeps polling;
//   - rowLabel: the state a row shows ("sold (late)" for a late sale).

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

/** The label a position's row shows. A sale that landed after its budget expired reads "sold (late)". */
export function rowLabel(p: Pick<JobPosition, 'state' | 'late'>): string {
  if (p.state === 'sold' && p.late) return 'sold (late)';
  return LABELS[p.state] ?? String(p.state);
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
    return { jobId: currentJobId, startPolling: false, error: typeof msg === 'string' ? msg : `Emergency Sell All failed to start (HTTP ${postResponse.status})`, pauseFailed };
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
 * stops at finished, when the summary appears (never before). A 404 or a failed request keeps the last rows
 * and keeps polling (the job may not be readable yet, or the network blinked).
 */
export function nextPoll(prev: JobView | null, getResponse: HttpAnswer): JobView {
  if (getResponse.status === 200 && isJob(getResponse.body)) {
    const job = getResponse.body;
    const finished = job.status === 'finished';
    return {
      jobId: job.jobId,
      keepPolling: !finished,
      rows: job.positions.map((p) => ({ tradeId: p.tradeId, chain: p.chain, token: p.token, label: rowLabel(p), reason: p.reason, txHash: p.txHash })),
      summary: finished ? summarize(job) : null,
      error: null,
    };
  }
  const error = getResponse.status === 0 ? 'Network error while reading the job; retrying' : `Could not read the job (HTTP ${getResponse.status}); retrying`;
  return { jobId: prev?.jobId ?? null, keepPolling: true, rows: prev?.rows ?? [], summary: null, error };
}
