// A set for run.test.ts to play with luck-config.testkit.ts, without a browser or a Fleet: one case that passes every time, one
// that fails the second time, one that is skipped the third. Each says which process played it.
import { test, expect } from '@playwright/test';

test.beforeEach(({}, { repeatEachIndex, workerIndex }) => { console.log(`process ${workerIndex} plays time ${repeatEachIndex}`); });

test('A-9 always: «it passes»', () => {});
test('A-9 unlucky: «it fails once»', ({}, { repeatEachIndex }) => { expect(repeatEachIndex, 'out of luck').not.toBe(1); });
test('A-9 skipped: «it is left out once»', ({}, { repeatEachIndex }) => { test.skip(repeatEachIndex === 2); });
