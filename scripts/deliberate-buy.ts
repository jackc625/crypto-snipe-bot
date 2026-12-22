// scripts/deliberate-buy.ts
//
// Phase 24 plan 24-13 (AUD-BUY-001, OD-26, D-24, D-ROLLBACK): a THIN LAUNCHER of the main bot. It signs
// nothing and builds no provider or wallet: it starts the main bot (src/app/main.ts, with the same Node, as
// Node 26's node.exe on src/app/main.ts does) with the one-shot instruction
//   --deliberate-buy --chain <chain> --token <tokenAddress> --amount <amountEth>
// and passes the terminal through (stdio inherited), so the banner, the confirmation and the result are
// the bot's own. The bot takes the machine-wide process lock (D-07: a second bot for the wallet is
// refused, so stop a running bot first), boots, resumes and arms every open position, and only then
// makes the buy through executeDeliberateBuy under its nonce lock and the D-12 intent path; it then keeps
// running and monitors the new position (exit monitor and anti-rug) with the others. Before this plan the
// script signed and armed the buy in its own process and exited at once, so the position was left
// unmonitored until the next start (the S0 AUD-BUY-001).
//
// The instruction is command-line only: it is never written to .env, config or the database, so a later
// plain start can never buy again. The main bot checks it (strict parse: the chain enabled, the token a
// valid address, the amount a positive decimal) and refuses anything else.
//
// Usage (run in YOUR terminal, with the bot stopped; it broadcasts real transactions):
//   node scripts/deliberate-buy.ts <chain> <tokenAddress> <amountEth>
// which is the same as
//   node.exe src/app/main.ts --deliberate-buy --chain <chain> --token <tokenAddress> --amount <amountEth>
//
// Exit: the bot's own exit status (it keeps running until it is stopped); 1 on a usage error or when the
// bot could not be started.

import { spawn } from 'child_process';
import * as path from 'path';
import { must } from './lib/must.ts';

function usage(msg: string): never {
    process.stderr.write(`\nERROR: ${msg}\n`);
    process.stderr.write('Usage: node scripts/deliberate-buy.ts <chain> <tokenAddress> <amountEth>\n');
    process.stderr.write('  e.g. node scripts/deliberate-buy.ts eth 0x12970E6868f88f6557B76120662c1B3E50A646bf 0.01\n');
    process.stderr.write(
        "  (the same as: node.exe src/app/main.ts --deliberate-buy --chain eth --token 0x12970E6868f88f6557B76120662c1B3E50A646bf --amount 0.01, with Node 26's node.exe by its full path; not npm start)\n",
    );
    process.exit(1);
}

function main(): void {
    const args = process.argv.slice(2);
    if (args.length !== 3) usage(`expected exactly 3 arguments <chain> <tokenAddress> <amountEth>, got ${args.length}`);
    const chain = must(args[0], 'the <chain> argument');
    const token = must(args[1], 'the <tokenAddress> argument');
    const amount = must(args[2], 'the <amountEth> argument');
    const root = path.resolve(import.meta.dirname, '..');
    const mainEntry = path.join(root, 'src', 'app', 'main.ts');
    const child = spawn(process.execPath, [mainEntry, '--deliberate-buy', '--chain', chain, '--token', token, '--amount', amount], {
        cwd: root,
        stdio: 'inherit',
        windowsHide: true,
    });
    // Ctrl+C reaches the bot through the shared console; the launcher only waits for it.
    for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => undefined);
    child.once('error', (err) => {
        process.stderr.write(`\nThe main bot could not be started: ${err.message}\n`);
        process.exit(1);
    });
    child.once('exit', (code, signal) => {
        process.exit(code ?? (signal ? 1 : 0));
    });
}

/** Runs this command. Importing the file runs nothing. */
export function runCli(): void {
    main();
}

if (import.meta.main) runCli();
