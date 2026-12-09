import { defineConfig } from '@playwright/test'

// Two servers, two projects:
//  - dev   (port 5199): the dev server, for the full flow in tests/e2e/flow.spec.ts
//  - built (port 5198): the production bundle served by `vite preview`, for tests/e2e/built.spec.ts.
//    The bundle is checked because the PDF worker and the lazy chunks are wired differently there.
// Both use the local backend with the simulated model delay switched off. Chrome is the one
// installed on this machine, so no browser is downloaded. Each test gets a fresh browser
// context, so IndexedDB never carries over between tests.
const env = { VITE_BACKEND: 'local', VITE_MOCK_LLM_DELAY: '0' }

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: { channel: 'chrome', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'dev', testMatch: 'flow.spec.ts', use: { baseURL: 'http://localhost:5199' } },
    { name: 'built', testMatch: 'built.spec.ts', use: { baseURL: 'http://localhost:5198' } },
  ],
  webServer: [
    {
      command: 'npm run dev -- --port 5199 --strictPort',
      url: 'http://localhost:5199',
      reuseExistingServer: false,
      env,
    },
    {
      command: 'npx vite build --outDir dist/e2e && npx vite preview --outDir dist/e2e --port 5198 --strictPort',
      url: 'http://localhost:5198',
      reuseExistingServer: false,
      env,
    },
  ],
})
