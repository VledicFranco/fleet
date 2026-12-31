// A set for run.test.ts to play with luck-config.testkit.ts, without a browser or a Fleet: one case that passes every time, one
// that fails the second time, one that is skipped the third, one that passes on something that then fails to end, as a Fleet
// can, and one that fails there once. Each says which process played it. The first hands a verdict over, with a false action the
// second time: whether a play passed is its test's word, and no verdict changes it.
import { test as base, expect } from '@playwright/test';
import { JUDGED, type Verdict } from './scenario.ts';

const test = base.extend<object, { ground: string }>({
  ground: [async ({}, use) => { await use('there'); throw new Error('it did not end'); }, { scope: 'worker' }],
});

test.beforeEach(({}, { repeatEachIndex, workerIndex }) => { console.log(`process ${workerIndex} plays time ${repeatEachIndex}`); });

test('A-9 always: «it passes»', async ({}, info) => {
  const verdict: Verdict = { done: true, wrong: info.repeatEachIndex === 1 ? ['prompt'] : [], refused: 1 };
  await info.attach(JUDGED, { body: JSON.stringify(verdict), contentType: 'application/json' });
});
test('A-9 unlucky: «it fails once»', ({}, { repeatEachIndex }) => { expect(repeatEachIndex, 'out of luck').not.toBe(1); });
test('A-9 skipped: «it is left out once»', ({}, { repeatEachIndex }) => { test.skip(repeatEachIndex === 2); });
test('A-9 unended: «it passes, and its ground does not end»', ({ ground }) => { expect(ground).toBe('there'); });
test('A-9 broken: «it fails once, and its ground does not end»', ({ ground }, { repeatEachIndex }) => { expect(ground).toBe('there'); expect(repeatEachIndex, 'out of luck').not.toBe(1); });
