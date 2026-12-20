import { defineConfig, devices } from '@playwright/test';

// Three servers:
// - dev server (vite, mode development) on port 5175 (5173 is for npm run dev): has the window.__proper2d hook
// - test build (vite --mode test) on port 4173: has the window.__proper2d hook
// - production build on port 4174: must not have the hook
// --bypass-lock: Vite 8 refuses a second preview server per project without it.
export const TEST_URL = 'http://localhost:4173/';
export const PROD_URL = 'http://localhost:4174/';
export const DEV_URL = 'http://localhost:5175/';

export default defineConfig({
    testDir: 'tests/e2e',
    testIgnore: ['**/tmp/**'],
    grepInvert: /@perf/, // Frame rate budgets: playwright.perf.config.ts, one at a time
    fullyParallel: true,
    forbidOnly: !!process.env['CI'],
    retries: 0,
    // On GitHub also as notes of the run: readable without opening the log
    reporter: process.env['GITHUB_ACTIONS'] ? [['list'], ['github']] : [['list']],
    use: {
        baseURL: TEST_URL,
        trace: 'retain-on-failure',
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ],
    webServer: [
        {
            command: 'npm run build:test && npx vite preview --outDir dist-test --port 4173 --strictPort --bypass-lock',
            url: TEST_URL,
            reuseExistingServer: false,
            timeout: 120000,
        },
        {
            command: 'npm run build && npx vite preview --outDir dist --port 4174 --strictPort --bypass-lock',
            url: PROD_URL,
            reuseExistingServer: false,
            timeout: 120000,
        },
        {
            command: 'npx vite --port 5175 --strictPort --bypass-lock',
            url: DEV_URL,
            reuseExistingServer: false,
            timeout: 120000,
        },
    ],
});
