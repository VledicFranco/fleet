import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { DomainsFile, type Actor, type FleetEvent, type SessionInfo, type TaskInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import type { Hub } from '../fleet/index.ts';
import { TaskStore } from '../store/index.ts';
import { TaskRunner } from '../tasks/index.ts';
import { apiRouter } from './features.ts';
import type { Ctx } from './router.ts';
import { owner, until, world } from './world.testkit.ts';

function setup(withTasks = true) {
  const audits: Array<{ actor: Actor; action: string; data: Record<string, unknown> }> = [];
  const hub = {
    cfg: { supervisorGate: 'shadow', allowedPermissionModes: ['default'] }, bus: new EventEmitter(),
    sessions: new Map(), nodes: new Map([['n1', { id: 'n1', online: true }]]), reported: new Set(['n1']), unread: { running: () => [], has: () => false },
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'ready' }]]), pickAccount: () => ({ id: 'a1' }), fullAccounts: () => new Set(), budget: { start: () => null },
    db: { setting: () => null, sessionEvents: () => [] }, domains: { ofFolder: () => 'default' },
    event: (e: FleetEvent) => e,
    rpc: async () => { throw new Error('unknown method workdirs.resolve'); },
    audit: (actor: Actor, action: string, _r: unknown, data: Record<string, unknown> = {}) => { audits.push({ actor, action, data }); },
  } as unknown as Hub;
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const runner = withTasks ? new TaskRunner(hub, store, { log: () => {} }) : null;
  return { r: apiRouter(hub, { tasks: runner }), audits, store };
}
const ctx = (actor: Actor, path: string, params: string[] = [], body: Record<string, unknown> = {}) =>
  ({ actor, params, body, url: new URL(`http://x${path}`), res: { on() {} } }) as unknown as Ctx;

test('task routes: Lysica files a task (audited, gated), anyone reads it, only the owner confirms, and no runner means 503', async () => {
  const { r, audits } = setup();
  const body = { objective: 'Write notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w', done: { kind: 'owner' }, key: 'k1' };
  const out = await r.match('POST', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks', [], body)) as { task: { id: number; status: string }; existing: boolean };
  assert.deepEqual([out.task.status, out.existing], ['queued', false]);
  assert.deepEqual(audits.filter((a) => a.action === 'task').map((a) => [a.actor, a.data.task, a.data.done]), [['supervisor', out.task.id, 'owner']]);
  assert.ok(audits.some((a) => a.action === 'gate.shadow' && a.data.action === 'task'), 'no supervisor session is running: the gate counts it untrusted');
  const again = await r.match('POST', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks', [], body)) as { existing: boolean };
  assert.equal(again.existing, true);
  assert.equal(audits.filter((a) => a.action === 'task').length, 1, 'the same key twice is filed and audited once');
  const list = await r.match('GET', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks?active=1')) as { tasks: unknown[] };
  assert.equal(list.tasks.length, 1);
  assert.equal(r.match('POST', `/api/tasks/${out.task.id}/confirm`)!.route.humanOnly, true);
  assert.equal(r.match('POST', `/api/tasks/${out.task.id}/cancel`)!.route.humanOnly, false);
  await assert.rejects(async () => r.match('POST', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks', [], { ...body, cwd: '/w3', key: ' routine:1:x:1' })), (e: { status?: number }) => e.status === 400, 'A-25 AC-4: nobody is told of a routine\'s run, so only Fleet files one');
  await assert.rejects(async () => r.match('GET', '/api/tasks/x')!.route.h(ctx('human', '/api/tasks/x', ['x'])), (e: { status?: number }) => e.status === 400);
  await assert.rejects(async () => r.match('POST', '/api/sessions')!.route.h(ctx('supervisor', '/api/sessions', [], { nodeId: 'n1', cwd: '/w2', name: 'task-9' })), (e: { status?: number }) => e.status === 400, 'task- names are the hub\'s');
  await assert.rejects(async () => r.match('POST', '/api/sessions')!.route.h(ctx('human', '/api/sessions', [], { nodeId: 'n1', cwd: '/w' })), (e: { status?: number }) => e.status === 409, 'a queued task holds its folder');
  const off = setup(false);
  await assert.rejects(async () => off.r.match('GET', '/api/tasks')!.route.h(ctx('human', '/api/tasks')), (e: { status?: number }) => e.status === 503);
});

type Send = (as: 'owner' | 'supervisor', path: string, body?: object, method?: string) => Promise<Record<string, unknown>>;
type World = Awaited<ReturnType<typeof world>>;
type Computer = Awaited<ReturnType<World['node']>>;
/** What a test does with a task at work: `at` is its worker as its computer tells of it, `link` that computer (again), `exits` its word that the worker ended (then), `told` what the timeline says of stops. */
interface AtWork { w: World; node: Computer; post: Send; t: string; at(state: SessionInfo['state'], updatedAt?: string): SessionInfo; link(): Promise<Computer>; exits(node: Computer, when?: string): void; told(): unknown[] }
/** On a real hub with a stand-in computer: a task `filedBy` files is at work, and `run` happens. The computer never answers the calls in `hold`. */
async function atWork<T>(filedBy: 'owner' | 'supervisor', run: (x: AtWork) => Promise<T>, hold: string[] = []): Promise<T> {
  const w = await world(undefined, null, undefined, {}, { tasks: true });
  try {
    w.tasks!.start(); // its own timer is an hour away; it hears the owner's keys
    const t = new Date().toISOString();
    const at = (state: SessionInfo['state'], updatedAt = t): SessionInfo => ({ id: 's-task', nodeId: 'n1', accountId: 'a1', name: 'task-1', cwd: '/w/a', role: 'worker', state, createdAt: t, updatedAt, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
    const link = () => w.node('exited', { accounts: [{ id: 'a1', status: 'ready' }], hold, results: { 'workdirs.resolve': { cwd: '/w/a' }, 'session.spawn': at('idle') } });
    const node = await link();
    const { base, cookie } = await owner(w);
    const post: Send = async (as, path, body = {}, method = 'POST') => {
      const who: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
      const r = await fetch(`http://${base}${path}`, { method, headers: { ...who, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.ok(r.ok, `${path}: ${r.status}`);
      return await r.json() as Record<string, unknown>;
    };
    const filed = await post(filedBy, '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal((filed.task as { id: number }).id, 1, 'the id its worker is named by');
    await w.tasks!.tick();
    const exits = (n: Computer, when = t) => { n.send({ t: 'event', event: { at: when, nodeId: 'n1', sessionId: 's-task', accountId: 'a1', kind: 'session.exited', actor: 'system', data: { exitCode: 0, requested: true } } }); };
    const told = () => w.db.sessionEvents('s-task', 100).filter((e) => e.kind === 'audit.kill').map((e) => [e.actor, e.sessionId, e.data.failed ? `failed: ${e.data.failed}` : e.data.reason]);
    return await run({ w, node, post, t, at, link, exits, told });
  } finally { await w.done(); }
}
const stopsAsked = (node: Computer) => node.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId);

/**
 * `meanwhile` happens while a task `filedBy` files is at work, `canceledBy` cancels it and the runner ticks; `then` happens before the
 * worker ends. Whether its computer was asked to stop its worker, and what the timeline then says of that.
 */
const canceledTask = (filedBy: 'owner' | 'supervisor', canceledBy: 'owner' | 'supervisor', meanwhile: (post: Send) => Promise<unknown> = async () => {}, then: (post: Send) => Promise<unknown> = async () => {}) => atWork(filedBy, async ({ w, node, post, at, exits, told }) => {
  await meanwhile(post);
  await post(canceledBy, '/api/tasks/1/cancel');
  await w.tasks!.tick();
  await node.heard();
  await then(post);
  const kills = stopsAsked(node);
  exits(node);
  node.send({ t: 'session', session: at('exited') });
  await node.heard();
  await w.tasks!.tick();
  assert.deepEqual(w.db.tasks.owed(), [], 'nothing is left owed');
  return { kills, told: told() };
});

test('A-24 AC-1: the cancel route has the hub stop the worker, and the timeline says who did it and why', async () => {
  assert.deepEqual(await canceledTask('owner', 'owner'), { kills: ['s-task'], told: [['system', 's-task', 'its task was canceled']] });
});

test('A-24 AC-1: a worker the owner or Lysica stops themself after Fleet asked is told as theirs alone', async () => {
  for (const [as, actor] of [['owner', 'human'], ['supervisor', 'supervisor']] as const) {
    const drives: (post: Send) => Promise<unknown> = (post) => post('owner', '/api/lysica/drive', { drive: true });
    const own = await canceledTask('owner', 'owner', drives, (post) => post(as, '/api/sessions/s-task', undefined, 'DELETE'));
    assert.deepEqual(own, { kills: ['s-task', 's-task'], told: [[actor, 's-task', undefined]] });
  }
});

test('A-24 AC-1: a Stop of the owner\'s that never reached the computer leaves it told that Fleet\'s own ended the worker; one that may have reached it does not', async () => {
  const pressed = (sent: boolean) => atWork('owner', async ({ w, node, post, at, link, exits, told }) => {
    await post('owner', '/api/tasks/1/cancel');
    await w.tasks!.tick();
    await node.heard();
    const press = () => assert.rejects(post('owner', '/api/sessions/s-task', undefined, 'DELETE'), /: 503$/);
    const theirs = sent ? press() : null;
    if (sent) await until('their stop to be there', () => stopsAsked(node).length === 2);
    node.close(); // before it answered either
    await node.left();
    await (theirs ?? press());
    const back = await link();
    exits(back);
    back.send({ t: 'session', session: at('exited') });
    await back.heard();
    await w.tasks!.tick();
    assert.deepEqual(w.db.tasks.owed(), []);
    return told();
  }, ['session.kill']);
  const lost = 'failed: node disconnected';
  assert.deepEqual(await pressed(false), [['system', 's-task', lost], ['human', 's-task', 'failed: node n1 is offline'], ['system', 's-task', 'its task was canceled']]);
  assert.deepEqual((await pressed(true)).map(String).sort(), [`human,s-task,${lost}`, `system,s-task,${lost}`]);
});

test('A-24 AC-3: an end that a computer kept while it was away, of a worker it has started again since, does not settle the stop: the worker that runs is stopped', () => atWork('owner', async ({ w, node, post, t, at, link, exits, told }) => {
  node.close();
  await node.left();
  await post('owner', '/api/tasks/1/cancel');
  const back = await link(), later = (ms: number) => new Date(Date.parse(t) + ms).toISOString();
  back.send({ t: 'inventory', accounts: [], sessions: [at('spawning', later(2000))] });
  exits(back, later(1000)); // it waited there, and comes right behind the inventory
  await back.heard();
  assert.deepEqual(w.db.tasks.owed().map((x) => x.id), [1]);
  await w.tasks!.tick();
  await back.heard();
  assert.deepEqual(stopsAsked(back), ['s-task']);
  exits(back, later(3000)); // before the session itself reads as ended
  await back.heard();
  assert.deepEqual([w.db.tasks.owed(), told()], [[], [['system', 's-task', 'its task was canceled']]]);
}));

test('A-24 AC-3: nor does such an end of a worker this hub cannot read, as its computer runs a newer release: known from before or not, it is stopped, and its own end settles it', async () => {
  const later = (t: string, ms: number) => new Date(Date.parse(t) + ms).toISOString();
  for (const known of [true, false]) for (const readsWhen of [true, false]) {
    const way = `${known ? 'known' : 'not known'}, its last word's time ${readsWhen ? '' : 'not '}read`;
    await atWork('owner', async ({ w, node, post, t, at, link, exits, told }) => {
      node.close();
      await node.left();
      await post('owner', '/api/tasks/1/cancel');
      const back = await link(), newer = { ...at('idle', later(t, 2000)), state: 'a state of a newer release', ...(readsWhen ? {} : { updatedAt: 7 }) };
      // Known: as it was before that release. Not known: as after a rollback of the hub, which cannot read what the newer one wrote of it either.
      if (known) back.send({ t: 'inventory', accounts: [], sessions: [at('idle')] });
      back.send({ t: 'inventory', accounts: [], sessions: [newer] });
      exits(back, later(t, 1000));
      await back.heard();
      assert.deepEqual([w.hub.sessions.has('s-task'), w.db.tasks.owed().map((x) => x.id)], [known, [1]], way);
      await w.tasks!.tick();
      await back.heard();
      assert.deepEqual(stopsAsked(back), ['s-task'], way);
      exits(back, later(t, 3000)); // before the session itself reads as ended
      await back.heard();
      assert.deepEqual(w.db.tasks.owed().length, readsWhen ? 0 : 1, `${way}: at once, or once it reads as ended`);
      back.send({ t: 'session', session: { ...newer, state: 'exited', gate: 7 } });
      await back.heard();
      await w.tasks!.tick();
      assert.deepEqual([w.db.tasks.owed(), told()], [[], [['system', 's-task', 'its task was canceled']]], way);
    });
  }
});

test('A-24 AC-2: a prompt of the owner\'s or their keys in the worker\'s session keep it running; a prompt of Lysica\'s does not, accepted by them or sent where she may drive', async () => {
  const none = { kills: [], told: [] };
  for (const words of [{ text: 'Also say who tested it' }, { words: 'Also say who tested it', mark: 'm1' }]) assert.deepEqual(await canceledTask('owner', 'owner', (post) => post('owner', '/api/sessions/s-task/prompt', words)), none, 'as their page sends it (a mark) or a script');
  assert.deepEqual(await canceledTask('owner', 'owner', (post) => post('owner', '/api/sessions/s-task/keys', { data: 'no' })), none);
  const accepted = await canceledTask('owner', 'owner', async (post) => {
    const { suggestion } = await post('supervisor', '/api/sessions/s-task/prompt', { text: 'Go on' });
    await post('owner', `/api/suggestions/${(suggestion as { id: number }).id}/accept`);
  });
  assert.deepEqual(accepted.kills, ['s-task']);
  const driven = await canceledTask('owner', 'owner', async (post) => {
    await post('owner', '/api/lysica/drive', { drive: true });
    const sent = await post('supervisor', '/api/sessions/s-task/prompt', { text: 'Go on' });
    assert.ok(!('suggestion' in sent), 'it went in as hers');
  });
  assert.deepEqual(driven.kills, ['s-task']);
});

test('A-24 AC-5: Lysica\'s cancel of the owner\'s task leaves its worker, unless the owner lets her drive; of her own it is stopped', async () => {
  assert.deepEqual((await canceledTask('owner', 'supervisor')).kills, []);
  assert.deepEqual((await canceledTask('owner', 'supervisor', (post) => post('owner', '/api/lysica/drive', { drive: true }))).kills, ['s-task']);
  assert.deepEqual((await canceledTask('supervisor', 'supervisor')).kills, ['s-task']);
});

test('task routes: a ?limit= that is not a positive whole number falls back to the default instead of failing, and the store caps it', async () => {
  const { r, store } = setup();
  // More tasks than the cap (200), so the default (50), the cap and "every row" all differ.
  for (let i = 0; i < 201; i++) {
    store.add({ key: `k${i}`, objective: `Write notes ${i}`, output: 'NOTES.md', done: { kind: 'owner' }, nodeId: 'n1', cwd: `/w${i}`, accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'supervisor' });
  }
  const count = async (query: string) => (await r.match('GET', '/api/tasks')!.route.h(ctx('human', `/api/tasks${query}`)) as { tasks: unknown[] }).tasks.length;
  for (const limit of ['abc', '2.5x', '-1', '0', '']) assert.equal(await count(`?limit=${limit}`), 50, `limit=${limit}`);
  assert.equal(await count('?limit=2.5'), 2, 'a fraction is rounded down, not a 500');
  assert.equal(await count('?limit=1'), 1);
  for (const limit of ['1000', '1e20']) assert.equal(await count(`?limit=${limit}`), 200, `limit=${limit}: the store's cap`);
});

test('H-13 AC-1: both task routes say which of the owner\'s domains a task is in: its session\'s, also where the file gives the folder to another, and without a session the one of its folder; it is worked out for who reads it and never kept', async () => {
  const domains = { file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: '/srv/shop' }] }, { id: 'home', name: 'Home', folders: [{ path: '/srv/home', node: 'n1' }] }] }) };
  const w = await world(undefined, null, undefined, { domains }, { tasks: true });
  try {
    await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }], session: { cwd: '/srv/home/garden' } });
    const add = (cwd: string, sessionId: string | null) => {
      const { task } = w.db.tasks.add({ key: cwd, objective: `In ${cwd}`, output: '', done: { kind: 'owner' }, nodeId: 'n1', cwd, accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'supervisor' });
      return sessionId ? w.db.tasks.update(task.id, { attempts: 0 }, { status: 'working', attempts: 1, sessionId })! : task;
    };
    // Its session is in «home» by the folder it runs in; the file has the task's own folder in the bakery.
    const all = [add('/srv/shop/site', null), add('/srv/shop', 's-n1'), add('/srv/shop/old', 's-gone'), add('/elsewhere', null)];
    const { base, cookie } = await owner(w), ask = async (path: string) => (await fetch(`http://${base}${path}`, { headers: { cookie } })).json();
    const { tasks } = await ask('/api/tasks?active=1') as { tasks: TaskInfo[] };
    const want = ['bakery', 'home', 'bakery', 'default'];
    assert.deepEqual(all.map((t) => tasks.find((x) => x.id === t.id)?.domain), want);
    assert.deepEqual(await Promise.all(all.map(async (t) => (await ask(`/api/tasks/${t.id}`) as TaskInfo).domain)), want);
    assert.deepEqual(all.map((t) => w.db.tasks.get(t.id)!.domain), [undefined, undefined, undefined, undefined], 'nothing of it is on record');
  } finally { await w.done(); }
});
