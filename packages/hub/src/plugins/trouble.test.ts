// What the host does when its own ground gives way: a disk that takes no writes, a hub that goes while something is being
// removed, and code that finishes after its connection is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthNeeded } from '@fleet/plugin-kit';
import { counted, form, ground, host, shaky, sleep, thing, until } from './host.testkit.ts';

test('a removal that could not be written leaves the connection as it was, and one half done can be done again', async () => {
  const { p, seen } = counted(1);
  const { g, bad } = shaky(ground());
  const { h, inst } = host([p], g);
  h.serve();
  await sleep(1);
  const empty = g.vault.list().length;
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  bad.set = /^plugins\.connections$/;
  await assert.rejects(h.remove(id), /full/);
  assert.deepEqual([inst(id).health, inst(id).enabled, seen.open], ['ok', true, 1]);
  bad.set = undefined;
  bad.secrets = true;
  await assert.rejects(h.remove(id), /full/);
  assert.deepEqual([inst(id).health, seen.open], ['off', 0], 'listed, and off');
  bad.secrets = false;
  await h.remove(id);
  assert.deepEqual([inst(id), g.vault.list().length], [undefined, empty]);
  bad.set = /^plugins\.connections$/;
  await assert.rejects(h.create('thing', form()), /full/);
  assert.equal(g.vault.list().length, empty, 'nor is the key of one that was never made kept');
});

test('a hub that cannot write stops reading and says so, and goes on once it can', async () => {
  const { g, bad } = shaky(ground());
  const { h, inst, of } = host([thing()], g, { leaseMs: 80 });
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form()), off = await h.create('thing', form('there'));
  await h.update(off, { enabled: false });
  await until('read', () => inst(id).health === 'ok');
  bad.set = /^plugins\.lease$/;
  await until('said', () => inst(id).health === 'error');
  assert.match(inst(id).detail!, /^Not read now/);
  assert.equal(inst(off).health, 'off');
  await sleep(20);
  assert.ok(of('thing').cards.length > 0);
  bad.set = undefined;
  await until('read again', () => inst(id).health === 'ok');
});

test('a hub that lost its connections again and again and never went down leaves none of them alone for it', async () => {
  const { g, bad } = shaky(ground());
  const { h, inst } = host([thing()], g, { leaseMs: 80 });
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  for (let i = 0; i < 3; i++) {
    await until('read', () => inst(id).health === 'ok');
    bad.set = /^plugins\.lease$/;
    await until('lost', () => /^Not read now/.test(inst(id).detail ?? ''));
    bad.set = undefined;
  }
  await until('read again', () => inst(id).health === 'ok');
  assert.equal(g.db.state('plugins.starts', Number).get(`checkout ${id}`), 1, 'one start of this hub is on record, not four');
});

test('a hub that can delete nothing as it goes still gives the connections to the next one', async () => {
  const g = ground(), { g: own, bad } = shaky(g);
  const one = host([thing()], own), two = host([thing()], g);
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  await until('up', () => one.inst(id).health === 'ok');
  bad.delete = /^plugins\.starts$/;
  two.h.serve();
  await one.h.standby();
  await until('taken over', () => two.inst(id)?.health === 'ok');
  assert.ok(one.logs.some((l) => /its starts/.test(l)));
});

test('an event that cannot be written leaves the connection in the state it is in', async () => {
  let reads = 0;
  const { h, inst, logs } = host([thing({ refresh: async () => { reads++; throw new AuthNeeded(); } })], ground(), { health: () => { throw new Error('database is locked'); } });
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('logged out', () => inst(id).health === 'auth');
  assert.equal(reads, 1);
  assert.ok(logs.some((l) => /could not be told/.test(l)));
});

test('a rollback while the connections still close: nothing is started until they are closed', async () => {
  const { p, seen } = counted(80);
  const { h, inst, of } = host([p]);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  void h.standby();
  await sleep(10);
  h.serve();
  await assert.rejects(h.create('thing', form('new')), (e: { status?: number }) => e.status === 503);
  await until('up again', () => seen.opened === 2 && inst(id).health === 'ok');
  assert.deepEqual([seen.open, seen.most, of('thing').instances.length], [1, 1, 1]);
});

test('a removal under way when the port is given away is done before the next hub looks', async () => {
  const g = ground();
  let gaveBack = 0;
  const p = () => thing({ removed: async () => { await sleep(60); gaveBack = Date.now(); } });
  const one = host([p()], g), two = host([p()], g);
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  await until('up', () => one.inst(id).health === 'ok');
  const removal = one.h.remove(id);
  await sleep(5);
  two.h.serve();
  await one.h.standby();
  assert.ok(gaveBack, 'its provider got the time it needed');
  await removal;
  await until('taken over', () => { try { two.h.tools(); return true; } catch { return false; } });
  assert.deepEqual(two.of('thing').instances, []);
});

test('a provider that does not answer a removal does not hold up a release', async () => {
  const g = ground();
  const { h, inst } = host([thing({ removed: () => new Promise<void>(() => undefined) })], g);
  h.serve();
  await sleep(1);
  const empty = g.vault.list().length, id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const removal = h.remove(id), began = Date.now();
  await h.standby();
  assert.ok(Date.now() - began < 4500);
  await removal;
  assert.equal(g.vault.list().length, empty, 'and it is removed');
});

test('what finishes after its connection was removed keeps nothing', async () => {
  const g = ground(), said: string[] = [];
  const late: Array<() => void> = [];
  const { h, inst } = host([thing({ refresh: async (c) => {
    late.push(() => c.saveSecret('refresh', 'late'), () => c.state('seen', String).set('a', 'b'));
    c.save({ n: 1, by: '' });
  } })], g);
  h.serve();
  await sleep(1);
  const empty = g.vault.list().length, id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  await h.remove(id);
  for (const write of late) { try { write(); } catch (e) { said.push((e as Error).message); } }
  assert.deepEqual(said, ['its connection was removed', 'its connection was removed']);
  assert.equal(g.vault.list().length, empty);
});
