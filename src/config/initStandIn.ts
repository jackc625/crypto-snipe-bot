// src/config/initStandIn.ts
//
// Phase 27 plan 27-19 (STRUCT-04, AC-22, AC-23; CONTEXT D-08, D-16): the read-only stand-in of a config
// object that an explicit init builds. The module exports the stand-in in place of the object it used to
// build when it loaded, so its readers keep their `config.field` reads unchanged (D-16: exitConfig's
// readers api/helpers/positions.ts and api/routes/chains.ts do not change). Each field is an enumerable
// getter, in the object's own field order (a spread or JSON of the stand-in gives the same keys in the
// same order as the built object did), that returns the built object's field, or throws
// NotInitializedError naming the module before its init ran. The stand-in is frozen: a field cannot be
// assigned, and nothing is built or read until the init runs.

import { NotInitializedError } from './initErrors.ts';

/**
 * A frozen object with one getter per key of `fields` (in its order) that reads that field of `built()`,
 * and throws NotInitializedError(moduleName) while `built()` is null.
 */
export function readOnlyStandIn<T extends object>(moduleName: string, fields: { readonly [K in keyof T]-?: true }, built: () => T | null): Readonly<T> {
    const view = {} as T;
    for (const key of Object.keys(fields) as Array<keyof T & string>) {
        Object.defineProperty(view, key, {
            enumerable: true,
            get: (): T[keyof T & string] => {
                const value = built();
                if (value === null) throw new NotInitializedError(moduleName, `${key} was read`);
                return value[key];
            },
        });
    }
    return Object.freeze(view);
}
