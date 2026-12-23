// The owner's week over the API (H-12): theirs alone, kept across a restart, and a question of a real link's session counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AskedCard, DecisionCard, Measured } from '@fleet/protocol';
import { Measure } from '../measure/index.ts';
import { hubFeatures } from './features.ts';
import { arrived, owner, sleep, until, world } from './world.testkit.ts';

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
    assert.deepEqual([was.week.asked, was.week.answered, was.week.acts, was.week.uncarded], [2, 1, 1, 1]);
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

/**
 * A hub with Lysica's session in `state`, and the owner's week as the hub runs it; `measured` false: a hub of a release from before it.
 * `now` is its card desk's clock, `note` what her computer answers to a note typed to her.
 */
async function lysicas(dir?: string, state: 'idle' | 'busy' = 'idle', measured = true, { now, note }: { now?: () => number; note?: object } = {}) {
  const w = await world(dir, null, undefined, { humanActiveMs: 0 }, { cards: { now } }), measure = hubFeatures(w.hub, { cards: w.cards }).find((f) => f.name === 'measure')!;
  if (measured) { measure.start?.(); measure.serve?.(); }
  const n = await w.node('idle', note ? { results: { 'session.note': note } } : {});
  n.session(state, { role: 'supervisor', name: 'Lysica' });
  await n.heard();
  const { base, cookie } = await owner(w);
  const { apiToken } = JSON.parse(fs.readFileSync(`${w.dir}/secrets.json`, 'utf8')) as { apiToken: string };
  const post = async <T,>(headers: Record<string, string>, path: string, body: unknown) => (await fetch(`http://${base}${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<T>;
  return {
    w, n,
    hers: () => post<AskedCard>({ authorization: `Bearer ${apiToken}` }, '/api/cards', asked),
    tap: (id: string) => post({ cookie }, `/api/cards/${id}/answer`, { option: 'now' }),
    hook: async (kind: string, data: object = {}) => { n.send({ t: 'event', event: { at: new Date().toISOString(), kind, sessionId: 's-n1', actor: null, data } }); await n.heard(); },
    act: () => w.hub.audit('supervisor', 'spawn', {}),
    counts: () => { const { asked, answered, acts, uncarded } = new Measure(w.hub).read().week; return [asked, answered, acts, uncarded]; },
    end: async (keep: boolean) => { if (measured) { measure.standby?.(false); measure.stop?.(); } n.close(); await w.done(keep); },
  };
}

test('H-12 AC-2 AC-6: a card of Lysica\'s own is asked once and answered once, however often she asks, the owner taps or the hub restarts; what she does for the answer is not without a card', async (t) => {
  const a = await lysicas();
  t.after(() => fs.rmSync(a.w.dir, { recursive: true, force: true }));
  let id = '';
  try {
    a.act();
    ({ id } = await a.hers());
    assert.equal((await a.hers()).id, id);
    assert.deepEqual(a.counts(), [1, 0, 1, 1]);
  } finally { await a.end(true); }
  const b = await lysicas(a.w.dir);
  try {
    assert.equal((await b.hers()).id, id);
    assert.deepEqual(b.counts(), [1, 0, 1, 1]);
    await b.tap(id);
    await b.tap(id);
    const note = String((await arrived(b.n, 'session.note')).params.text);
    await b.hook('hook.UserPromptSubmit', { prompt: note });
    await until('the card to be told', () => b.w.cards!.get(id).told === 'told');
    b.act();
    assert.deepEqual(b.counts(), [1, 1, 2, 1]);
  } finally { await b.end(true); }
  const c = await lysicas(a.w.dir); // in the middle of her turn
  try {
    await c.tap(id);
    c.act();
    assert.deepEqual(c.counts(), [1, 1, 3, 1]);
    await c.hook('hook.Stop');
    await c.w.hub.prompts.submit(c.w.hub.sessions.get('s-n1')!, 'and now the garden', 'human');
    await c.hook('hook.UserPromptSubmit', { prompt: 'and now the garden' });
    c.act();
    assert.deepEqual(c.counts(), [1, 1, 4, 2]);
  } finally { await c.end(true); }
});

test('H-12 AC-2: a card told by a hub that does not count, between two that do, holds her acts only until her next turn stopped and the prompt after it', async (t) => {
  const a = await lysicas(undefined, 'busy'); // she cannot hear it yet
  t.after(() => fs.rmSync(a.w.dir, { recursive: true, force: true }));
  let id = '';
  try {
    ({ id } = await a.hers());
    await a.tap(id);
    a.act();
    await a.hook('hook.Stop');
    await a.hook('hook.UserPromptSubmit', { prompt: 'x' });
    assert.deepEqual([a.counts(), a.w.cards!.get(id).told], [[1, 1, 1, 0], 'waiting']);
  } finally { await a.end(true); }
  const old = await lysicas(a.w.dir, 'idle', false);
  try {
    await old.w.cards!.tick();
    await until('the card to be told', () => old.w.cards!.get(id).told === 'told');
  } finally { await old.end(true); }
  const b = await lysicas(a.w.dir);
  const says = async (prompt: string) => { await b.w.hub.prompts.submit(b.w.hub.sessions.get('s-n1')!, prompt, 'human'); await b.hook('hook.UserPromptSubmit', { prompt }); };
  try {
    b.act();
    assert.deepEqual(b.counts(), [1, 1, 2, 0], 'she may be at it');
    await b.hook('hook.Stop');
    await says('and now the garden');
    b.act();
    assert.deepEqual(b.counts(), [1, 1, 3, 1]);
  } finally { await b.end(true); }
});

test('H-12 AC-2: an answer given up on, and given back as she asks the same again, is one she may act on, though what it held had ended', async (t) => {
  const clock = { t: Date.now() };
  const a = await lysicas(undefined, 'idle', true, { now: () => clock.t, note: { accepted: false } });
  t.after(() => fs.rmSync(a.w.dir, { recursive: true, force: true }));
  const says = async (prompt: string) => { await a.w.hub.prompts.submit(a.w.hub.sessions.get('s-n1')!, prompt, 'human'); await a.hook('hook.UserPromptSubmit', { prompt }); };
  const card = (): DecisionCard => a.w.cards!.get(id);
  let id = '';
  try {
    ({ id } = await a.hers());
    await a.tap(id);
    for (let i = 0; i < 5; i++) { await a.w.cards!.tick(); clock.t += 5 * 60_000; }
    assert.equal(card().told, 'lost');
    await a.hook('hook.Stop');
    await says('and now the garden');
    a.act();
    assert.deepEqual(a.counts(), [1, 1, 1, 1], 'nothing holds it any more');
    const again = await a.hers();
    assert.deepEqual([again.id, again.already, again.answer?.option, card().told], [id, true, 'now', 'told']);
    a.act();
    assert.deepEqual(a.counts(), [1, 1, 2, 1], 'she has the yes now');
    await a.hook('hook.Stop');
    await says('and the roof');
    a.act();
    assert.deepEqual(a.counts(), [1, 1, 3, 2]);
  } finally { await a.end(true); }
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
