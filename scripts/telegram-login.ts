// scripts/telegram-login.ts
// One-time helper to (re)generate a TELEGRAM_SESSION string for the alpha-drop
// listener (src/telegramListener.ts). Run when the bot's Telegram login has
// expired — symptom: messages to the bot do nothing and a getMe() against the
// session returns 401 AUTH_KEY_UNREGISTERED.
//
// Usage (run in YOUR terminal — it is interactive):
//   node scripts/telegram-login.ts
//
// It uses TELEGRAM_API_ID / TELEGRAM_API_HASH from .env, asks for your phone
// number, the login code Telegram sends you, and your 2FA password (if set),
// then prints a NEW session string. Paste that whole line into .env as
// TELEGRAM_SESSION=... (replacing the old value). The session string is a
// secret — it grants full access to the account; never commit or share it.

import { initConfig } from '../src/config/loadEnv.ts';
// Phase 25 plan 25-16 (CLEAN-04, D-03, D-11) and Phase 27 plan 27-19 (D-08, AC-30): runCli() calls the
// config init first (src/config/loadEnv.ts initConfig), which loads .env once, before anything reads a
// setting. It holds nothing back: this script loads no logger. Under Vitest the file is skipped (the
// loader's VITEST gate; the old call here was unguarded, and only test processes see the difference).
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import * as readline from 'readline';
import { readEnvText } from '../src/config/envNumber.ts';
import { mayBeMissing } from '../src/infra/guardReads.ts';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q: string): Promise<string> =>
    new Promise((resolve) => {
        rl.question(q, (answer) => {
            resolve(answer.trim());
        });
    });

async function main(): Promise<void> {
    const apiId = parseInt(readEnvText('TELEGRAM_API_ID') || '', 10);
    const apiHash = readEnvText('TELEGRAM_API_HASH') || '';
    if (!apiId || !apiHash) {
        console.error('\nERROR: TELEGRAM_API_ID and/or TELEGRAM_API_HASH are not set in .env.');
        console.error('Get them from https://my.telegram.org → API development tools, then set them in .env.\n');
        process.exit(1);
    }

    console.log('\n=== Telegram login (one-time session regeneration) ===');
    console.log('You will need the phone of the Telegram account the bot uses (to receive the login code).\n');

    // The client keeps this object as client.session (gramjs assigns it once); reading it here gives save() its
    // StringSession type (string) instead of the abstract Session's void.
    const session = new StringSession('');
    const client = new TelegramClient(session, apiId, apiHash, {
        connectionRetries: 5,
    });

    await client.start({
        phoneNumber: async () => await ask('Phone number WITH country code (e.g. +14155551234): '),
        phoneCode: async () => await ask('Login code Telegram just sent you: '),
        password: async () => await ask('2FA password (just press Enter if you have none): '),
        onError: (err) => {
            console.error('Login error:', mayBeMissing(err) && err.message ? err.message : err);
        },
    });

    const sessionString = session.save() || '';
    console.log('\n============================================================');
    console.log('SUCCESS. Copy this ENTIRE line into .env (replace the old TELEGRAM_SESSION):');
    console.log('============================================================\n');
    console.log('TELEGRAM_SESSION=' + sessionString);
    console.log('\n============================================================');
    console.log('Keep it secret (treat it like a password). Then restart the bot.');
    console.log('============================================================\n');

    await client.disconnect();
    rl.close();
    process.exit(0);
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    // Plan 27-19 (D-08, AC-30): the config init first: .env into process.env once, before anything reads a setting.
    initConfig();
    main().catch((err: unknown) => {
        console.error('Fatal:', err && (err as Error).message ? (err as Error).message : err);
        process.exit(1);
    });
}

if (import.meta.main) runCli();
