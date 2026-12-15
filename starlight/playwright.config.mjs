// Playwright for the Starlight PoC. Runs against the already-built dist/ via `astro preview`
// (run `yarn build` first; `yarn ci` does both).
//
// Projects (select with --project):
//   smoke    no Platform network: site checks, playground offline runs, wallet vectors,
//            the generated explorer cases against a fake explorer (contract self-test)
//   live     testnet reads (@live); retried, so a testnet blip is not reported as a regression
//   signing  broadcasts on testnet (@signing); needs EVO_TEST_ENV_FILE; never in `yarn ci`
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PREVIEW_PORT || 4329);
const BASE_PATH = (process.env.BASE_PATH || '/').replace(/\/?$/, '/');
const baseURL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${PORT}${BASE_PATH}`;

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  projects: [
    { name: 'smoke', grepInvert: /@live|@signing/ },
    { name: 'live', grep: /@live/, grepInvert: /@signing/, retries: 2 },
    // No trace/screenshot/video for signing: a trace records filled values, i.e. the keys.
    { name: 'signing', grep: /@signing/, retries: 0, workers: 1, fullyParallel: false, use: { trace: 'off', screenshot: 'off', video: 'off' } },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    // --ignore-lock keeps Astro 7 in the foreground: it otherwise backgrounds the preview server
    // when it detects an AI agent, and Playwright then sees the command exit early.
    command: `yarn astro preview --host 127.0.0.1 --port ${PORT} --ignore-lock`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
