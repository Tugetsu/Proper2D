// Types for the Emscripten loader of @salusoft89/planegcs 1.3.0. The package ships
// planegcs.js without a .d.ts, so its init function is untyped. Only what we use is declared.

declare module '@salusoft89/planegcs/dist/planegcs_dist/planegcs.js' {
    import type { GcsSystemConstructor } from '@salusoft89/planegcs';

    export interface PlaneGcsModule {
        GcsSystem: GcsSystemConstructor;
    }

    export interface PlaneGcsModuleOptions {
        locateFile?: (path: string) => string;
        instantiateWasm?: (
            imports: WebAssembly.Imports,
            done: (instance: WebAssembly.Instance) => void,
        ) => Record<string, never>;
    }

    export default function initPlaneGcsModule(opts?: PlaneGcsModuleOptions): Promise<PlaneGcsModule>;
}
