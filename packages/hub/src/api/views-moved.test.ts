// What becomes of a session that works in another's browser when it is moved to another account or started again (ADR-040 §5, §6),
// through the hub's routes and its own rotation, against the stand-in node of views.testkit.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { until } from './world.testkit.ts';
import { OBSERVED, spawned, TOUCHED, viewWorld } from './views.testkit.ts';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Node = Awaited<ReturnType<typeof viewWorld>>['node'];
const moves = (node: Node) => node.calls.filter((c) => c.method === 'session.handoff').length;

test('ADR-040 §6, P-5: the hub\'s own rotation moves a helper that works in a browser on a named profile the owner has closed to agents since, though Lysica put it there: one that joined holds no profile, and is in that browser already', async () => {
  const helper = spawned({ grant: 'drive', browser: { profile: 'gmail', join: 's-n1' }, spawnId: undefined });
  const { w, node, call, apiToken, done } = await viewWorld({ browser: { profile: 'gmail' }, results: { 'session.spawn': helper, 'session.handoff': { ...helper, accountId: 'a3' } } });
  try {
    const open = (agents: boolean) => call('POST', '/api/vault/profiles/n1/gmail', { body: { agents } });
    assert.equal((await open(true)).status, 200);
    node.session('idle', { browser: { profile: 'gmail' }, grant: 'drive' });
    await node.heard();
    const started = await call('POST', '/api/sessions', { auth: apiToken, body: { nodeId: 'n1', cwd: '/w', browser: { profile: null, join: 's-n1' } } });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(w.db.profiles.chosenBy('s-new'), 'supervisor');
    assert.equal((await open(false)).status, 200);
    // It runs out, and rotates itself.
    node.send({ t: 'session', session: { ...helper, state: 'limited', autoRotate: true } });
    await until('the hub to move it', () => moves(node) === 1);
    assert.equal(w.db.recentEvents(100).some((e) => e.kind === 'rotation.unavailable'), false, 'nothing gave up');
  } finally { await done(); }
});

test('ADR-040 §6: Lysica moves a helper of hers that runs to another account whatever happened since in the browser it works in, where it is already and stays; not while the owner holds that browser, and one that has ended only as its start would be judged now', async () => {
  const helper = spawned({ id: 's-join', state: 'limited', grant: 'drive', browser: { profile: null, join: 's-n1' } });
  const { node, call, apiToken, done } = await viewWorld({ results: { 'session.handoff': { ...helper, state: 'idle', accountId: 'a3' } } });
  try {
    // The owner has had their hands in that browser since she started her helper there.
    const says = (state: SessionInfo['state'], held = false) => {
      node.session('idle', { browser: { profile: null }, grant: 'drive', browsing: { site: 'bank.example', held, touched: true } });
      node.send({ t: 'session', session: { ...helper, state } });
      return node.heard();
    };
    const hers = () => call('POST', '/api/sessions/s-join/handoff', { auth: apiToken, body: { accountId: 'a3' } });
    await says('limited');
    const moved = await hers();
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    await says('limited', true);
    assert.equal((await hers()).status, 409, 'not under the owner\'s hand');
    await says('exited');
    assert.deepEqual(await hers(), { status: 403, body: { error: TOUCHED } }, 'a start is judged as a start');
    assert.equal(moves(node), 1);
  } finally { await done(); }
});

test('ADR-040 §6: Lysica starts an ended helper again neither where the session it joined runs without a browser just now and she may no longer act there, nor where this hub cannot read what that session\'s computer tells of it', async () => {
  const helper = spawned({ id: 's-join', state: 'exited', grant: 'drive', browser: { profile: null, join: 's-n1' } });
  const { node, call, apiToken, done } = await viewWorld({ results: { 'session.handoff': { ...helper, state: 'idle', accountId: 'a3' } } });
  try {
    const hers = (id = 's-join') => call('POST', `/api/sessions/${id}/handoff`, { auth: apiToken, body: { accountId: 'a3' } });
    // Its automatic browser could not be made ready at this start: its next start has one again, and the helper is in it with nobody asked.
    node.session('idle', { browser: null, grant: 'observe' });
    node.send({ t: 'session', session: helper });
    await node.heard();
    assert.deepEqual(await hers(), { status: 403, body: { error: OBSERVED } });
    // A session of a release newer than this hub's: it is there and may run, and nothing of it can be judged.
    node.send({ t: 'session', session: { ...spawned({ id: 's-odd', grant: 'drive', browser: { profile: null } }), state: 'a-state-of-tomorrow' } });
    node.send({ t: 'session', session: { ...helper, id: 's-far', browser: { profile: null, join: 's-odd' } } });
    await node.heard();
    const unread = await hers('s-far');
    assert.deepEqual([unread.status, /cannot read what its computer tells of the session whose browser it joined/.test(String(unread.body.error))], [503, true]);
    assert.equal(moves(node), 0, 'refused before its computer was asked');
    node.session('idle', { browser: null, grant: 'drive' });
    await node.heard();
    assert.equal((await hers()).status, 200, 'where she drives it, it starts, and finds a browser once there is one');
  } finally { await done(); }
});

test('ADR-040 §6: Lysica starts a helper in her own browser right after the owner wrote to her: their words are the order itself, not them at work in her session; while they hold her browser it waits', async () => {
  const lys = spawned({ id: 's-lys', name: 'Lysica', role: 'supervisor', browser: { profile: null } });
  const { w, node, call, apiToken, done } = await viewWorld({ results: { 'session.spawn': spawned({ browser: { profile: null, join: 's-lys' }, spawnId: undefined }) } });
  try {
    const hers = () => call('POST', '/api/sessions', { auth: apiToken, body: { nodeId: 'n1', accountId: 'a2', cwd: '/w', browser: { profile: null, join: 's-lys' } } });
    node.send({ t: 'session', session: lys });
    await node.heard();
    const wrote = await call('POST', '/api/sessions/s-lys/prompt', { body: { text: 'start a helper in your browser that fills in this form' } });
    assert.equal(wrote.status, 200, JSON.stringify(wrote.body));
    const started = await hers();
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(w.db.profiles.chosenBy('s-new'), null, 'an isolated browser has no chooser, joined or not: nothing of it is the owner\'s to close later');
    node.send({ t: 'session', session: { ...lys, browsing: { site: 'forms.example', held: true } } });
    await node.heard();
    assert.deepEqual(await hers(), { status: 409, body: { error: 'the owner holds that browser: a helper in it waits until they hand it back' } });
  } finally { await done(); }
});

test('ADR-040 §5: a session whose move waited for the owner\'s hand stays on its account if they switched its auto-rotate off meanwhile', async () => {
  const { node, done } = await viewWorld({ results: { 'session.handoff': spawned({ id: 's-n1', accountId: 'a3' }) } });
  try {
    const says = async (state: SessionInfo['state'], held: boolean, autoRotate: boolean) => { node.session(state, { autoRotate, browser: { profile: null }, browsing: { site: 'bank.example', held } }); await node.heard(); await pause(50); };
    await says('busy', true, true);
    await says('limited', true, true);
    await says('limited', true, false);
    await says('limited', false, false);
    await pause(200);
    assert.equal(moves(node), 0, 'the hub does not do what the owner has just switched off');
  } finally { await done(); }
});

test('ADR-040 §5: a session whose move waited for the owner\'s hand is moved as well when the hold ends because that browser closed', async () => {
  const { node, done } = await viewWorld({ results: { 'session.handoff': spawned({ id: 's-n1', accountId: 'a3' }) } });
  try {
    const says = async (state: SessionInfo['state'], browsing: SessionInfo['browsing']) => { node.session(state, { autoRotate: true, browser: { profile: null }, browsing }); await node.heard(); };
    await says('busy', { site: 'bank.example', held: true });
    await says('limited', { site: 'bank.example', held: true });
    await pause(100);
    assert.equal(moves(node), 0, 'not under their hand');
    await says('limited', null);
    await until('moved once the browser is gone', () => moves(node) === 1);
  } finally { await done(); }
});
