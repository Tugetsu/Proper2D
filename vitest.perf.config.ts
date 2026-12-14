import { defineConfig } from 'vitest/config';

// Performance budgets (SPEC 17, Phase 13): run alone, one file at a time, so that other
// tests do not share the CPU (npm run test:perf).
export default defineConfig({
    test: {
        include: ['tests/perf/**/*.perf.ts'],
        environment: 'node',
        fileParallelism: false,
        testTimeout: 60000,
    },
});
