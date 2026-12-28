// Which connections run, and where: one hub at a time through a release, one opening of an account at a time, nothing of one
// that was removed, and none that takes the hub down again and again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { type Live } from '@fleet/plugin-kit';
import { counted, form, ground, host, sleep, thing, until, within, type Ctx } from './host.testkit.ts';

test('two hubs at once: one runs the connections, and the other takes over when it lets go, with what the first one changed', async () => {
  let open = 0, most = 0;
  const live = (ctx: Ctx, l: Live) => { open++; most = Math.max(most, open); ctx.save({ n: 1, by: '' }); l.ok(); return Promise.resolve(async () => { await sleep(30); open--; }); };
  const plugin = () => thing({ refresh: undefined, listen: live });
  const g = ground();
  const one = host([plugin()], g), two = host([plugin()], g);
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  await until('open', () => one.inst(id).health === 'ok');
  two.h.serve();
  await sleep(40);
  assert.equal(open, 1, 'the new one waits');
  await one.h.update(id, { title: 'renamed' });
  await one.h.standby();
  await until('taken over', () => two.inst(id)?.health === 'ok');
  assert.deepEqual([open, most, two.inst(id).title], [1, 1, 'renamed']);
  // A rollback while the new one is still closing.
  void two.h.standby();
  one.h.serve();
  await until('back', () => open === 1 && one.inst(id).health === 'ok');
  assert.equal(most, 1, 'never two at once');
});

test('what a button did is taken back only by the hub that gave the way back its name: the next one says that it is too late, and a rollback can', async () => {
  const cards = (all: ReadonlyArray<{ instance: string; title: string }>) => all.map((c) => ({ id: 'mine', instance: c.instance, title: c.title, tone: 'quiet' as const, blocks: [], actions: [{ id: 'press', label: 'Press' }] }));
  const back: string[] = [], g = ground(), hub = (name: string) => host([thing({ cards, actions: { press: { run: () => ({ undo: () => { back.push(name); } }) } } })], g);
  const one = hub('one'), two = hub('two');
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  await until('read', () => one.inst(id).health === 'ok');
  const { undo } = await one.h.act('thing', { instance: id, card: 'mine', item: null, action: 'press', at: null });
  await one.h.standby();
  await assert.rejects(one.h.undo(undo!), (e: { status?: number }) => e.status === 503);
  two.h.serve();
  await until('taken over', () => two.inst(id)?.health === 'ok');
  await assert.rejects(two.h.undo(undo!), (e: { status?: number; message?: string }) => e.status === 409 && e.message === 'it is too late to undo that');
  assert.deepEqual(back, []);
  await two.h.standby();
  one.h.serve();
  await until('back', () => one.inst(id)?.health === 'ok');
  await one.h.undo(undo!);
  assert.deepEqual(back, ['one']);
});

test('a connection that took the hub down twice while starting is left alone until the owner tries it', async () => {
  const g = ground();
  let reads = 0;
  const p = () => thing({ refresh: async (ctx) => { reads++; ctx.save({ n: reads, by: '' }); } });
  const one = host([p()], g, { release: 'r1' });
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  await until('read', () => one.inst(id).health === 'ok');
  // Two hubs that died without a goodbye: their starts are still on record.
  await one.h.standby();
  g.db.state('plugins.starts', Number).set(`r1 ${id}`, 2);
  const two = host([p()], g, { release: 'r1' });
  two.h.serve();
  await until('held', () => two.inst(id)?.health === 'error');
  assert.equal(reads, 1);
  await two.h.again(id);
  await until('tried', () => two.inst(id).health === 'ok');
  await two.h.standby();
  g.db.state('plugins.starts', Number).set(`r1 ${id}`, 2);
  const next = host([p()], g, { release: 'r2' });
  next.h.serve();
  await until('another release', () => next.inst(id)?.health === 'ok');
});

test('a connection that listens hands over its last news as it closes, and nothing after', async () => {
  let ctx: Ctx | null = null;
  const g = ground();
  const { h, inst } = host([thing({ refresh: undefined, listen: async (c, l) => { ctx = c; c.save({ n: 1, by: '' }); l.ok(); return async () => { await sleep(20); c.save({ n: 2, by: '' }); l.ended(new Error('told to')); }; } })], g);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  await h.standby();
  assert.throws(() => ctx!.save({ n: 3, by: '' }), /over/);
  const next = host([thing({ refresh: undefined, listen: async () => () => undefined })], g);
  next.h.serve();
  await until('taken over, with it', () => JSON.stringify(next.of('thing').cards).includes('"value":"2"'));
});

test('one that hangs as it closes holds nothing up', async () => {
  const { h, inst } = host([thing({ refresh: undefined, listen: async (c, l) => { c.save({ n: 1, by: '' }); l.ok(); return () => new Promise<void>(() => undefined); } })]);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  assert.ok(await within(2000, () => h.standby()));
});

test('what was starting when the hub went down by an error stays on record, and one left alone stays so through a restart', async () => {
  const g = ground();
  let reads = 0;
  const life = async (fatal: boolean) => { const one = host([thing({ refresh: async (ctx) => { reads++; ctx.save({ n: 1, by: '' }); } })], g, { release: 'r1' }); const before = reads; one.h.serve(); await until('read, or left alone', () => reads > before || one.inst(id)?.health === 'error'); await one.h.standby(fatal); };
  const first = host([thing()], g, { release: 'r1' });
  first.h.serve();
  await sleep(1);
  const id = await first.h.create('thing', form());
  await first.h.standby();
  await life(false);
  assert.equal(reads, 1, 'a stop that was asked for counts for nothing');
  await life(true);
  await life(true);
  assert.equal(reads, 3);
  await life(false);
  await life(false);
  assert.equal(reads, 3, 'left alone, whatever restarts after');
  const last = host([thing()], g, { release: 'r1' });
  last.h.serve();
  await until('held', () => last.inst(id)?.health === 'error');
  await last.h.update(id, { values: { where: 'x' } });
  await until('tried', () => last.inst(id).health === 'ok');
  await last.h.standby();
  const after = host([thing()], g, { release: 'r1' });
  after.h.serve();
  await until('starts by itself again', () => after.inst(id)?.health === 'ok');
});

test('while another hub runs the connections none is removed under it, and a form the vault refuses leaves nothing', async () => {
  const g = ground();
  const one = host([thing()], g), two = host([thing()], g);
  one.h.serve();
  await sleep(1);
  const id = await one.h.create('thing', form());
  two.h.serve();
  await sleep(10);
  await assert.rejects(two.h.remove(id), (e: { status?: number }) => e.status === 503);
  await assert.rejects(two.h.create('thing', form()), (e: { status?: number }) => e.status === 503, 'nor is one begun beside it');
  assert.throws(() => two.h.tools(), (e: { status?: number }) => e.status === 503, 'waiting is not «there are no tools»');
  await Promise.all([one.h.standby(), two.h.standby()]);
  const before = g.vault.list().length;
  let saved = 0;
  const vault = { get: g.vault.get.bind(g.vault), list: g.vault.list.bind(g.vault), delete: g.vault.delete.bind(g.vault), put: ((...a: Parameters<typeof g.vault.put>) => { if (++saved > 1) throw new Error('full'); g.vault.put(...a); }) as typeof g.vault.put };
  const twice = thing();
  const three = host([{ ...twice, manifest: { ...twice.manifest, fields: [...twice.manifest.fields, { name: 'second', label: 'Second', kind: 'secret' }] } }], g, { vault });
  three.h.serve();
  await sleep(1);
  await assert.rejects(three.h.create('thing', { values: { where: 'x', token: 'abcd', second: 'efgh' } }), (e: { status?: number }) => e.status === 400);
  assert.equal(g.vault.list().length, before);
});

test('«Try now» while the hub gives the port away starts nothing here', async () => {
  let opened = 0;
  const { h, inst } = host([thing({ refresh: undefined, listen: async (c, l) => { opened++; c.save({ n: 1, by: '' }); l.ok(); return async () => { await sleep(30); }; } })]);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const again = h.again(id), gone = h.standby();
  await Promise.all([again, gone]);
  await sleep(30);
  assert.equal(opened, 1);
});

test('however often it is asked to start again, an account is never open twice, here or on the hub that takes over', async () => {
  const { p, seen } = counted(60);
  const g = ground();
  const { h, inst } = host([p], g);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const first = h.again(id);
  await sleep(10);
  await Promise.all([first, h.again(id)]);
  await until('up again', () => inst(id).health === 'ok');
  assert.deepEqual([seen.most, seen.open], [1, 1]);
  const next = host([p], g), gone = h.standby();
  next.h.serve();
  await sleep(10);
  for (const late of [h.again(id), h.update(id, { values: { where: 'y' } }), h.create('thing', form()), h.remove(id)]) await assert.rejects(late, (e: { status?: number }) => e.status === 503);
  await gone;
  await until('the next one has it', () => next.inst(id)?.health === 'ok');
  assert.deepEqual([seen.most, seen.open], [1, 1]);
});

test('one that is being removed cannot be started again, and a login that ends meanwhile leaves nothing', async () => {
  const { p, seen } = counted(1);
  const g = ground();
  let arrived = () => {};
  const gaveBack: unknown[] = [];
  const slow = new Promise<void>((r) => { arrived = r; });
  const { h, inst } = host([{ ...p, removed: async (c) => { await sleep(60); gaveBack.push(c.secret('token')); }, oauth: { start: (_c, o) => `https://login.example.com/?state=${o.state}`, exchange: async (c) => { await slow; c.saveSecret('token', 'given'); } } }], g);
  h.serve();
  await sleep(1);
  const empty = g.vault.list().length;
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const state = new URL(h.connect(id, 'https://fleet.example.com')!).searchParams.get('state')!;
  const login = h.finish(state, 'code'), removal = h.remove(id);
  assert.ok(!JSON.stringify(h.state()).includes('"label":"here"'), 'its cards say nothing of it any longer');
  await sleep(10);
  assert.equal(inst(id), undefined, 'gone from the page at once');
  for (const late of [h.again(id), h.update(id, { enabled: true }), h.remove(id)]) await assert.rejects(late, (e: { status?: number }) => e.status === 404);
  await removal;
  arrived();
  await assert.rejects(login, (e: { status?: number }) => e.status === 404);
  await sleep(10);
  assert.deepEqual([seen.open, seen.opened, g.vault.list().length, gaveBack], [0, 1, empty, ['secret-here']]);
});

test('a login that ends after this hub gave the port away opens nothing here', async () => {
  const { p, seen } = counted(1);
  const { h, inst } = host([{ ...p, oauth: { start: (_c, o) => `https://login.example.com/?state=${o.state}`, exchange: async (c) => { await sleep(40); c.saveSecret('token', 'given'); } } }]);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const login = h.finish(new URL(h.connect(id, 'https://fleet.example.com')!).searchParams.get('state')!, 'code');
  const refused = assert.rejects(login, (e: { status?: number }) => e.status === 503); // heard from now on: on a busy computer it comes before the standby is over
  await h.standby();
  await refused;
  assert.throws(() => h.connect(id, 'https://fleet.example.com'), (e: { status?: number }) => e.status === 503, 'nor is one begun: the hub that has it now would not know it');
  await sleep(10);
  assert.deepEqual([seen.open, seen.opened], [0, 1]);
});

test('one that is switched off is not what took the hub down', async () => {
  const g = ground();
  const first = host([thing()], g, { release: 'r1' });
  first.h.serve();
  await sleep(1);
  const id = await first.h.create('thing', form());
  await first.h.update(id, { enabled: false });
  await first.h.standby();
  for (let i = 0; i < 3; i++) { const one = host([thing()], g, { release: 'r1' }); one.h.serve(); await sleep(5); assert.equal(one.inst(id).health, 'off'); await one.h.standby(true); }
});

test('one that never finishes opening is not «starting» for ever, and its late answer is closed', async () => {
  let opened = 0, closed = 0, answer: (() => void) | null = null;
  const { h, inst, logs } = host([thing({ refresh: undefined, listen: () => new Promise((yes) => { opened++; answer ??= () => yes(() => { closed++; }); }) })], undefined, { listenMs: 20 });
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('given up', () => inst(id).health === 'error');
  assert.equal(inst(id).detail, 'Fleet stopped it: it took too long');
  assert.ok(inst(id).nextAt, 'and it is tried again');
  assert.ok(logs.some((l) => /NotAllowed \(it took too long\)/.test(l)));
  answer!();
  await until('closed', () => closed === 1);
  assert.equal(opened, 1);
});

test('what a connection that listens had read keeps its age through a restart', async () => {
  const { p } = counted(1);
  const { h, inst } = host([p]);
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await until('up', () => inst(id).health === 'ok');
  const { listen } = p;
  p.listen = async () => { throw new Error('down'); };
  await h.again(id);
  await until('down', () => inst(id).health === 'stale');
  assert.ok(inst(id).at, 'it says when that was');
  p.listen = listen;
});
