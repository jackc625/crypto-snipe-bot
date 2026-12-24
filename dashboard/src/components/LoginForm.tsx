import { useState } from 'react';

interface LoginFormProps {
  onSuccess: () => void;
}

export function LoginForm({ onSuccess }: LoginFormProps) {
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.SubmitEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ apiKey }),
      });

      if (response.status === 401) {
        setError('Invalid API key. Check DASHBOARD_API_KEY in your .env file.');
        return;
      }

      if (!response.ok) {
        setError('Failed to load data. Check that the bot is running and try again.');
        return;
      }

      onSuccess();
    } catch {
      setError('Failed to load data. Check that the bot is running and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface">
      <div className="w-[400px] rounded-lg border border-border bg-surface-light p-8">
        <h1 className="mb-6 text-xl leading-[1.2] font-bold">Dashboard Login</h1>
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
        >
          <label className="mb-1 block text-xs text-text-muted" htmlFor="apiKey">
            API Key
          </label>
          <input
            id="apiKey"
            type="password"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
            }}
            placeholder="Enter your dashboard API key"
            className="mb-4 w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder-text-disabled focus:border-accent focus:outline-none"
            autoFocus
          />

          {error && <p className="mb-4 text-xs text-loss">{error}</p>}

          <button
            type="submit"
            disabled={loading || !apiKey}
            className={`w-full rounded bg-accent py-2 text-sm font-bold text-white transition-colors ${
              loading || !apiKey ? 'cursor-not-allowed opacity-50' : 'hover:opacity-90'
            }`}
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
