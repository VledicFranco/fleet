// Settings for run.test.ts alone: they play luck.testkit.ts with the reporter that the scripted scenarios are counted by.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: 'luck.testkit.ts',
  workers: 2,
  reporter: [['list'], ['./report.ts', { says: 'Luck says nothing of a Fleet.' }]],
});
