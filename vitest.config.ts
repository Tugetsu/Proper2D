import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/unit/**/*.test.ts'],
        environment: 'node', // Core, solver and io code must run without a DOM
        // Tests that start Python (ezdxf) take about 1 s alone but much longer when all files run
        // in parallel. Time budgets are not checked here: npm run test:perf (Phase 13).
        testTimeout: 20000,
    },
});
