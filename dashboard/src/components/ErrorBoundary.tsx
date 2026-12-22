// dashboard/src/components/ErrorBoundary.tsx
// Plan 24-28 Task 7 (AUD-DASH-022, 24-REVIEW.md IN-43): a render error anywhere below this boundary shows a short
// message in place of what failed, instead of unmounting the whole dashboard. App.tsx puts one around every route (the
// top-level boundary), and the Overview puts one around each anti-rug panel, so a panel that cannot render a stored
// row leaves the positions table and its Force Sell on screen.

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** What failed, for the message ("This page", "The dry-run review"). */
  label?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.label ?? 'The dashboard'} failed to render`, error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="rounded-lg border border-l-4 border-loss bg-surface-light p-4">
        <p className="text-sm font-bold text-loss">{this.props.label ?? 'The dashboard'} failed to render.</p>
        <p className="mt-1 text-xs text-text-muted">{error.message}</p>
        <button
          type="button"
          onClick={() => {
            this.setState({ error: null });
          }}
          className="mt-2 text-xs text-accent underline"
        >
          Try again
        </button>
      </div>
    );
  }
}
