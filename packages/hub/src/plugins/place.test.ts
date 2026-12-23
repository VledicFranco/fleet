// A connection's domain and what it is for (E-5), kept on its own record: through an edit, a restart and a hub of another
// release, with its secret in the vault alone; and how the host tells its accounts to the list over all of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { z } from '@fleet/plugin-kit';
import { HttpError } from '../errors.ts';
import { form, ground, host, thing, until } from './host.testkit.ts';

/** A row as the release before E-5 parsed one, kept here as it was. */
const Before = z.object({ id: z.string(), plugin: z.string(), title: z.string(), enabled: z.boolean(), words: z.enum(['kept', 'summary', 'lysica']), config: z.record(z.string(), z.unknown()), secrets: z.array(z.string()), createdAt: z.string() });
const raw = (g: ReturnType<typeof ground>) => g.db.state('plugins.connections', (v) => v as Record<string, unknown>);
const place = { domain: 'bakery', purpose: 'orders of the bakery' };

test('E-5 AC-1: a connection keeps its domain, its kind, how it is reached and its grant, and its secret is in the vault and nowhere else', async () => {
  const g = ground();
  const { h, inst } = host([thing({ manifest: { ...thing().manifest, kind: 'shop' } })], g);
  await h.serve();
  const id = await h.create('thing', { ...form(), place });
  await until('it was read', () => inst(id).health === 'ok');
  assert.deepEqual(h.accounts(), { accounts: [{ id, title: 'here', kind: 'shop', ...place, reach: { by: 'plugin', plugin: 'thing', health: 'ok', words: 'kept', tools: ['thing_count'] } }] });
  assert.deepEqual([inst(id).domain, inst(id).purpose], [place.domain, place.purpose], 'the owner\'s page is told the same');
  assert.equal(g.vault.list().filter((s) => g.vault.get(s.name) === 'secret-here').length, 1);
  assert.ok(!JSON.stringify([raw(g).get(id), h.accounts(), h.state()]).includes('secret-here'));
  await h.standby();
  g.close();
  for (const f of fs.readdirSync(g.at)) assert.ok(!fs.readFileSync(path.join(g.at, f)).includes('secret-here'), `${f}: not in the clear on disk`);
});

test('E-5 AC-1: an edit changes only what it names, null takes the domain and the purpose away, and Lysica then reads the plugin\'s own summary', async () => {
  const { h, inst } = host([thing()]);
  await h.serve();
  const id = await h.create('thing', { ...form(), place });
  await h.update(id, { words: 'lysica' });
  assert.deepEqual([inst(id).domain, inst(id).purpose], [place.domain, place.purpose]);
  await h.update(id, { place: { domain: 'home' } });
  assert.deepEqual([h.domainOf(id), inst(id).purpose], ['home', place.purpose]);
  await h.update(id, { place: { domain: null, purpose: null } });
  assert.deepEqual([h.domainOf(id), 'purpose' in inst(id)], [undefined, false]);
  assert.deepEqual(h.accounts().accounts.map((a) => [a.kind, a.domain, a.purpose, a.reach.by === 'plugin' && a.reach.words]), [['other', null, 's', 'lysica']]);
});

test('E-5 AC-1: a name shaped like a secret is refused, one it had already stays, and an edit tells by name what it made different', async () => {
  const g = ground();
  raw(g).set('c0', { id: 'c0', plugin: 'thing', title: 'pwd: hunter22', enabled: false, words: 'kept', config: { where: 'x' }, secrets: [], createdAt: '2026-01-01T00:00:00.000Z' });
  const { h, inst } = host([thing()], g);
  await h.serve();
  const refused = (e: unknown) => e instanceof HttpError && e.status === 400 && /keep it in the vault/.test(e.message) && !e.message.includes('hunter');
  await assert.rejects(h.create('thing', { ...form(), title: 'mail password: hunter22' }), refused);
  assert.equal(raw(g).count(), 1);
  await assert.rejects(h.update('c0', { title: 'token=hunter22' }), refused);
  assert.deepEqual(await h.update('c0', { title: 'pwd: hunter22', words: 'summary', place: { purpose: 'orders' } }), ['purpose']);
  assert.deepEqual([inst('c0').title, await h.update('c0', { title: 'Mail', place: { domain: 'home', purpose: 'orders' } }), inst('c0').title], ['pwd: hunter22', ['title', 'domain'], 'Mail']);
});

test('E-5 AC-1: what is stored today loads as it is, a hub of the release before reads the new record, and what a later one added stays through an edit', async () => {
  const g = ground();
  const old = { id: 'c0', plugin: 'thing', title: 'Old', enabled: false, words: 'summary', config: { where: 'x' }, secrets: [], createdAt: '2026-01-01T00:00:00.000Z' };
  raw(g).set('c0', old);
  raw(g).set('c1', { ...old, id: 'c1', title: 'Later', ...place, colour: 'red' });
  const { h, inst } = host([thing()], g);
  await h.serve();
  assert.deepEqual(h.accounts().accounts.map((a) => [a.id, a.title, a.domain]), [['c0', 'Old', null], ['c1', 'Later', 'bakery']]);
  assert.deepEqual(raw(g).get('c0'), old, 'nothing was written over it');
  assert.ok(!('domain' in inst('c0')));
  await h.update('c1', { title: 'Renamed' });
  assert.deepEqual(raw(g).get('c1'), { ...old, id: 'c1', title: 'Renamed', ...place, colour: 'red' });
  assert.equal(Before.parse(raw(g).get('c1')).title, 'Renamed');
});

test('E-5 AC-3: the list has every account the owner connected, before this hub runs them and when this release lacks their plugin, never what is always there or on its way out', async () => {
  const g = ground();
  const row = { title: 'Mine', enabled: true, words: 'kept', config: { where: 'x' }, secrets: [], createdAt: '2026-01-01T00:00:00.000Z', domain: 'bakery' };
  raw(g).set('c0', { ...row, id: 'c0', plugin: 'thing' });
  raw(g).set('c1', { ...row, id: 'c1', plugin: 'gone', purpose: 'the old till' });
  let free: (() => void) | null = null;
  const revoking = thing({ removed: () => new Promise<void>((r) => { free = r; }) });
  const single = thing({ manifest: { ...thing().manifest, id: 'pins', multiple: false, fields: [] } });
  const { h } = host([revoking, single], g);
  const brief = () => h.accounts().accounts.map((a) => [a.id, a.kind, a.purpose, a.reach.by === 'plugin' && [a.reach.health, a.reach.tools.length]]);
  const lost = ['c1', 'other', 'the old till', ['off', 0]];
  assert.deepEqual(brief(), [['c0', 'other', 's', ['starting', 1]], lost], 'on standby');
  await h.serve();
  assert.deepEqual(brief().map(([id]) => id), ['c0', 'c1'], 'nobody connected the one that is always there');
  const removal = h.remove('c0');
  assert.deepEqual(brief(), [lost], 'gone from the list at once');
  await until('it is giving its access back', () => free);
  assert.deepEqual(brief(), [lost]);
  free!();
  await removal;
  assert.deepEqual(brief(), [lost]);
  await h.remove('c1');
  assert.deepEqual([h.accounts(), raw(g).count()], [{ accounts: [] }, 1], 'the row of the one that is always there stays');
  assert.deepEqual(host([thing()], { ...ground(), vault: null } as never).h.accounts(), { accounts: [], left: 'vault-closed' });
});
