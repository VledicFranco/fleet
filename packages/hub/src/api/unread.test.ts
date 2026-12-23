// A session its computer lists in a way this hub can neither read nor knows from before: after a rollback, one the newer hub wrote down in
// a state this release has no name for. It runs there, so nothing that belongs to it is given up, and nobody starts a second one of it.
// (One this hub knew stays as it was last read: link.test.ts.)
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { NewDecisionCard } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { LysicaKeeper } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { SessionGrants } from '../vault/index.ts';
import { world } from './world.testkit.ts';

const at = '2026-12-22T10:00:00.000Z';
const NEWER = 'compacting';
const session = (id: string, state: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ id, nodeId: 'n1', accountId: 'a2', name: id, cwd: '/w/app', role: 'worker', state, createdAt: at, updatedAt: at, cols: 80, rows: 24, autoRotate: true, grant: 'observe', ...more });
const accounts = [{ id: 'a2', status: 'ready' }];
const listed = accounts.map((a) => ({ ...a, nodeId: 'n1', name: a.id, configDir: `/c/${a.id}` }));
const card: NewDecisionCard = { what: 'Put it online?', why: 'Its tests pass.', options: [{ id: 'now', label: 'Now', cost: 'a minute' }, { id: 'later', label: 'Later', cost: 'nothing' }], recommend: 'now', undo: 'One click.' };

/** A hub with session tokens, tasks and decision cards; `dir`: on what another hub left. */
async function hubOn(dir?: string) {
  let grants!: SessionGrants;
  const w = await world(dir, null, (hub, db) => { grants = new SessionGrants(hub, db.grants); grants.start(); return { vault: null, key: null, grants }; }, {}, { tasks: true, cards: {} });
  return { ...w, grants, tasks: w.tasks!, cards: w.cards!, stop: (keep = false) => { grants.stop(); return w.done(keep); } };
}
const spawns = (n: { calls: Array<{ method: string }> }) => n.calls.filter((c) => c.method === 'session.spawn').length;

test('after a rollback, a session the hub can neither read nor remember keeps its secrets, its task, its folder and its card for as long as its computer lists it', async (t: TestContext) => {
  t.mock.method(console, 'error', () => {});
  const newer = await hubOn();
  let id = 0, asked = '', token = '';
  try {
    await newer.node('idle', { accounts, results: { 'session.spawn': session('s-n1', 'busy'), 'workdirs.resolve': { cwd: '/w/app' } } });
    ({ task: { id } } = await newer.tasks.create({ objective: 'Write the notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w/app', done: { kind: 'file', path: 'NOTES.md' } }, 'owner'));
    await newer.tasks.tick();
    assert.equal(newer.tasks.store.get(id)?.sessionId, 's-n1');
    asked = newer.cards.ask(card, 'human', 's-n1').id;
    const minted = newer.grants.mint();
    token = minted.token;
    newer.grants.bind(minted.hash, { id: 's-n1', nodeId: 'n1' }, ['KEY'], 'human');
    assert.equal(newer.grants.check(token).ok, true);
  } finally { await newer.stop(true); }
  // What the newer hub wrote of it last; and its task's lease ran out while no hub looked.
  const db = new Db(newer.dir);
  db.state('registry.sessions', (v) => v as Record<string, unknown>).set('s-n1', session('s-n1', NEWER));
  db.tasks.update(id, { attempts: 1 }, { leaseUntil: '2026-01-01T00:00:00.000Z' });
  db.close();

  const w = await hubOn(newer.dir);
  try {
    const n = await w.node(NEWER as never, { accounts, results: { 'session.spawn': session('second', 'busy'), 'workdirs.resolve': { cwd: '/w/other' } } });
    n.send({ t: 'inventory', accounts: listed, sessions: [session('s-n1', NEWER), session('other', NEWER, { cwd: '/w/other' }), session('nowhere', NEWER, { role: 'login', cwd: '/w/free' })] });
    await n.heard();
    assert.deepEqual([w.hub.reported.has('n1'), w.hub.sessions.size], [true, 0]);
    const stands = async () => { await w.tasks.tick(); await w.cards.tick(); const x = w.tasks.store.get(id)!; return { grant: w.grants.check(token), task: [x.status, x.attempts, x.sessionId], card: w.cards.stateOf(asked), started: spawns(n) }; };

    assert.deepEqual(await stands(), {
      grant: { ok: false, status: 503, error: 'the session\'s computer tells of it in a way this release of Fleet cannot read' },
      task: ['working', 1, 's-n1'], card: 'open', started: 0,
    });
    const file = (cwd: string) => w.tasks.create({ objective: 'x', output: 'x', nodeId: 'n1', cwd, done: { kind: 'owner' } }, 'owner');
    await assert.rejects(file('/w/other'), (e) => e instanceof HttpError && e.status === 409 && /a worker is already running in that folder/.test(e.message));
    assert.equal(w.tasks.folders.folderBusy('n1', '/w/free', null), null, 'a login writes in no folder');
    w.cards.answer(asked, 'now', 'human');
    await w.cards.tick();
    assert.deepEqual([w.cards.get(asked).told, w.cards.get(asked).untold], ['waiting', 'its computer tells of it in a way this release of Fleet cannot read']);

    n.send({ t: 'session', session: session('s-n1', 'busy') });
    await n.heard();
    assert.equal(w.grants.check(token).ok, true, 'read again, it is as it was');
    n.send({ t: 'inventory', accounts: listed, sessions: [session('s-n1', NEWER)] });
    n.send({ t: 'session.removed', sessionId: 's-n1' });
    await n.heard();
    w.db.tasks.update(id, { attempts: 1 }, { leaseUntil: '2026-01-01T00:00:00.000Z' });
    assert.deepEqual((await stands()).task, ['queued', 1, null], 'gone from its computer, it is gone');
    assert.deepEqual(await stands(), { grant: { ok: false, status: 401, error: 'not logged in' }, task: ['working', 2, 'second'], card: 'answered', started: 1 });
    assert.equal(w.cards.get(asked).told, 'lost');
  } finally { await w.stop(); }
});

test('Lysica is not started a second time while an online computer lists a session that may be her and cannot be read, and the reason says so; a worker there holds nobody up', async (t: TestContext) => {
  t.mock.method(console, 'error', () => {});
  const w = await world();
  try {
    w.db.setSetting('lysica.current', JSON.stringify({ id: 'her', nodeId: 'n1' }));
    const keeper = new LysicaKeeper(w.hub, { apiToken: 'token', enabled: false, bootGraceMs: 0 });
    const her = (state: string) => session('her', state, { name: 'Lysica', role: 'supervisor' });
    const n = await w.node(NEWER as never, { accounts, hello: { roots: ['/w'] }, results: { 'session.spawn': session('new', 'idle', { name: 'Lysica', role: 'supervisor' }) } });
    n.send({ t: 'inventory', accounts: listed, sessions: [her(NEWER)] });
    await n.heard();
    const waits = await keeper.settle();
    assert.deepEqual([waits.state, spawns(n), w.db.setting('lysica.current')], ['waiting', 0, JSON.stringify({ id: 'her', nodeId: 'n1' })]);
    assert.match(waits.reason ?? '', /^n1 lists a session this release of Fleet cannot read, which may be her/);

    n.send({ t: 'session', session: her('idle') });
    await n.heard();
    assert.deepEqual([(await keeper.settle()).state, spawns(n)], ['awake', 0], 'read again, she is there');

    n.send({ t: 'inventory', accounts: listed, sessions: [session('w', NEWER)] });
    await n.heard();
    await keeper.settle();
    assert.equal(spawns(n), 1, 'gone, with only a worker that cannot be read there: she is started');
  } finally { await w.done(); }
});

test('the owner who starts Lysica afresh has her at once: the session that may be her and cannot be read is retired', async (t: TestContext) => {
  t.mock.method(console, 'error', () => {});
  const w = await world();
  try {
    const keeper = new LysicaKeeper(w.hub, { apiToken: 'token', enabled: false, bootGraceMs: 0 });
    const n = await w.node('idle', { accounts, hello: { roots: ['/w'] }, results: { 'session.spawn': session('new', 'idle', { name: 'Lysica', role: 'supervisor' }) } });
    n.send({ t: 'inventory', accounts: listed, sessions: [session('hers', NEWER, { name: 'Lysica', role: 'supervisor' })] });
    await n.heard();
    assert.deepEqual([(await keeper.settle()).state, spawns(n)], ['waiting', 0]);
    await keeper.startFresh();
    assert.equal(spawns(n), 1);
    assert.deepEqual(JSON.parse(w.db.setting('lysica.retired') ?? '[]'), ['hers'], 'and stopped once it can be read');
  } finally { await w.done(); }
});
