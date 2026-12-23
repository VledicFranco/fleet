import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { KeeperChannel } from './channel.ts';

test('what fleet-keeper says that this node cannot read is logged once, by its kind and field, and what comes after it is answered', (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  const sent: unknown[] = [];
  const keeper = Object.assign(new EventEmitter(), { send: (m: unknown) => sent.push(m) > 0 });
  new KeeperChannel(keeper, () => undefined);
  for (let k = 0; k < 2; k++) keeper.emit('message', { t: 'health?', id: 'secret' });
  keeper.emit('message', { t: 'nap', until: 'secret' });
  keeper.emit('message', { t: 'health?', id: 7 });
  assert.deepEqual(sent, [{ t: 'health', id: 7, ok: false, detail: 'not started' }]);
  assert.deepEqual(lines, [
    '[fleet-node] fleet-keeper sent what this version cannot read, so it is left out: health? (id)',
    '[fleet-node] fleet-keeper sent what this version cannot read, so it is left out: nap (a kind it does not know)',
  ]);
});
