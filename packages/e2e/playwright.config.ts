// Playwright settings for the e2e suite: one worker (each spec boots its own hub and nodes), Chromium, traces kept
// on failure, and the live suite (real claude, spends tokens) only with FLEET_LIVE=1.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Each spec file boots its own hub + nodes; run serially to keep PTY load predictable.
  workers: 1,
  fullyParallel: false,
  // They only end a hang, so they are far from what anything takes on a quiet computer: a red says what never came, not that
  // the computer was busy. A spec names a limit of its own only where it is longer. What must come at once is counted in looks
  // (`fleet.soon`, src/harness.ts), since these see nothing that comes late.
  timeout: 300_000,
  expect: { timeout: 60_000 },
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
