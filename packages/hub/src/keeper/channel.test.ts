import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { Hub } from '../fleet/index.ts';
import { attachKeeper } from './channel.ts';

test('what fleet-keeper says that this hub cannot read is logged once, by its kind and field, and what comes after it is answered', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  const sent: unknown[] = [];
  const keeper = Object.assign(new EventEmitter(), { send: (m: unknown) => sent.push(m) > 0 });
  attachKeeper({ releases: { restarting: () => [] }, respondingNodes: async () => new Map() } as unknown as Hub, http.createServer(), keeper);
  for (let k = 0; k < 2; k++) keeper.emit('message', { t: 'health?', id: 'secret' });
  keeper.emit('message', { t: 'nap', until: 'secret' });
  keeper.emit('message', { t: 'health?', id: 7 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [{ t: 'health', id: 7, ok: true, detail: '', nodes: [], restarting: [] }]);
  assert.deepEqual(lines, [
    '[fleet-hub] fleet-keeper sent what this version cannot read, so it is left out: health? (id)',
    '[fleet-hub] fleet-keeper sent what this version cannot read, so it is left out: nap (a kind it does not know)',
  ]);
});
