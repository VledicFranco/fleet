// The hub's side of a release (ADR-006): node links handed over without dropping a call in flight, and the release
// desk (the owner's switch for the supervisor, which node a rollout is moving).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { FleetEvent, NodeInfo } from '@fleet/protocol';
import { NodeLinks } from './nodes.ts';
import { readNews, ReleaseNews, type NewsState } from './news.ts';
import { ReleaseDesk, type ReleaseHost } from './releases.ts';

class FakeWs extends EventEmitter {
  readyState = 1;
  sent: Array<Record<string, unknown>> = [];
  closed: number | null = null;
  send(d: string): void { this.sent.push(JSON.parse(d)); }
  close(code: number): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closed = code;
    setImmediate(() => this.emit('close'));
  }
  ping(): void {}
  terminate(): void { this.close(1006); }
  say(m: Record<string, unknown>): void { this.emit('message', Buffer.from(JSON.stringify(m)), false); }
}

function linked() {
  const closed: string[] = [];
  const links = new NodeLinks({ hello: () => undefined, message: () => undefined, frame: () => undefined, closed: (id) => closed.push(id) }, 60_000, (id) => id);
  const ws = new FakeWs();
  links.accept(ws as unknown as WebSocket);
  ws.say({ t: 'hello', protocol: 1, nodeId: 'n1', name: 'alpha', hostname: 'h', os: 'darwin', version: '0', claudeVersion: null, roots: [] });
  return { links, ws, closed };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('handing over: a link with a call in flight stays open until its answer arrives, then closes with 1012', async () => {
  const { links, ws } = linked();
  const call = links.rpc('n1', 'session.list' as never, {} as never, 60_000);
  await sleep(10);
  links.handOver(1012, 'replaced', 60_000); // (that a call which never ends is not waited for longer: the next test)
  await sleep(150);
  assert.equal(ws.closed, null, 'still open: the node is answering');
  const rpc = ws.sent.find((m) => m.t === 'rpc')!;
  ws.say({ t: 'rpc.result', id: rpc.id, ok: true, result: { sessions: [] } });
  assert.deepEqual(await call, { sessions: [] }, 'the caller gets the answer, not a 503');
  await sleep(150);
  assert.equal(ws.closed, 1012);
});

test('handing over: an idle link closes at once; one whose call never ends closes at the deadline', async () => {
  const idle = linked();
  idle.links.handOver(1012, 'replaced', 2000);
  assert.equal(idle.ws.closed, 1012);
  const stuck = linked();
  const call = stuck.links.rpc('n1', 'session.list' as never, {} as never, 60_000).catch((e: Error) => e.message);
  await sleep(10);
  stuck.links.handOver(1012, 'replaced', 300);
  await sleep(500);
  assert.equal(stuck.ws.closed, 1012);
  assert.equal(await call, 'node disconnected');
});

test('back in service before the hand-over finished (a rollback): the links stay', async () => {
  const { links, ws } = linked();
  void links.rpc('n1', 'session.list' as never, {} as never, 5000).catch(() => undefined);
  await sleep(10);
  links.handOver(1012, 'replaced', 300);
  links.expectReconnects(5000);
  await sleep(500);
  assert.equal(ws.closed, null);
  ws.close(1000);
});

function desk() {
  let typing = false;
  let web: string | null = 'a1b2c3d4e5f6';
  const settings = new Map<string, string>();
  const events: FleetEvent[] = [];
  const listeners = new Set<(e: FleetEvent) => void>();
  const kept = new Map<string, NewsState>();
  const news = new ReleaseNews({ get: (k) => kept.get(k) ?? null, set: (k, v) => { kept.set(k, structuredClone(v)); } });
  const nodes = [{ id: 'n1', name: 'alpha', online: true, keeper: true, release: 'old' } as NodeInfo];
  const host: ReleaseHost = {
    webBuild: () => web,
    news,
    setting: (k) => settings.get(k) ?? null,
    setSetting: (k, v) => { settings.set(k, v); },
    nodes: () => nodes,
    sessions: () => [],
    update: async () => ({ started: true }),
    ownerTyping: () => typing,
    recorded: (kind, id) => events.some((e) => e.kind === kind && e.data.id === id),
    event: (e) => { const full = { ...e, id: events.length + 1, at: '' } as FleetEvent; events.push(full); for (const fn of listeners) fn(full); return full; },
    changed: () => undefined,
    onEvent: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
  const d = new ReleaseDesk(host, 'f'.repeat(40), 'origin/main');
  d.keeper = { release: async () => ({ release: 'f'.repeat(40), current: false }) };
  return { d, host, news, events, node: (n: NodeInfo) => { nodes.push(n); }, emit: (e: Omit<FleetEvent, 'id' | 'at'>) => host.event(e), type: (on: boolean) => { typing = on; }, rebuild: (id: string | null) => { web = id; } };
}

test('the hub tells pages which web UI build it serves, read each time (a rebuild of the checkout\'s UI changes it)', () => {
  const { d, rebuild } = desk();
  assert.equal(d.info().web, 'a1b2c3d4e5f6');
  rebuild('0f0f0f0f0f0f');
  assert.equal(d.info().web, '0f0f0f0f0f0f');
  rebuild(null);
  assert.equal(d.info().web, null, 'no build, or one from before ids: pages are never told they are stale');
});

test('the supervisor releases only once the owner switched it on; the owner always', async () => {
  const { d } = desk();
  assert.equal(d.info().supervisor, false, 'off by default');
  await assert.rejects(d.request('origin/main', 'supervisor'), (e: Error & { status?: number }) => e.status === 403 && /owner has not let/.test(e.message));
  assert.equal((await d.request('origin/main', 'human')).release, 'f'.repeat(40));
  assert.equal(d.allowSupervisor(true).supervisor, true);
  assert.equal((await d.request('origin/main', 'supervisor')).release, 'f'.repeat(40));
  assert.equal(d.allowSupervisor(false).supervisor, false);
});

test('while a rollout moves a node, that node is restarting into the release, not going offline', async () => {
  const { d, events, emit } = desk();
  assert.equal(d.updating('n1'), null);
  d.committed('f'.repeat(40), null);
  await sleep(10);
  assert.equal(d.updating('n1'), 'f'.repeat(40));
  assert.equal(d.updating('n2'), null);
  emit({ kind: 'node.update.done', nodeId: 'n1', actor: 'system', data: { release: 'f'.repeat(40) } });
  await sleep(10);
  assert.equal(d.info().rollout?.state, 'done');
  assert.equal(d.updating('n1'), null);
  assert.ok(events.some((e) => e.kind === 'release.rollout.done'));
});

test('O-19 AC-3: a computer restarts into a release from when it says so until its keeper\'s verdict: a link that is cut while it still builds or waits for its turns is no restart', async (t) => {
  const { d, emit, node } = desk(), release = 'f'.repeat(40), next = 'a'.repeat(40), says = (kind: string, nodeId = 'n1', of = release) => emit({ kind: `node.update.${kind}`, nodeId, actor: 'system', data: { release: of } });
  t.after(() => { for (const of of [release, next]) for (const id of ['n1', 'n2']) says('failed', id, of); }); // a rollout left waiting keeps the process
  node({ id: 'n2', name: 'beta', online: true, keeper: true, release: 'old' } as NodeInfo);
  const into = () => [d.restartsInto('n1'), d.restartsInto('n2')];
  says('restarting');
  assert.deepEqual(into(), [null, null], 'no rollout moves it');
  d.committed(release, null);
  await sleep(10);
  assert.deepEqual([d.updating('n1'), ...into()], [release, null, null], 'asked');
  says('preparing'); says('draining');
  says('restarting', 'n1', 'e'.repeat(40));
  assert.deepEqual(into(), [null, null], 'building, waiting, or on its way to another release');
  says('restarting');
  assert.deepEqual(into(), [release, null]);
  emit({ kind: 'node.connected', nodeId: 'n1', actor: 'system', data: {} });
  assert.deepEqual(into(), [release, null], 'back, and not yet kept: a rollback restarts it once more');
  says('done');
  await sleep(10);
  assert.deepEqual([d.updating('n2'), ...into()], [release, null, null], 'the next one is asked, and has not said it restarts');
  says('restarting', 'n2');
  assert.deepEqual(into(), [null, release]);
  says('failed', 'n2');
  await sleep(10);
  assert.deepEqual(into(), [null, null]);
  d.committed(next, null);
  await sleep(10);
  says('done', 'n1', next);
  await sleep(10);
  assert.deepEqual([d.updating('n2'), ...into()], [next, null, null], 'the next release has only asked it: that it restarted into the last one is over');
});

test('a computer still waiting for its turn has the release to take, as the one moving has; none once the rollout ended', async () => {
  const { d, emit, node } = desk();
  node({ id: 'n2', name: 'beta', online: true, keeper: true, release: 'old' } as NodeInfo);
  d.committed('f'.repeat(40), null);
  await sleep(10);
  const waiting = d.info().rollout!.nodes.find((n) => n.state === 'pending')!.nodeId;
  const moving = d.info().rollout!.nodes.find((n) => n.state === 'updating')!.nodeId;
  assert.deepEqual([d.awaitsUpdate(waiting), d.awaitsUpdate(moving), d.awaitsUpdate('n3')], [true, true, false]);
  assert.equal(d.updating(waiting), null, 'its link closing now would be a failure, not the update');
  emit({ kind: 'node.update.done', nodeId: moving, actor: 'system', data: { release: 'f'.repeat(40) } });
  await sleep(10);
  assert.deepEqual([d.awaitsUpdate(moving), d.awaitsUpdate(waiting)], [false, true]);
  emit({ kind: 'node.update.failed', nodeId: waiting, actor: 'system', data: { release: 'f'.repeat(40), reason: 'x' } });
  await sleep(10);
  assert.equal(d.awaitsUpdate(waiting), false, 'it stays on its release: nothing more to wait for');
});

test('a hub replaced mid-rollout stops it without a word, and starts it again if it gets the port back', async () => {
  const { d, events } = desk();
  d.committed('f'.repeat(40), null);
  await sleep(10);
  assert.equal(d.info().rollout?.state, 'running');
  const before = events.length;
  d.standby();
  await sleep(10);
  assert.equal(d.info().rollout?.state, 'failed');
  assert.deepEqual(events.slice(before), [], 'no rollout.failed in the shared timeline: the new hub runs its own');
  assert.equal(d.updating('n1'), null);
  d.resume();
  await sleep(10);
  assert.equal(d.info().rollout?.state, 'running', 'rolled back to: the rollout starts again');
  assert.equal(d.updating('n1'), 'f'.repeat(40));
  d.standby();
});

test('a release that goes live is news for Lysica once, with what it changed, and the hub says so for as long as it runs it', async () => {
  const { d, news } = desk();
  const changes = { subjects: ['Cards answer in one tap', '  a line\u0007 with\n a control  '], total: 40, dropped: 0 };
  d.committed('f'.repeat(40), 'e'.repeat(40), changes);
  d.committed('f'.repeat(40), 'e'.repeat(40)); // the owner released it again: it is live already
  d.standby();
  const tidy = { subjects: ['Cards answer in one tap', 'a line with a control'], total: 40, dropped: 0 };
  assert.deepEqual(news.untold(), [{ kind: 'live', release: 'f'.repeat(40), previous: 'e'.repeat(40), changes: tidy }]);
  assert.deepEqual(d.info().changes, tidy);
  // Told: nothing is left, and what it changed can still be asked.
  news.take();
  assert.deepEqual(news.untold(), []);
  assert.deepEqual(d.info().changes, tidy);
});

test('a release taken back, and a computer left behind, are news with their reason; the same release live again is news again', async () => {
  const { d, news, emit } = desk();
  d.committed('f'.repeat(40), null);
  await sleep(10);
  emit({ kind: 'node.update.failed', nodeId: 'n1', actor: 'system', data: { release: 'f'.repeat(40), reason: 'exited before it said up' } });
  await sleep(10);
  d.keeperEvent('rolled-back', { release: 'f'.repeat(40), to: 'e'.repeat(40), reason: 'it kept dying' });
  assert.deepEqual(news.take(), [
    { kind: 'live', release: 'f'.repeat(40), previous: null, changes: null },
    { kind: 'behind', release: 'f'.repeat(40), node: 'alpha', reason: 'exited before it said up' },
    { kind: 'back', release: 'f'.repeat(40), to: 'e'.repeat(40), reason: 'it kept dying' },
  ]);
  d.committed('f'.repeat(40), 'e'.repeat(40));
  assert.equal(news.untold().length, 1, 'it went live a second time');
  d.standby();
});

test('O-18 AC-4: an end said again is recorded once, a commit only by the hub that runs that release, and neither ends a canary under way', async () => {
  const { d, news, events } = desk();
  const [F, E] = ['f'.repeat(40), 'e'.repeat(40)];
  const ends = () => events.map((e) => e.kind).filter((k) => !k.startsWith('release.rollout'));
  const failed = { t: 'release.event' as const, kind: 'failed', data: { release: E, running: 'a'.repeat(40), stage: 'start', error: 'x', id: 'one' } };
  d.keeperEvent('switched', { release: F });
  d.again(failed, '');
  d.again(failed, '');
  assert.deepEqual([ends(), d.info().releasing], [['release.switched', 'release.failed'], true]);
  d.again({ t: 'committed', release: E, previous: null, id: 'two' }, '');
  assert.deepEqual([ends().length, d.info().rollout], [2, null], 'another release\'s: no computer is moved to it');
  // Its own, which the hub before it died without writing down: taken as said the first time, the computers moved too.
  d.again({ t: 'committed', release: F, previous: E, id: 'three' }, '');
  await sleep(10);
  assert.deepEqual([ends().at(-1), d.info().rollout?.release, news.untold().map((n) => n.kind)], ['release.committed', F, ['back', 'live']]);
  assert.deepEqual(readNews({ untold: news.untold() }).untold![0], { kind: 'back', release: E, to: 'a'.repeat(40), reason: 'x', failed: true }, 'kept in the shape a hub from before reads (ADR-016)');
  d.standby();
  const moved = events.length;
  d.again({ t: 'committed', release: F, previous: E, id: 'three' }, '');
  assert.equal(events.length, moved, 'recorded: no second rollout');
});

test('O-18 AC-4: a hub that just took the port and hears its release was committed waits for its computers to redial it, then moves them', async () => {
  const { d, node, events } = desk();
  const late = { id: 'n2', name: 'beta', online: false, keeper: true, release: 'old' } as NodeInfo;
  node(late);
  const started = () => events.find((e) => e.kind === 'release.rollout.started')?.data;
  d.resume(5000);
  d.again({ t: 'committed', release: 'f'.repeat(40), previous: null, id: 'one' }, '');
  await sleep(250);
  assert.equal(started(), undefined, 'beta may still be on its way');
  // Replaced as it waits, and back after a rollback: it waits for it again.
  d.standby();
  d.resume(5000);
  await sleep(250);
  assert.equal(started(), undefined);
  late.online = true;
  for (let i = 0; i < 100 && !started(); i++) await sleep(20);
  assert.deepEqual(started(), { release: 'f'.repeat(40), nodes: ['alpha', 'beta'], skipped: [] });
  d.standby();
});

test('O-18 AC-5: an end is recorded before Lysica\'s news of it, so a failure there never loses it', () => {
  const { d, host, events } = desk();
  const broken = () => { throw new Error('disk full'); };
  Object.assign(host.news, { live: broken, back: broken, failed: broken });
  assert.throws(() => d.keeperEvent('rolled-back', { release: 'e'.repeat(40), to: 'f'.repeat(40), reason: 'x' }), /disk full/);
  assert.throws(() => d.keeperEvent('failed', { release: 'e'.repeat(40), error: 'x' }), /disk full/);
  assert.throws(() => d.committed('f'.repeat(40), null), /disk full/);
  assert.deepEqual(events.map((e) => e.kind), ['release.rolled-back', 'release.failed', 'release.committed']);
});

test('the first release a hub knows of is no news, and a release given up again at each start is told once', () => {
  const { news } = desk();
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  news.runs(A);
  news.runs(A);
  assert.deepEqual(news.untold(), []);
  news.live(B, A, { subjects: ['One'], total: 1, dropped: 0 });
  news.take();
  news.back(B, A, 'could not start it', true);
  assert.equal(news.take().length, 1);
  news.back(B, A, 'could not start it', true);
  assert.deepEqual(news.untold(), [], 'told already: the next start says nothing new');
  news.back(B, A, 'its canary failed');
  news.back(B, A, 'its canary failed again');
  assert.equal(news.untold().length, 2, 'a release the owner tried again is');
  news.runs(null);
  assert.equal(news.untold().length, 2, 'a source checkout is no release to tell of');
});

test('news that could not be told comes back before what arrived meanwhile, and only the newest are kept', () => {
  const { news } = desk();
  news.behind('a'.repeat(40), 'alpha', 'first');
  const taken = news.take();
  news.behind('a'.repeat(40), 'alpha', 'second');
  news.putBack(taken);
  assert.deepEqual(news.untold().map((n) => n.kind === 'behind' && n.reason), ['first', 'second']);
  for (let i = 0; i < 20; i++) news.behind('a'.repeat(40), 'alpha', String(i));
  assert.deepEqual(news.untold().map((n) => n.kind === 'behind' && n.reason), ['12', '13', '14', '15', '16', '17', '18', '19']);
});

test('the owner may release while computers are moving; the supervisor waits', async () => {
  const { d } = desk();
  d.allowSupervisor(true);
  d.committed('f'.repeat(40), null);
  await sleep(10);
  await assert.rejects(d.request('origin/main', 'supervisor'), (e: Error & { status?: number }) => e.status === 409);
  assert.equal((await d.request('origin/main', 'human')).release, 'f'.repeat(40));
  d.standby();
});

test('the supervisor does not release while the owner is typing (a new hub closes their terminal for a moment)', async () => {
  const { d, type } = desk();
  d.allowSupervisor(true);
  type(true);
  await assert.rejects(d.request('origin/main', 'supervisor'), (e: Error & { status?: number }) => e.status === 409 && /owner is typing/.test(e.message));
  assert.equal((await d.request('origin/main', 'human')).release, 'f'.repeat(40), 'the owner, typing or not');
  type(false);
  assert.equal((await d.request('origin/main', 'supervisor')).release, 'f'.repeat(40));
  d.standby();
});
