// The page's reconnect rule: at once when a new release of the hub took over, patiently otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconnectDelay } from './ws.ts';
import { BUILT_FOR, reloadOnItsOwn, staleBuild } from './build.ts';

test('the page reconnects at once (100 ms) when a new hub took over (1012), and backs off otherwise', () => {
  assert.deepEqual(reconnectDelay(1012, 4000), { delay: 100, backoff: 4000 });
  assert.deepEqual(reconnectDelay(1006, 1000), { delay: 1000, backoff: 2000 });
  assert.deepEqual(reconnectDelay(1001, 8000), { delay: 8000, backoff: 10_000 });
});

test('a page whose code is another release than the hub runs is stale; until the hub says, it is not', () => {
  assert.equal(BUILT_FOR, null, 'not bundled: the source checkout');
  assert.equal(staleBuild('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), true, 'the hub moved on (or back): this page is the release before');
  assert.equal(staleBuild('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), false);
  assert.equal(staleBuild(null, null), false, 'the source checkout, and a hub run from it');
  assert.equal(staleBuild(null, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), true, 'a page of the checkout, a hub on a release');
  assert.equal(staleBuild('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', null), true, 'a release page, a hub back on the checkout');
  assert.equal(staleBuild('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', undefined), false, 'no word from the hub yet');
});

test('a stale page reloads on its own once per release it goes to, so one that still loads old code never loops', () => {
  assert.equal(reloadOnItsOwn('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', null), true);
  assert.equal(reloadOnItsOwn('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), false, 'tried already, in this tab: the pill stays, Reload still works');
  assert.equal(reloadOnItsOwn('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', null, 'source'), false);
  assert.equal(reloadOnItsOwn('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', null, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), true, 'a later release (or the checkout again) is a new try');
  assert.equal(reloadOnItsOwn('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', null), false, 'not stale');
});

