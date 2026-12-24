// Playwright settings for the owner's journeys (src/journeys/README.md): apart from the suite, which local CI runs before every
// push. Each journey starts Fleets of its own and measures no time, so they are walked side by side.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './src/journeys',
  testMatch: '*.spec.ts',
  workers: 2,
  fullyParallel: true,
  timeout: 720_000, // patience with a busy computer, and no part of the numbers
  retries: 0,
  reporter: [['list'], ['./src/journeys/report.ts']],
  use: { browserName: 'chromium' },
  outputDir: 'test-results',
});
