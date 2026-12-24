// test/unit/exitEngine/monitorArm.test.ts
// Phase 27 plan 27-10 REFACTOR R1 (27-CONTEXT D-32, 27-PLACEMENT F1): the exit monitor's late-bound re-arm.
//
// The sell paths (restoreHeldAfterReorg, handleNonClosingExit, routinePausedSkip, rearmPollIfHeld)
// re-arm the monitor through armResumeExitMonitor/armStartExitMonitor, calling the functions the
// monitor code binds with bindExitMonitorArm when it loads. These cases pin that the arm never fails
// silently: with nothing bound it rejects with code EXIT_MONITOR_ARM_UNBOUND (into the caller's own
// error path), and once bound it hands back the bound function's own promise with the caller's
// arguments, so each caller awaits exactly what it awaited before the binding existed.
//
// src/exit/monitorArm.ts is imported fresh after vi.resetModules, without the exit surface, so nothing
// is bound.

import { describe, expect, it, vi } from 'vitest';

const RESUME_ARGS = [{ chain: { name: 'eth' } }, { dexType: 'v2' }, '0xtoken', null, '0.01', { kind: 'trade', tradeId: 7 }] as const;
const START_ARGS = [...RESUME_ARGS, 1000n, 250] as const;

async function freshArm(): Promise<typeof import('../../../src/exit/monitorArm.ts')> {
    vi.resetModules();
    return import('../../../src/exit/monitorArm.ts');
}

describe('exit monitor re-arm (plan 27-10 R1)', () => {
    it('armResumeExitMonitor with nothing bound rejects with an Error whose code is EXIT_MONITOR_ARM_UNBOUND', async () => {
        const arm = await freshArm();
        const call = arm.armResumeExitMonitor(...(RESUME_ARGS as unknown as Parameters<typeof arm.armResumeExitMonitor>));
        await expect(call).rejects.toBeInstanceOf(Error);
        await expect(call).rejects.toMatchObject({ code: 'EXIT_MONITOR_ARM_UNBOUND' });
    });

    it('armStartExitMonitor with nothing bound rejects with an Error whose code is EXIT_MONITOR_ARM_UNBOUND', async () => {
        const arm = await freshArm();
        const call = arm.armStartExitMonitor(...(START_ARGS as unknown as Parameters<typeof arm.armStartExitMonitor>));
        await expect(call).rejects.toBeInstanceOf(Error);
        await expect(call).rejects.toMatchObject({ code: 'EXIT_MONITOR_ARM_UNBOUND' });
    });

    it('a bound arm is called with the caller arguments and its own promise is returned', async () => {
        const arm = await freshArm();
        const resumed = Promise.resolve();
        const started = Promise.resolve();
        const resumeExitMonitor = vi.fn<(...args: unknown[]) => Promise<void>>(() => resumed);
        const startExitMonitor = vi.fn<(...args: unknown[]) => Promise<void>>(() => started);
        arm.bindExitMonitorArm({ resumeExitMonitor, startExitMonitor });
        const resumeArgs = RESUME_ARGS as unknown as Parameters<typeof arm.armResumeExitMonitor>;
        const startArgs = START_ARGS as unknown as Parameters<typeof arm.armStartExitMonitor>;
        expect(arm.armResumeExitMonitor(...resumeArgs)).toBe(resumed);
        expect(arm.armStartExitMonitor(...startArgs)).toBe(started);
        expect(resumeExitMonitor).toHaveBeenCalledTimes(1);
        expect(resumeExitMonitor).toHaveBeenCalledWith(...resumeArgs);
        expect(startExitMonitor).toHaveBeenCalledTimes(1);
        expect(startExitMonitor).toHaveBeenCalledWith(...startArgs);
    });
});
