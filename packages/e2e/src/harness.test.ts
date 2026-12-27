// The harness's own rules, without a hub or a node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browsersFolder } from './harness.ts';

test('W-1 AC-1: a session of this suite is told where Playwright keeps its browsers, by where the one the harness found lies: its nodes have a home of their own, under which Playwright would look and find none', () => {
  assert.deepEqual(browsersFolder('/opt/browsers/chromium-1259/chrome-linux64/chrome', undefined), { PLAYWRIGHT_BROWSERS_PATH: '/opt/browsers' });
  assert.deepEqual(browsersFolder('D:\\browsers\\chromium-1259\\chrome-win64\\chrome.exe', ' '), { PLAYWRIGHT_BROWSERS_PATH: 'D:\\browsers' });
  // The shell names the folder (local CI's image): the nodes inherit that, and nothing is said over it.
  assert.deepEqual(browsersFolder('/ms-playwright/chromium-1259/chrome-linux64/chrome', '/ms-playwright'), {});
  // A folder above it that is named alike is not Playwright's: the last such part counts.
  assert.deepEqual(browsersFolder('/opt/chromium-120/pw/chromium-1259/chrome-linux64/chrome', undefined), { PLAYWRIGHT_BROWSERS_PATH: '/opt/chromium-120/pw' });
  assert.deepEqual(browsersFolder('/opt/chromium-120/chromium-1259/chrome-linux64/chrome', undefined), { PLAYWRIGHT_BROWSERS_PATH: '/opt/chromium-120' }, 'the folder itself named alike');
  assert.deepEqual(browsersFolder('D:\\chromium-9\\chromium-1259\\chrome-win64\\chrome.exe', undefined), { PLAYWRIGHT_BROWSERS_PATH: 'D:\\chromium-9' });
  // A browser that lies in no such folder: none to name.
  assert.deepEqual(browsersFolder('/usr/bin/chromium', undefined), {});
  assert.deepEqual(browsersFolder('chromium-1259/chrome', undefined), {});
});
