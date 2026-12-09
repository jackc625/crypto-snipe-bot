// test/realpath/operator/seededDashboardMain.ts
// Phase 24 plan 24-28 Task 10: the Vitest main-process half of the seeded dashboard (operator-only; see
// seededDashboard.serve.ts). Loaded only by vitest.seeded-dashboard.config.ts as a globalSetup, after the rail
// ledger's; no normal test run loads it.
//
// Why it exists. On Ctrl+C every process attached to the terminal gets the interrupt, the Vitest main process and the
// worker that serves the dashboard alike. Vitest's own listener exits the main process 1 ms later, and the worker goes
// with it, so the worker would be stopped in the middle of its teardown: the throwaway database could be left behind
// in the temp folder (measured on this machine: a 2.5 s teardown was cut off). This setup holds the first Ctrl+C in the
// main process, so the worker finishes its own teardown (it stops the servers, closes and deletes the database, and
// says so) and Vitest then ends the run normally. A second Ctrl+C runs Vitest's own listeners: the run stops at once,
// and the next start removes any database such a stop left behind.
//
// It changes nothing for any other run: it is not in vitest.config.ts, and it puts Vitest's listeners back when the
// run ends.

type SignalListener = (...args: unknown[]) => void;

export default function setup(): () => void {
    const original = process.listeners('SIGINT') as SignalListener[];
    for (const l of original) process.removeListener('SIGINT', l);
    let presses = 0;
    const hold = (): void => {
        presses += 1;
        if (presses === 1) {
            process.stdout.write(
                '\n[seeded dashboard] Ctrl+C: stopping (the dashboard closes and the temp database is deleted). Press Ctrl+C again to stop at once.\n',
            );
            return;
        }
        process.stdout.write('\n[seeded dashboard] second Ctrl+C: stopping at once (the next start removes a temp database left behind).\n');
        process.removeListener('SIGINT', hold);
        for (const l of original) l('SIGINT');
    };
    process.on('SIGINT', hold);
    return () => {
        process.removeListener('SIGINT', hold);
        for (const l of original) if (!process.listeners('SIGINT').includes(l)) process.on('SIGINT', l);
    };
}
