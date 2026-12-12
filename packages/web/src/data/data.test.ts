// The page's reconnect rule: at once when a new release of the hub took over, patiently otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconnectDelay } from './ws.ts';

test('the page reconnects at once (100 ms) when a new hub took over (1012), and backs off otherwise', () => {
  assert.deepEqual(reconnectDelay(1012, 4000), { delay: 100, backoff: 4000 });
  assert.deepEqual(reconnectDelay(1006, 1000), { delay: 1000, backoff: 2000 });
  assert.deepEqual(reconnectDelay(1001, 8000), { delay: 8000, backoff: 10_000 });
});
