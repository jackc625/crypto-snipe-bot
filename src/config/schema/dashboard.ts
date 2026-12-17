// src/config/schema/dashboard.ts
//
// Phase 27 plan 27-15 (QUAL-04, D-05): the schema part for the dashboard. Spec values and their
// comments are carried unchanged from the env-number spec table (NAC-7); the text settings keep the
// required flags and descriptions of the required-key list.

import { numberFields, stringFields } from './fields.ts';

export const DASHBOARD_NUMBERS = numberFields({
    // src/api/server.ts (dashboard). 0 keeps today's meaning (review L220@0b6e6a0): the OS picks a
    // free port, which the real-boot fixtures use; the start log reports the port actually bound.
    DASHBOARD_PORT: {
        default: 8080,
        min: 0,
        max: 65535,
        integer: true,
        allowZero: true,
        unit: 'port',
        description: 'dashboard API port; 0 lets the OS pick a free port (the start log shows the port bound)',
    },
});

export const DASHBOARD_STRINGS = stringFields({
    DASHBOARD_API_KEY: { required: true, type: 'text', description: 'Dashboard login API key (required; dashboard server starts unconditionally)' },
    DASHBOARD_ALLOWED_ORIGINS: {
        required: false,
        type: 'list',
        description:
            'Comma-separated EXTRA browser origins allowed to call the dashboard API (CORS). Empty default = same-origin works (the SPA served by the bot at DASHBOARD_HOST:DASHBOARD_PORT); set ONLY for cross-origin/remote dashboards',
    },
    DASHBOARD_TRUST_PROXY_PROTO: {
        required: false,
        format: 'choice',
        allowed: ['0', '1'],
        match: 'exact',
        type: 'flag',
        description:
            'Set to 1 ONLY behind a TLS-terminating reverse proxy: trusts X-Forwarded-Proto so the CORS same-origin check sees the browser-facing https scheme instead of the plain-http proxy->bot hop. Default off = scheme read from the real socket. Does NOT enable Express `trust proxy` or trust any other forwarded header',
    },
    DASHBOARD_URL: {
        required: false,
        format: 'httpUrl',
        type: 'url',
        description: 'Dashboard URL for operator CLI scripts (default: derived from DASHBOARD_HOST:DASHBOARD_PORT, e.g. http://127.0.0.1:8080)',
    },
    // Phase 27 plan 27-16 (F-27-16-01, AC-27): the dashboard server and the pause/resume scripts read
    // these; .env.example documents them, and 27-15 left them out of the schema.
    DASHBOARD_HOST: { required: false, type: 'text', description: 'address the dashboard API server binds to (default: 127.0.0.1)' },
    NODE_ENV: {
        required: false,
        type: 'choice',
        description: 'production gives the dashboard login cookie the Secure flag (default: unset = not production)',
    },
});
