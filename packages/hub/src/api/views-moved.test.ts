// What becomes of a session that works in another's browser when it is moved to another account or started again (ADR-040 §5, §6),
// through the hub's routes and its own rotation, against the stand-in node of views.testkit.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { until, world } from './world.testkit.ts';
import { JOIN, OBSERVED, spawned, TOUCHED, viewWorld } from './views.testkit.ts';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Node = Awaited<ReturnType<typeof viewWorld>>['node'];
const moves = (node: Node) => node.calls.filter((c) => c.method === 'session.handoff').length;

test('ADR-010 §7, ADR-040 §6: a helper Lysica put into a browser on a named profile is not started there again once the owner has closed that profile to agents, though it runs: the hub\'s own rotation leaves it as it is and says why, her handoff is refused, the owner\'s moves it; once the profile is open again the rotation moves it', async () => {
  const helper = spawned({ grant: 'drive', browser: { profile: 'gmail', join: 's-n1' }, spawnId: undefined });
  const { w, node, call, apiToken, done } = await viewWorld({ browser: { profile: 'gmail' }, results: { 'session.spawn': helper, 'session.handoff': { ...helper, accountId: 'a3' } } });
  try {
    const open = (agents: boolean) => call('POST', '/api/vault/profiles/n1/gmail', { body: { agents } });
    const gaveUp = () => w.db.recentEvents(100).filter((e) => e.kind === 'rotation.unavailable');
    const runsOut = (more: Partial<SessionInfo> = {}) => node.send({ t: 'session', session: { ...helper, state: 'limited', autoRotate: true, ...more } });
    const hers = () => call('POST', '/api/sessions/s-new/handoff', { auth: apiToken, body: { accountId: 'a3' } });
    assert.equal((await open(true)).status, 200);
    node.session('idle', { browser: { profile: 'gmail' }, grant: 'drive' });
    await node.heard();
    const started = await call('POST', '/api/sessions', { auth: apiToken, body: { nodeId: 'n1', cwd: '/w', browser: { profile: null, join: 's-n1' } } });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(w.db.profiles.chosenBy('s-new'), 'supervisor');
    assert.equal((await open(false)).status, 200);
    // It runs out, and would rotate by itself: the hub leaves it, and says why.
    runsOut();
    await until('the rotation to be refused', () => gaveUp().length === 1);
    assert.match(String(gaveUp()[0]!.data?.reason), /chose this session's browser profile gmail, which the owner has not opened to agents/);
    // Her own handoff of it, as it runs: refused as one of any session on that profile.
    const refused = await hers();
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    assert.match(String((refused.body as { error?: string }).error), /gmail/);
    // One whose computer did not know the joined session as it started reports no profile: the joined session's own counts.
    runsOut({ browser: { profile: null, join: 's-n1' } });
    await node.heard();
    assert.equal((await hers()).status, 403);
    assert.equal(moves(node), 0, 'its computer was never asked');
    // The owner's handoff is theirs.
    assert.equal((await call('POST', '/api/sessions/s-new/handoff', { body: { accountId: 'a3' } })).status, 200);
    assert.equal(moves(node), 1);
    // Open again: it runs out, and the hub moves it.
    assert.equal((await open(true)).status, 200);
    runsOut({ accountId: 'a3' });
    await until('the hub to move it', () => moves(node) === 2);
    assert.equal(gaveUp().length, 1, 'nothing gave up this time');
  } finally { await done(); }
});

test('ADR-040 §6: Lysica moves a helper of hers that runs to another account whatever the owner\'s hands did since in the isolated browser it works in, where it is already and stays; not while the owner holds that browser, and one that has ended only as its start would be judged now', async () => {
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
  const { w, node, call, apiToken, done } = await viewWorld({ results: { 'session.handoff': { ...helper, state: 'idle', accountId: 'a3' } } });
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
    // One the hub read before and no longer can: what it has of it (on drive, untouched) may be over. By the stamps alone, never the clock:
    // a telling it could not read that is older than what it read stands for nothing, one as new or newer for all.
    const read = Date.parse(w.hub.sessions.get('s-n1')!.updatedAt);
    const tells = async (updatedAt: number) => {
      node.send({ t: 'session', session: { ...helper, state: 'exited' } });
      node.send({ t: 'session', session: { ...spawned({ id: 's-n1', grant: 'drive', browser: { profile: null }, updatedAt: new Date(updatedAt).toISOString() }), state: 'a-state-of-tomorrow' } });
      await node.heard();
    };
    await tells(read - 1);
    assert.equal((await hers()).status, 200, 'what it read since stands');
    await tells(read);
    assert.equal((await hers()).status, 503, 'judged by no old record');
    // Nor is a new helper of hers started there on it.
    const before = node.calls.length;
    const start = await call('POST', '/api/sessions', { auth: apiToken, body: JOIN });
    assert.deepEqual([start.status, /cannot read what its computer tells of that session now/.test(String(start.body.error))], [503, true]);
    assert.equal(node.calls.length, before, 'its computer was not asked');
  } finally { await done(); }
});

test('ADR-010 §7, ADR-040 §6: a helper is on a profile only where the session it joined is: with that one gone it is in no browser and the hub moves it, though the profile it reported is closed; one this hub merely cannot read is there; and one that works in another\'s browser itself lends no profile', async () => {
  // Never opened to agents, and nobody on record as having chosen it: closed, and counted as Lysica's choice.
  const helper = spawned({ id: 's-join', grant: 'drive', browser: { profile: 'gmail', join: 's-n1' } });
  const { w, node, call, apiToken, done } = await viewWorld({ browser: { profile: 'gmail' }, results: { 'session.handoff': { ...helper, accountId: 'a3' } } });
  try {
    const gaveUp = () => w.db.recentEvents(100).filter((e) => e.kind === 'rotation.unavailable').length;
    const hers = (id: string) => call('POST', `/api/sessions/${id}/handoff`, { auth: apiToken, body: { accountId: 'a3' } });
    const tells = (s: SessionInfo) => { node.send({ t: 'session', session: s }); return node.heard(); };
    // One whose joined session this hub cannot read: that one is there, and its profile counts.
    await tells({ ...spawned({ id: 's-odd', browser: { profile: 'gmail' } }), state: 'a-state-of-tomorrow' as SessionInfo['state'] });
    await tells({ ...helper, id: 's-far', browser: { profile: 'gmail', join: 's-odd' } });
    assert.equal((await hers('s-far')).status, 403);
    // One whose joined session works in another's browser itself reports no profile, and is lent none.
    node.session('idle', { browser: { profile: 'gmail', join: 's-else' }, grant: 'drive' });
    await tells({ ...helper, id: 's-third', browser: { profile: null, join: 's-n1' } });
    assert.equal((await hers('s-third')).status, 200);
    // The session it joined is there: left as it is. Then removed: in no browser, and moved.
    node.session('idle', { browser: { profile: 'gmail' }, grant: 'drive' });
    await tells(helper);
    await tells({ ...helper, state: 'limited', autoRotate: true });
    await until('the rotation to be refused', () => gaveUp() === 1);
    assert.equal(moves(node), 1, 'only the handoff above');
    node.removed();
    await tells(helper);
    await tells({ ...helper, state: 'limited', autoRotate: true });
    await until('the hub to move it', () => moves(node) === 2);
    assert.equal(gaveUp(), 1);
  } finally { await done(); }
});

test('ADR-040 §6: Lysica starts a helper in her own browser right after the owner wrote to her: their words are the order itself, not them at work in her session; once they have held her browser it is closed to her, as any isolated one', async () => {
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
    // A hold, as a node tells it: with `touched`, which stays after the hand-back.
    for (const held of [true, false]) {
      node.send({ t: 'session', session: { ...lys, browsing: { site: 'forms.example', held, touched: true } } });
      await node.heard();
      assert.deepEqual(await hers(), { status: 403, body: { error: TOUCHED } }, `held ${held}`);
    }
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

test('ADR-010 §7, ADR-040 §6: the session a helper joined counts as gone only once its computer has reported: a hub that has just started again, and has not heard of that session yet, neither moves her helper onto a closed profile nor starts an ended one unjudged', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-views-gone-'));
  const accounts = [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], hello = { views: true, guardsTrust: true };
  // Two sessions of a release newer than this hub's, which it cannot read, each with a helper of hers: one on a profile
  // never opened to agents, whose helper runs, and an isolated one, whose helper has ended.
  const odd = (id: string, profile: string | null) => ({ ...spawned({ id, browser: { profile } }), state: 'a-state-of-tomorrow' });
  const running = spawned({ id: 's-far', grant: 'drive', browser: { profile: 'gmail', join: 's-odd' } });
  const ended = spawned({ id: 's-over', state: 'exited', grant: 'drive', browser: { profile: null, join: 's-odd2' } });
  const hers = async (w: Awaited<ReturnType<typeof world>>, id: string) => {
    const r = await fetch(`http://127.0.0.1:${(w.server.address() as AddressInfo).port}/api/sessions/${id}/handoff`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` }, body: JSON.stringify({ accountId: 'a3' }) });
    return [r.status, /whose browser it joined/.test(String(((await r.json()) as { error?: string }).error))];
  };
  // Her read of a third session's browser, isolated and never held: hers to read as long as the hub knows what became of it.
  const reads = async (w: Awaited<ReturnType<typeof world>>) => (await fetch(`http://127.0.0.1:${(w.server.address() as AddressInfo).port}/api/sessions/s-free/browser`, { headers: { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` } })).status;
  const refused = [[403, false], [503, true]];
  const first = await world(dir);
  let kept = false;
  try {
    const n1 = await first.node('idle', { hello, accounts });
    for (const s of [odd('s-odd', 'gmail'), odd('s-odd2', null), running, ended, spawned({ id: 's-free', browser: { profile: null } })]) n1.send({ t: 'session', session: s });
    await n1.heard();
    assert.deepEqual([await hers(first, 's-far'), await hers(first, 's-over'), await reads(first)], [...refused, 200]);
    n1.close();
    kept = true;
  } finally { await first.done(kept); } // closed whatever failed; its data is kept for the hub below only where nothing did
  // The same hub started again on its data: it recalls the helpers, not the sessions they joined, and nothing is unread until their computer reports.
  const again = await world(dir);
  try {
    assert.deepEqual([again.hub.sessions.has('s-far'), again.hub.sessions.has('s-over'), again.hub.sessions.has('s-odd'), again.hub.unread.has('s-odd'), again.hub.reported.has('n1')], [true, true, false, false, false]);
    let early: unknown;
    const n2 = await again.node('idle', { hello, accounts, results: { 'session.handoff': { ...running, accountId: 'a3' } }, before: async () => { early = [again.hub.reported.has('n1'), await hers(again, 's-far'), await hers(again, 's-over'), await reads(again)]; } });
    assert.deepEqual(early, [false, ...refused, 503], 'linked, and not yet reported');
    assert.deepEqual(n2.calls.filter((c) => c.method === 'session.handoff' || c.method === 'browser.look'), [], 'its computer was never asked');
  } finally { await again.done(); }
});

test('ADR-040 §6, P-5: a computer counts as reported before the sessions of its report react: a helper found out of usage in that very report, whose joined session it no longer lists, is moved, and not left for the closed profile of a browser it is no longer in', async () => {
  const w = await world();
  try {
    // Never opened to agents, and nobody on record as its chooser: closed to a rotation. The session it joined is on no computer any more.
    // As its computer starts it again: on the other account, in a browser of its own, idle.
    const moved = spawned({ id: 's-n1', accountId: 'a3', grant: 'drive', browser: { profile: null } });
    const n = await w.node('limited', { hello: { views: true, guardsTrust: true }, accounts: [{ id: 'a2', status: 'ready' }, { id: 'a3', status: 'ready' }], session: { grant: 'drive', browser: { profile: 'gmail', join: 's-was' } }, results: { 'session.handoff': moved } });
    const said = (kind: string) => w.db.recentEvents(100).filter((e) => e.kind === kind).map((e) => String(e.data?.reason ?? e.data?.error ?? e.data?.to));
    await until('the hub to have moved it, or to say why not', () => ['rotation.complete', 'rotation.failed', 'rotation.unavailable'].some((kind) => said(kind).length > 0));
    assert.deepEqual([w.hub.gone('n1', 's-was'), said('rotation.unavailable'), said('rotation.failed'), said('rotation.complete'), moves(n)], [true, [], [], ['a3'], 1]);
  } finally { await w.done(); }
});
