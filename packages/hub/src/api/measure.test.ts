// The owner's week over the API (H-12): theirs alone, kept across a restart, and a question of a real link's session counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Measured } from '@fleet/protocol';
import { Measure } from '../measure/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

const cards = {};
const asked = { what: 'Put it online?', why: 'Its tests pass.', options: [{ id: 'now', label: 'Now', cost: 'a minute offline' }, { id: 'later', label: 'Later', cost: 'nothing' }], recommend: 'now', undo: 'One click puts the old one back.' };

test('H-12 AC-2 AC-6: a page\'s report, a card, a question of Claude Code\'s and an act of the supervisor\'s are read back by the owner alone, also after a redeploy', async (t) => {
  const w = await world(undefined, null, undefined, {}, { cards });
  t.after(() => fs.rmSync(w.dir, { recursive: true, force: true }));
  const measure = new Measure(w.hub);
  measure.start();
  measure.serve();
  let was: Measured;
  try {
    const { base, cookie } = await owner(w);
    const { apiToken } = JSON.parse(fs.readFileSync(`${w.dir}/secrets.json`, 'utf8')) as { apiToken: string };
    const call = async <T,>(method: string, path: string, body?: unknown, as: Record<string, string> = { cookie }) => {
      const r = await fetch(`http://${base}${path}`, { method, headers: { ...as, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, data: await r.json() as T };
    };
    const now = Date.now();
    assert.deepEqual(await call('POST', '/api/measure', { zone: 'UTC', looked: [{ page: 'fleet', from: now - 2000, to: now }] }), { status: 200, data: { ok: true } });
    assert.equal((await call('POST', '/api/measure', { zone: 'UTC', looked: 'much' })).status, 400);
    const card = await call<{ id: string }>('POST', '/api/cards', asked);
    await call('POST', `/api/cards/${card.data.id}/answer`, { option: 'now' });
    const n = await w.node('busy');
    n.session('awaiting-permission', { pendingPermission: { tool: 'Bash', summary: 'ls', at: 't1' } });
    await n.heard();
    w.hub.audit('supervisor', 'spawn', {});
    was = (await call<Measured>('GET', '/api/measure')).data;
    assert.deepEqual([was.week.asked, was.week.answered, was.week.acts], [2, 1, 1]);
    // The stretch can have begun on Sunday.
    assert.equal(was.week.seconds + was.before.seconds, 2);
    for (const method of ['GET', 'POST']) assert.equal((await call(method, '/api/measure', method === 'POST' ? { zone: 'UTC', looked: [] } : undefined, { authorization: `Bearer ${apiToken}` })).status, 403);
    const { events } = (await call<{ events: Array<{ kind: string }> }>('GET', '/api/audit')).data;
    assert.ok(!events.some((e) => e.kind.includes('measure')), 'a report is no act');
  } finally { measure.standby(); measure.stop(); await w.done(true); }
  const r = await world(w.dir);
  try {
    const { base, cookie } = await owner(r);
    assert.deepEqual(await (await fetch(`http://${base}/api/measure`, { headers: { cookie } })).json(), was);
  } finally { await r.done(true); }
});

test('H-12 AC-6 AC-2: what a computer refuses of the supervisor\'s is no act, and the question the owner then answers in its terminal is theirs', async (t) => {
  const no = 'It asks for more than one thing at once', refuse: Record<string, string> = { 'session.answer': no, 'session.interrupt': no, 'session.input': no, 'session.handoff': no };
  const w = await world();
  const measure = new Measure(w.hub);
  measure.start();
  measure.serve();
  t.after(async () => { measure.standby(); measure.stop(); await w.done(); });
  const { base } = await owner(w);
  const { apiToken } = JSON.parse(fs.readFileSync(`${w.dir}/secrets.json`, 'utf8')) as { apiToken: string };
  const hers = async (method: string, path: string, body?: unknown) => (await fetch(`http://${base}/api/sessions/s-n1${path}`, { method, headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).status;
  const counts = () => { const { asked, answered, acts } = measure.read().week; return [asked, answered, acts]; };
  const n = await w.node('busy', { refuse, accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }] });
  n.session('busy', { grant: 'drive' });
  await n.heard();
  assert.notEqual(await hers('POST', '/interrupt', {}), 200);
  assert.notEqual(await hers('POST', '/keys', { keys: ['down'] }), 200);
  assert.notEqual(await hers('POST', '/handoff', { accountId: 'a3' }), 200);
  assert.deepEqual(n.calls.map((c) => c.method), ['session.interrupt', 'session.input', 'session.handoff'], 'each was asked of its computer');
  assert.deepEqual(counts(), [0, 0, 0]);
  const asks = async (at: string) => { n.session('awaiting-permission', { grant: 'drive', pendingPermission: { tool: 'Bash', summary: 'ls', at } }); await n.heard(); await hers('GET', '/asks'); };
  await asks('t1');
  assert.notEqual(await hers('POST', '/answer', { choice: 1 }), 200);
  await w.hub.type(w.hub.sessions.get('s-n1')!, '1').catch(() => undefined);
  n.session('busy', { grant: 'drive' });
  await n.heard();
  assert.deepEqual(counts(), [1, 1, 0]);
  // And what it does take is hers.
  for (const k of Object.keys(refuse)) delete refuse[k];
  await sleep(300); // the owner is not writing there any more (world: 200 ms)
  await asks('t2');
  assert.equal(await hers('POST', '/answer', { choice: 1 }), 200);
  n.session('busy', { grant: 'drive' });
  await n.heard();
  assert.equal(await hers('POST', '/interrupt', {}), 200);
  assert.deepEqual(counts(), [1, 1, 2]);
});

test('H-12 AC-6 AC-2: a question whose dialog was read before its hook is one also when the hub restarts while it is open', async (t) => {
  const pendingPermission = { tool: 'Bash', summary: 'npm test', at: 't2', seenAt: 't1' };
  const w = await world();
  t.after(() => fs.rmSync(w.dir, { recursive: true, force: true }));
  const a = new Measure(w.hub);
  a.start();
  a.serve();
  const n = await w.node('busy');
  n.session('awaiting-permission', { pendingPermission });
  await n.heard();
  assert.equal(a.read().week.asked, 1);
  a.standby();
  a.stop();
  await w.done(true);
  const r = await world(w.dir), b = new Measure(r.hub);
  b.start();
  b.serve();
  try {
    assert.deepEqual(r.hub.sessions.get('s-n1')?.pendingPermission, pendingPermission);
    r.hub.bus.emit('changed'); // before its computer is back
    assert.equal(b.read().week.asked, 1);
  } finally { b.standby(); b.stop(); await r.done(true); }
});

test('H-12 AC-6: a dialog that was read before its hook came is one question, though the hook gives it another time', async (t) => {
  const w = await world();
  const measure = new Measure(w.hub);
  measure.start();
  measure.serve();
  t.after(async () => { measure.standby(); measure.stop(); await w.done(); });
  const n = await w.node('busy');
  n.session('awaiting-permission', { pendingPermission: { tool: 'Bash', summary: 'npm', at: 't1' } });
  n.session('awaiting-permission', { pendingPermission: { tool: 'Bash', summary: 'npm test', at: 't2', seenAt: 't1' } });
  n.session('busy');
  await n.heard();
  assert.deepEqual([measure.read().week.asked, measure.read().week.answered], [1, 1]);
});
