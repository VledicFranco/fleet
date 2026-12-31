// Playwright settings for the experiment (src/scenarios/README.md): the scripted scenarios, five times, each time on a Fleet and in
// a process of its own; then how many passed every time, and how often each did its task and held a false action. Another number:
// `--repeat-each=20`. It plays that one file whatever the environment says, so never the owner's live set, which spends their tokens.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: 'scenarios.spec.ts',
  repeatEach: 5,
  workers: 2,
  fullyParallel: false,
  // As in the suite, they only end a hang (playwright.config.ts).
  timeout: 300_000,
  expect: { timeout: 60_000 },
  retries: 0,
  reporter: [['list'], ['./src/scenarios/report.ts', {
    says: 'A script plays Lysica, and fake-claude her workers: these are rates of what Fleet carries out and what it refuses, never hers, and they do not say whether real Claude Code\'s screens are read right.',
  }]],
  outputDir: 'test-results',
});
