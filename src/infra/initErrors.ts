// src/infra/initErrors.ts
//
// Phase 27 plan 27-18 (STRUCT-04, AC-23, AC-24; CONTEXT D-08): the two named errors of the explicit-init
// modules. A module whose state is set by its init() keeps that state unset until init() runs (no lazy
// auto-init, D-ROLLBACK): code that reaches the state before init() throws NotInitializedError and never
// opens anything by itself, and a second init() throws AlreadyInitializedError. Both carry a readonly
// code, in the idiom of ProcessLockError (src/infra/processLock.ts), and name the module in the message.

export type InitErrorCode = 'NOT_INITIALIZED' | 'ALREADY_INITIALIZED';

/** The module was used before its init() ran (AC-23). */
export class NotInitializedError extends Error {
    readonly code: InitErrorCode;

    constructor(moduleName: string, use: string) {
        super(`${moduleName}: ${use} before ${moduleName}'s init() ran; the entry point must initialize it first`);
        this.name = 'NotInitializedError';
        this.code = 'NOT_INITIALIZED';
    }
}

/** The module's init() ran a second time (AC-24). */
export class AlreadyInitializedError extends Error {
    readonly code: InitErrorCode;

    constructor(moduleName: string) {
        super(`${moduleName}: init() called a second time; a module is initialized once per process`);
        this.name = 'AlreadyInitializedError';
        this.code = 'ALREADY_INITIALIZED';
    }
}
