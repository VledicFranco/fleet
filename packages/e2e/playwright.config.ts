// Playwright settings for the e2e suite: one worker (each spec boots its own hub and nodes), Chromium, traces kept
// on failure, and the live suite (real claude, spends tokens) only with FLEET_LIVE=1.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Each spec file boots its own hub + nodes; run serially to keep PTY load predictable.
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  testIgnore: process.env.FLEET_LIVE ? [] : ['**/live.spec.ts'],
  use: {
    browserName: 'chromium',
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  outputDir: 'test-results',
});
