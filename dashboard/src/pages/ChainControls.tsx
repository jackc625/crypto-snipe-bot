import { useEffect, useRef, useState } from 'react';
import type { ChainStatus } from '../types/api';
import { ChainStatusCard } from '../components/ChainStatusCard';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmergencyConfirmDialog } from '../components/EmergencyConfirmDialog';
import { EmergencyJobPanel } from '../components/EmergencyJobPanel';
import { currentJobView, initialJobView, nextPoll, startOrReuse, type HttpAnswer, type JobView } from '../lib/emergencyJob';
import { useApi } from '../hooks/useApi';
import { useWs } from '../hooks/WebSocketContext';
import { stopNote } from '../lib/stopNote';
import { withoutKey } from '../lib/withoutKey';

interface ChainsResponse {
  chains: ChainStatus[];
}

type DialogState = { type: 'none' } | { type: 'stop'; chain: ChainStatus } | { type: 'start'; chain: ChainStatus } | { type: 'emergency' };

export function ChainControls() {
  const { data, error, refetch } = useApi<ChainsResponse>('/api/chains');
  // Plan 24-28 Task 6 (AUD-DASH-020, WR-43): the one shared dashboard socket, not a second one of this page's own.
  const { chainStatuses: wsChainStatuses, positions, positionsLoaded, chainWsHealth } = useWs();
  const [dialog, setDialog] = useState<DialogState>({ type: 'none' });
  const [actionError, setActionError] = useState<string | null>(null);
  const [emergencyError, setEmergencyError] = useState<string | null>(null);
  const [chainWarnings, setChainWarnings] = useState<Record<string, string[]>>({});
  // Plan 24-18 Task 6 (AUD-API-004, D-48): the Emergency Sell All job shown (polled every second while it runs).
  const [jobView, setJobView] = useState<JobView | null>(null);
  const pollingJobId = useRef<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Plan 24-28 Task 6 (AUD-DASH-019, WR-41): on mount, re-attach to the job running now (a reload mid-job keeps its
  // panel without a new press); on unmount, stop polling for good: the polled id is cleared, so a poll still in
  // flight schedules nothing.
  useEffect(() => {
    let mounted = true;
    // Plan 28-12 (D-11): read through a call, as the cleanup below can clear it while the request is awaited.
    const isMounted = (): boolean => mounted;
    void (async () => {
      let answer: HttpAnswer;
      try {
        const res = await fetch('/api/controls/jobs/current', { credentials: 'include' });
        answer = { status: res.status, body: await res.json().catch(() => null) };
      } catch {
        answer = { status: 0, body: null };
      }
      const view = currentJobView(answer);
      if (!isMounted() || view === null || view.jobId === null || pollingJobId.current !== null) return;
      pollingJobId.current = view.jobId;
      setJobView(view);
      pollTimer.current = setTimeout(() => {
        pollJob(view.jobId as string, view);
      }, 1000);
    })();
    return () => {
      mounted = false;
      pollingJobId.current = null;
      if (pollTimer.current) clearTimeout(pollTimer.current);
      pollTimer.current = null;
    };
  }, []);

  const pollJob = (jobId: string, prev: JobView | null) => {
    void (async () => {
      let answer: HttpAnswer;
      try {
        const res = await fetch(`/api/controls/jobs/${encodeURIComponent(jobId)}`, { credentials: 'include' });
        answer = { status: res.status, body: await res.json().catch(() => null) };
      } catch {
        answer = { status: 0, body: null };
      }
      if (pollingJobId.current !== jobId) return;
      const view = nextPoll(prev ?? initialJobView(jobId), answer);
      setJobView(view);
      if (view.keepPolling) {
        pollTimer.current = setTimeout(() => {
          pollJob(jobId, view);
        }, 1000);
      } else {
        pollingJobId.current = null;
        refetch();
      }
    })();
  };

  // Close (or hide, while the job runs): the panel goes and this page stops polling; the job itself is not touched.
  const closeJobPanel = () => {
    pollingJobId.current = null;
    if (pollTimer.current) clearTimeout(pollTimer.current);
    pollTimer.current = null;
    setJobView(null);
  };

  const handleStopConfirm = async () => {
    if (dialog.type !== 'stop') return;
    const chainName = dialog.chain.name;
    setDialog({ type: 'none' });
    setActionError(null);
    setChainWarnings((prev) => withoutKey(prev, chainName));

    try {
      const res = await fetch(`/api/chains/${chainName}/stop`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({ error: 'Unknown error' }))) as { error?: string };
        throw new Error(body.error || 'Unknown error');
      }
      // Plan 24-28 Task 4 (AUD-API-028, IN-39): a Stop that holds but whose listener pause or save failed answers
      // ok with a warning; it is shown on the chain's card.
      const data = (await res.json().catch(() => ({}))) as { warning?: unknown };
      const warning = data.warning;
      if (typeof warning === 'string' && warning.length > 0) {
        setChainWarnings((prev) => ({ ...prev, [chainName]: [warning] }));
      }
      refetch();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setActionError(`Failed to stop ${chainName}: ${message}. Check RPC configuration.`);
    }
  };

  const handleStartConfirm = async () => {
    if (dialog.type !== 'start') return;
    const chainName = dialog.chain.name;
    setDialog({ type: 'none' });
    setActionError(null);
    setChainWarnings((prev) => withoutKey(prev, chainName));

    try {
      const res = await fetch(`/api/chains/${chainName}/start`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({ error: 'Unknown error' }))) as { error?: string };
        throw new Error(body.error || 'Unknown error');
      }
      const data = (await res.json()) as { warnings?: string[] | null };
      const warnings = data.warnings;
      if (warnings && warnings.length > 0) {
        setChainWarnings((prev) => ({ ...prev, [chainName]: warnings }));
      }
      refetch();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setActionError(`Failed to start ${chainName}: ${message}. Check RPC configuration.`);
    }
  };

  const handleEmergencySell = async () => {
    setDialog({ type: 'none' });
    setEmergencyError(null);

    // Plan 24-18 Task 6 (AUD-API-004, D-48): the POST answers a job id at once (the same id while a job runs);
    // the job is polled every second until it reads finished.
    let answer: HttpAnswer;
    try {
      const res = await fetch('/api/controls/emergency-sell', {
        method: 'POST',
        credentials: 'include',
      });
      answer = { status: res.status, body: await res.json().catch(() => null) };
    } catch {
      answer = { status: 0, body: null };
    }
    const decision = startOrReuse(pollingJobId.current, answer);
    // Plan 24-28 Task 5 (AUD-DASH-012, WR-40): the route sells even when its pause failed; buying is then still live,
    // and the operator is told so.
    const pauseMessage = decision.pauseFailed ? `Buying was NOT paused (${decision.pauseFailed}). Selling continues. Run npm run pause on the host now.` : null;
    if (decision.error) {
      setEmergencyError([pauseMessage, `Emergency sell encountered errors. ${decision.error}. Check the bot logs immediately.`].filter(Boolean).join(' '));
      return;
    }
    if (pauseMessage) setEmergencyError(pauseMessage);
    if (decision.startPolling && decision.jobId) {
      pollingJobId.current = decision.jobId;
      if (pollTimer.current) clearTimeout(pollTimer.current);
      setJobView(initialJobView(decision.jobId));
      pollJob(decision.jobId, null);
    }
  };

  // D-09: Prefer WS-pushed chain data for real-time updates.
  // D-11: useApi provides initial REST load; WS provides real-time updates after hydration.
  const chains = wsChainStatuses.length > 0 ? wsChainStatuses : data?.chains || [];

  // Plan 24-18 Task 2 (AUD-BUY-011, D-46): a stopped chain buys nothing from any source, while anti-rug
  // and the exit engine keep protecting what it holds. N is the chain's open positions from the
  // positions endpoint (GET /api/positions, kept current by the WebSocket push).
  // Plan 24-28 Task 6 (AUD-DASH-013, WR-42; D-44): the note claims protection only while the chain's anti-rug state
  // is 'connected', shows no count before the positions load, and says "1 held position" (dashboard/src/lib/stopNote.ts).
  const stoppedNote = (chainName: string): string => stopNote(chainName, positions, positionsLoaded, chainWsHealth);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl leading-[1.2] font-bold">Chain Controls</h1>
        <button
          onClick={() => {
            setDialog({ type: 'emergency' });
          }}
          className="rounded bg-loss px-6 py-3 text-sm font-bold text-white transition-colors hover:opacity-90"
        >
          Emergency Sell All
        </button>
      </div>

      {/* Error banners */}
      {error && (
        <div className="mb-4 rounded border-l-4 border-loss bg-surface-light p-4">
          <p className="text-sm text-text">{error}</p>
        </div>
      )}
      {actionError && (
        <div className="mb-4 rounded border-l-4 border-loss bg-surface-light p-4">
          <p className="text-sm text-text">{actionError}</p>
        </div>
      )}
      {jobView && <EmergencyJobPanel view={jobView} onClose={closeJobPanel} />}
      {emergencyError && (
        <div className="mb-4 rounded border-l-4 border-loss bg-surface-light p-4">
          <p className="text-sm text-text">{emergencyError}</p>
        </div>
      )}

      {/* Chain cards grid */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        {chains.map((chain) => (
          <ChainStatusCard
            key={chain.name}
            chain={chain}
            onStop={() => {
              setDialog({ type: 'stop', chain });
            }}
            onStart={() => {
              setDialog({ type: 'start', chain });
            }}
            warnings={chainWarnings[chain.name]}
            stoppedNote={stoppedNote(chain.name)}
            onDismissWarnings={() => {
              setChainWarnings((prev) => withoutKey(prev, chain.name));
            }}
          />
        ))}
      </div>

      {chains.length === 0 && !error && (
        <div className="py-16 text-center">
          <p className="text-text-muted">No chains configured. Check bot configuration.</p>
        </div>
      )}

      {/* Stop confirmation dialog */}
      {dialog.type === 'stop' && (
        <ConfirmDialog
          open={true}
          title={`Stop ${dialog.chain.displayName}?`}
          body="No new buys on this chain from any source (pair and pool listeners, HTTP polling, Telegram drops). Anti-rug and the exit engine keep protecting the positions it holds."
          confirmLabel={`Stop ${dialog.chain.displayName}`}
          dismissLabel="Keep Running"
          variant="destructive"
          onConfirm={() => {
            void handleStopConfirm();
          }}
          onDismiss={() => {
            setDialog({ type: 'none' });
          }}
        />
      )}

      {/* Start confirmation dialog */}
      {dialog.type === 'start' && (
        <ConfirmDialog
          open={true}
          title={`Start ${dialog.chain.displayName}?`}
          body={`This will resume listening for new pairs and pools on ${dialog.chain.displayName}.`}
          confirmLabel={`Start ${dialog.chain.displayName}`}
          dismissLabel="Keep Stopped"
          variant="neutral"
          onConfirm={() => {
            void handleStartConfirm();
          }}
          onDismiss={() => {
            setDialog({ type: 'none' });
          }}
        />
      )}

      {/* Emergency sell dialog */}
      <EmergencyConfirmDialog
        open={dialog.type === 'emergency'}
        onConfirm={() => {
          void handleEmergencySell();
        }}
        onDismiss={() => {
          setDialog({ type: 'none' });
        }}
      />
    </div>
  );
}
