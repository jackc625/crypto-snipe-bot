import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { WebSocketProvider } from './hooks/WebSocketContext';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { TradeHistory } from './pages/TradeHistory';
import { RiskExposure } from './pages/RiskExposure';
import { ChainControls } from './pages/ChainControls';
import { ErrorBoundary } from './components/ErrorBoundary';

function AuthGuard({ children }: { children: React.ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    fetch('/api/positions', { credentials: 'include' })
      .then((res) => {
        setAuthenticated(res.ok);
        setChecking(false);
      })
      .catch(() => {
        setAuthenticated(false);
        setChecking(false);
      });
  }, []);

  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent text-accent" />
        <span className="ml-3 text-text-muted">Loading...</span>
      </div>
    );
  }

  if (!authenticated) {
    return <Navigate to="/login" replace />;
  }

  return <WebSocketProvider>{children}</WebSocketProvider>;
}

export function App() {
  return (
    <BrowserRouter>
      {/* Plan 24-28 Task 7 (AUD-DASH-022): the top-level boundary, so a render error shows a message, not a blank page. */}
      <ErrorBoundary label="This page">
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/"
            element={
              <AuthGuard>
                <Layout>
                  <Overview />
                </Layout>
              </AuthGuard>
            }
          />
          <Route
            path="/trades"
            element={
              <AuthGuard>
                <Layout>
                  <TradeHistory />
                </Layout>
              </AuthGuard>
            }
          />
          <Route
            path="/risk"
            element={
              <AuthGuard>
                <Layout>
                  <RiskExposure />
                </Layout>
              </AuthGuard>
            }
          />
          <Route
            path="/chains"
            element={
              <AuthGuard>
                <Layout>
                  <ChainControls />
                </Layout>
              </AuthGuard>
            }
          />
        </Routes>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
