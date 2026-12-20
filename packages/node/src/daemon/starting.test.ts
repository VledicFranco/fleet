// The spawns under way: named for an update and the inventory until they settle, and ended, cleaned up, before a stop goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Starting } from './starting.ts';

test('a spawn is listed until it settles, either way; one without the hub\'s id is named only', async () => {
  const s = new Starting();
  let finish = () => {};
  let fail = (_: Error) => {};
  const a = s.run({ name: 'one', cwd: '/w/repo', spawnId: 'sp-1' }, () => new Promise<string>((r) => { finish = () => r('made'); }));
  const b = s.run({ cwd: '/w/repo' }, () => new Promise<string>((_, r) => { fail = r; }));
  assert.deepEqual([s.names(), s.spawnIds()], [['one', 'repo'], ['sp-1']]);
  finish();
  assert.equal(await a, 'made');
  assert.deepEqual([s.names(), s.spawnIds()], [['repo'], []]);
  fail(new Error('no'));
  await assert.rejects(b, /^Error: no$/);
  assert.deepEqual(s.names(), []);
});

test('a stop tells them to end and waits for their cleaning up', async () => {
  const s = new Starting();
  const steps: string[] = [];
  const a = s.run({ cwd: '/w' }, (signal) => new Promise<void>((_, reject) => signal.addEventListener('abort', () => {
    steps.push('told');
    setTimeout(() => { steps.push('cleaned'); reject(new Error('stopped')); }, 50);
  })));
  const refused = assert.rejects(a, /stopped/);
  await s.end();
  assert.deepEqual(steps, ['told', 'cleaned']);
  await refused;
});
