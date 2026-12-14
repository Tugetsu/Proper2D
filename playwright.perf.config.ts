import { defineConfig, devices } from '@playwright/test';
import { TEST_URL } from './playwright.config';

// Frame rate budget (SPEC 17, Phase 13): the browser part of npm run test:perf, one test at a
// time on the test build so that nothing else shares the CPU.
export default defineConfig({
    testDir: 'tests/e2e',
    testIgnore: ['**/tmp/**'],
    grep: /@perf/, // Tests tagged @perf (frame rate budgets)
    workers: 1,
    retries: 0,
    reporter: [['list']],
    use: { baseURL: TEST_URL },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: [{
        command: 'npm run build:test && npx vite preview --outDir dist-test --port 4173 --strictPort --bypass-lock',
        url: TEST_URL,
        reuseExistingServer: false,
        timeout: 120000,
    }],
});
