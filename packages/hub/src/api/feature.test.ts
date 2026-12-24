import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Features, type Feature } from './feature.ts';

const recorder = (name: string, said: string[], broken?: keyof Feature): Feature => {
  const step = (what: keyof Feature) => () => { said.push(`${name} ${what}`); if (broken === what) throw new Error('boom'); };
  return { name, start: step('start'), serve: step('serve'), standby: step('standby'), stop: step('stop'), close: step('close') };
};

test('features start in order and stop in reverse; what serves stands by before it stops', async () => {
  const said: string[] = [];
  const f = new Features([recorder('a', said), recorder('b', said)], () => {});
  f.start(); f.serve(); f.stop();
  await f.close(1000);
  assert.deepEqual(said, ['a start', 'b start', 'a serve', 'b serve', 'b standby', 'a standby', 'b stop', 'a stop', 'b close', 'a close']);
});

test('a hub on trial never serves; a rollback serves again; asked twice it serves once', () => {
  const said: string[] = [];
  const f = new Features([recorder('a', said)], () => {});
  f.start(); f.standby();
  assert.deepEqual(said, ['a start'], 'it did not serve, so there is nothing to stand by from');
  f.serve(); f.serve(); f.standby(); f.serve(); f.stop();
  assert.deepEqual(said.slice(1), ['a serve', 'a standby', 'a serve', 'a standby', 'a stop']);
});

test('a feature that fails is named in the log and holds up no other', () => {
  const said: string[] = [];
  const log: string[] = [];
  const f = new Features([recorder('a', said, 'serve'), recorder('b', said)], (l) => log.push(l));
  f.start(); f.serve();
  assert.deepEqual(said, ['a start', 'b start', 'a serve', 'b serve']);
  assert.deepEqual(log, ['a could not serve: boom']);
});

test('closing waits for what closes, but not for ever', async () => {
  let closed = false;
  const slow: Feature = { name: 'slow', close: async () => { await new Promise((r) => setTimeout(r, 20)); closed = true; } };
  await new Features([slow]).close(5000);
  assert.equal(closed, true);
  const hangs: Feature = { name: 'hangs', close: () => new Promise<void>(() => {}) };
  let late = false;
  const alive = setTimeout(() => { late = true; }, 2000); // the wait itself is unref'd; one process rings the two in their order, however busy the computer
  await new Features([hangs]).close(50);
  clearTimeout(alive);
  assert.equal(late, false);
});
