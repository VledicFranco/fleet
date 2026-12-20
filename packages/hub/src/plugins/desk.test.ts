// Who reads for a plugin: the next computer when one cannot, one reading at a time, and a limit on Lysica's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NeedsSetup, z } from '@fleet/plugin-kit';
import { HttpError, nodeError } from '../errors.ts';
import { Db } from '../store/index.ts';
import { ReaderDesk, type Readers } from './desk.ts';
import { form, ground, host, sleep, thing, until } from './host.testkit.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-desk-'));
const db = new Db(dir);
test.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const request = { instructions: 'Sum up.', notes: [{ ref: 'r1', text: 'hello' }] };
const who = { actor: 'human' as const, plugin: 'slack', instance: 'c1', signal: new AbortController().signal, until: Infinity };
const ANSWER = { answer: '```json\n{"items":[{"notes":[1],"gist":"a greeting"}]}\n```' };
const hub = (o: Partial<Readers> = {}): Readers => ({ candidates: () => [{ nodeId: 'old', accountId: 'a1' }, { nodeId: 'empty', accountId: null }, { nodeId: 'new', accountId: 'a2' }], ask: async (nodeId) => { if (nodeId === 'old') throw new Error('unknown method account.read'); return ANSWER; }, audit: () => undefined, ...o });

test('a computer that cannot read is passed over, and each try is audited without a word of the notes', async () => {
  const audits: unknown[] = [];
  const r = await new ReaderDesk(hub({ audit: (_a, d) => audits.push(d) }), db, { model: 'haiku' }).read(request, who);
  assert.deepEqual(r, { items: [{ refs: ['r1'], gist: 'a greeting' }] });
  assert.deepEqual(audits.map((a) => (a as { nodeId: string }).nodeId), ['old', 'new']);
  assert.ok(!JSON.stringify(audits).includes('hello'));
});

test('a computer still at an earlier reading is passed over; with no other it says to ask again, and then it is asked again', async () => {
  const busy = new Set(['one']), asked: string[] = [];
  const desk = (...nodes: string[]) => new ReaderDesk(hub({ candidates: () => nodes.map((nodeId) => ({ nodeId, accountId: 'a' })), ask: async (n) => { asked.push(n); if (busy.has(n)) throw nodeError('a reader is already running on this computer'); return ANSWER; } }), db, { model: 'haiku' });
  assert.equal((await desk('one', 'two').read(request, who)).items.length, 1);
  const alone = desk('one');
  await assert.rejects(alone.read(request, who), (e) => e instanceof NeedsSetup && /still at an earlier summary\. Ask again in a few minutes$/.test(e.message));
  busy.clear();
  assert.equal((await alone.read(request, who)).items.length, 1);
  assert.deepEqual(asked, ['one', 'two', 'one', 'one']);
});

test('with nobody to read, it says so', async () => {
  await assert.rejects(new ReaderDesk(hub({ candidates: () => [] }), db, { model: 'haiku' }).read(request, who), (e) => e instanceof NeedsSetup && /no Claude account/.test(e.message));
});

test('a Windows computer is not asked: nothing is spent or audited, and it says why', async () => {
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-desk-win-')), store = new Db(own), asked: string[] = [];
  const windows = { nodeId: 'pc', accountId: 'a', windows: true };
  const desk = (...more: ReturnType<Readers['candidates']>) => new ReaderDesk(hub({ candidates: () => [windows, ...more], ask: async (n) => { asked.push(n); return ANSWER; }, audit: () => asked.push('audit') }), store, { model: 'haiku' });
  try {
    for (let i = 0; i < 61; i++) await assert.rejects(desk().read(request, { ...who, actor: 'supervisor' }), (e) => e instanceof NeedsSetup && /runs Windows/.test(e.message));
    assert.deepEqual(asked, []);
    await desk({ nodeId: 'new', accountId: 'b' }).read(request, { ...who, actor: 'supervisor' });
    assert.deepEqual(asked, ['new', 'audit'], 'on record once it was not refused');
  } finally { store.close(); fs.rmSync(own, { recursive: true, force: true }); }
});

test('a summary that every computer refuses, still at an earlier one, costs nothing of her sixty and is not audited', async () => {
  const own = fs.mkdtempSync(path.join(dir, 'busy-')), store = new Db(own), audited: string[] = [];
  const busy = new Set(['one', 'two']);
  const desk = new ReaderDesk(hub({
    candidates: () => ['one', 'two'].map((nodeId) => ({ nodeId, accountId: 'a' })),
    ask: async (n) => { if (busy.has(n)) throw nodeError('a reader is already running on this computer'); throw new Error('its account ran out'); },
    audit: (_a, d) => audited.push(String(d.nodeId)),
  }), store, { model: 'haiku' });
  const spent = () => store.state('plugins.reads', (v) => v as string[]).get('supervisor')?.length ?? 0;
  const ask = () => desk.read(request, { ...who, actor: 'supervisor' });
  try {
    for (let i = 0; i < 61; i++) await assert.rejects(ask(), (e) => e instanceof NeedsSetup && /Ask again in a few minutes$/.test(e.message));
    assert.deepEqual([spent(), audited], [0, []]);
    busy.delete('two');
    await assert.rejects(ask(), /did not answer/);
    assert.deepEqual([spent(), audited], [1, ['two']], 'the second took it: one is spent, and only that one is on record');
    busy.add('two');
    await assert.rejects(ask(), /Ask again/);
    assert.equal(spent(), 1, 'only its own count is taken back');
  } finally { store.close(); }
});

test('one at a time, and a failed one does not stop the next', async () => {
  let now = 0, most = 0, first = true;
  const desk = new ReaderDesk(hub({ candidates: () => [{ nodeId: 'new', accountId: 'a' }], ask: async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 10)); now--; if (first) { first = false; return { answer: 'nonsense' }; } return ANSWER; } }), db, { model: 'haiku' });
  const all = await Promise.allSettled([desk.read(request, who), desk.read(request, who), desk.read(request, who)]);
  assert.deepEqual([all.map((x) => x.status), most], [['rejected', 'fulfilled', 'fulfilled'], 1]);
});

test('Lysica may ask for sixty a day, whatever restarts; the owner for as many as they like', async () => {
  let at = new Date('2026-12-19T10:00:00Z');
  const desk = () => new ReaderDesk(hub(), db, { model: 'haiku', now: () => at });
  for (let i = 0; i < 60; i++) await desk().read(request, { ...who, actor: 'supervisor' });
  await assert.rejects(desk().read(request, { ...who, actor: 'supervisor' }), (e) => e instanceof HttpError && e.status === 429);
  await desk().read(request, who);
  at = new Date('2026-12-20T10:00:01Z');
  await desk().read(request, { ...who, actor: 'supervisor' });
});

test('past her sixty she is told that it is Fleet\'s limit and when the next is free, not that the chat asked to slow down', async () => {
  const g = ground(), now = new Date('2026-12-19T10:00:00Z');
  const desk = new ReaderDesk(hub(), g.db, { model: 'haiku', now: () => now });
  const { h, inst } = host([thing({ tools: { sum: { description: 'd', input: z.object({}), effect: 'read', words: false, run: async ([c]) => ({ facts: { read: (await c.read(request)).items.length } }) } } })], g, { read: (r, w) => desk.read(r, w) });
  h.serve();
  await sleep(1);
  const id = await h.create('thing', form());
  await h.update(id, { words: 'summary' });
  await until('up', () => inst(id).health === 'ok');
  g.db.state('plugins.reads', (v) => v).set('supervisor', Array.from({ length: 60 }, (_, i) => new Date(now.getTime() - 3_600_000 + i).toISOString()));
  await assert.rejects(h.callTool('thing_sum', {}, 'supervisor'), (e) => e instanceof HttpError && e.status === 429 && /Fleet allows .* 60 summaries .*2026-12-20T09:00:00/.test(e.message));
  assert.match(await h.callTool('thing_sum', {}, 'human'), /"read": 1/, 'the owner asks for as many as they like');
});

test('what nobody waits for any more is not read, and costs nothing of her sixty', async () => {
  let asked = 0;
  const store = fs.mkdtempSync(path.join(dir, 'own-'));
  const own = new Db(store);
  const desk = new ReaderDesk(hub({ ask: async () => { asked++; return ANSWER; } }), own, { model: 'haiku' });
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(desk.read(request, { ...who, actor: 'supervisor', signal: gone.signal }), NeedsSetup);
  await assert.rejects(desk.read(request, { ...who, actor: 'supervisor', until: Date.now() + 5000 }), /took all the time/);
  await assert.rejects(new ReaderDesk(hub({ candidates: () => [] }), own, { model: 'haiku' }).read(request, { ...who, actor: 'supervisor' }), NeedsSetup);
  assert.deepEqual([asked, own.state('plugins.reads', (v) => v).count()], [0, 0]);
  own.close();
});
