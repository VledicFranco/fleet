// How the computers hold up, over HTTP and over real links (O-19): what a computer that leaves, falls silent or dials again counts,
// a key typed in the page of a session, and that neither a release nor the end of the hub is any computer's drop.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import type { ComputerDay, FleetHealth, HealthDay } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { hubFeatures } from './features.ts';
import { closeAll, owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
/** The hub's own list of features, of which the one that counts runs: what main.ts calls is called here. */
const counting = (w: World) => { const observe = hubFeatures(w.hub).find((f) => f.name === 'observe')!; observe.start!(); return observe; };
/** How often each computer dropped out, on whatever days, as it lies in the file. */
const drops = (w: World) => {
  const all: Record<string, number> = {};
  for (const day of w.db.state('observe.days', (v) => v as { computers: ComputerDay[] }).all().values()) for (const c of day.computers) all[c.nodeId] = (all[c.nodeId] ?? 0) + c.drops;
  return all;
};
const gone = (w: World) => [...w.db.state('observe.gone', (v) => v).all().keys()];

/** A hub that counts, and the ways to ask it how its computers are. */
async function api(t: TestContext) {
  const w = await world(), observe = counting(w), { base, cookie } = await owner(w);
  t.after(() => closeAll(() => observe.close!(), () => w.done()));
  const as = { human: { cookie }, supervisor: { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` }, nobody: {} };
  const ask = async (who: keyof typeof as, asks = '') => {
    observe.standby!(false); // what was counted is written: the server's own counts are another list's
    const r = await fetch(`http://${base}/api/observe/health${asks}`, { headers: as[who] as Record<string, string> });
    return { status: r.status, body: await r.json() as FleetHealth };
  };
  return { w, base, cookie, ask, health: async () => (await ask('human')).body };
}
/** The days' rows as one list: a test may run over midnight. */
const rows = <K extends 'computers' | 'sessions'>(h: FleetHealth, of: K): HealthDay[K] => h.days.flatMap((d) => d[of] as never[]) as HealthDay[K];

test('O-19 AC-1: the owner and the supervisor read how each computer is and how often it dropped out; nobody else does, and only for days there are', async (t) => {
  const { w, ask, health } = await api(t);
  await w.node('idle', { nodeId: 'steady' });
  const asleep = await w.node('idle', { nodeId: 'asleep', autoPong: false }), left = await w.node('idle', { nodeId: 'left' });
  await w.node('idle', { nodeId: 'flaps' });
  await w.node('idle', { nodeId: 'flaps' }); // its first link is still open here
  left.close();
  await left.left();
  const h = await health(), now = Object.fromEntries(h.now.map((c) => [c.nodeId, c])), recent = (at: string | null) => at !== null && Math.abs(Date.now() - Date.parse(at)) < 120_000;
  assert.deepEqual(h.now.map((c) => [c.nodeId, c.online, recent(c.since)]).sort(), [['asleep', true, true], ['flaps', true, true], ['left', false, true], ['steady', true, true]]);
  assert.deepEqual([now.asleep.answersMs, now.left.answersMs, now.steady.answersMs! > 0, now.flaps.answersMs! > 0], [null, null, true, true], 'linked and silent is not away');
  assert.deepEqual(rows(h, 'computers').map((c) => [c.nodeId, c.drops, c.toComputer]).sort(), [['flaps', 1, null], ['left', 1, null]]);
  assert.deepEqual([(await ask('supervisor', '?days=1')).status, (await ask('human', '?days=90&until=2999-01-01')).status, (await ask('nobody')).status], [200, 200, 401]);
  for (const asks of ['days=0', 'days=91', 'days=x', 'until=today', 'until=2026-02-30']) assert.equal((await ask('human', `?${asks}`)).status, 400, asks);
  asleep.close();
});

test('O-19 AC-2: a key typed in a session\'s page counts under that session on both its ways, and its computer has the one that is its own', async (t) => {
  const { w, base, cookie, health } = await api(t), n = await w.node('idle');
  const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
  t.after(() => page.close());
  await new Promise((r) => { page.once('message', r); });
  const types = (data: string) => page.send(JSON.stringify({ t: 'input', sessionId: 's-n1', data }));
  types('\u001b[I');
  await until('what xterm sends by itself to arrive', () => n.calls.some((c) => c.method === 'session.input'));
  assert.deepEqual(rows(await health(), 'sessions'), []);
  types('a');
  let h = await health();
  for (let i = 0; i < 1000 && !rows(h, 'sessions').some((s) => s.toComputer && s.toPage); i++) h = await health();
  const [s] = rows(h, 'sessions');
  assert.deepEqual([s.sessionId, s.nodeId, s.toComputer?.few, s.toPage?.few], ['s-n1', 'n1', true, true]);
  assert.deepEqual(rows(h, 'computers'), [{ nodeId: 'n1', drops: 0, awaySec: 0, toComputer: s.toComputer }]);
  assert.deepEqual(h.days.find((d) => d.toPage)?.toPage, s.toPage);
});

test('O-19 AC-3: a hub that stops ends every link itself, and none of them is a drop', async (t) => {
  for (const [stops, counted] of [[true, {}], [false, { n1: 1 }]] as const) {
    const w = await world(), observe = counting(w);
    t.after(() => closeAll(() => observe.close!(), () => w.done()));
    const n = await w.node('idle');
    if (stops) observe.stop!();
    w.hub.closeAll();
    await n.left();
    await until('the end of the link to be told', () => w.db.recentEvents().some((e) => e.kind === 'node.disconnected'));
    await observe.close!();
    assert.deepEqual([drops(w), gone(w)], [counted, Object.keys(counted)], stops ? 'as main.ts stops it' : 'the control: a link that ends so with the hub going on');
  }
});

test('O-19 AC-3: a hub that hands its computers over to the one of a new release counts no drop, nor does the new one', async () => {
  const old = await world(), first = counting(old);
  let next: World | undefined, second: ReturnType<typeof counting> | undefined;
  try {
    const n = await old.node('idle');
    next = await world(old.dir);
    second = counting(next);
    first.standby!(false);
    old.hub.standby();
    await n.left();
    next.hub.activate();
    await next.node('idle');
    await first.close!();
    second.standby!(false);
    assert.deepEqual([drops(next), gone(next)], [{}, []]);
    assert.equal(next.hub.nodes.get('n1')?.online, true);
  } finally { await closeAll(() => first.close!(), () => old.done(next !== undefined), () => second?.close!(), () => next?.done()); }
});

test('O-19 AC-3: a computer that restarts into a release drops out neither as it goes nor as it is back before its old link closed here; one that is cut while it waits for its turns does', async (t) => {
  const R = 'f'.repeat(40), w = await world(undefined, R), observe = counting(w);
  t.after(() => closeAll(() => w.hub.standby(), () => observe.close!(), () => w.done()));
  const asNode = { hello: { release: 'a'.repeat(40), keeper: true }, results: { 'node.update': { started: true } } };
  const says = async (n: Awaited<ReturnType<World['node']>>, kind: string) => { n.send({ t: 'event', event: { kind: `node.update.${kind}`, at: new Date().toISOString(), data: { release: R } } }); await n.heard(); };
  const counted = () => { observe.standby!(false); return drops(w).n1 ?? 0; };
  let n = await w.node('idle', asNode);
  w.hub.releases.committed(R, null);
  await until('the rollout to ask it', () => w.hub.releases.info().rollout?.nodes[0]?.state === 'updating');
  await says(n, 'draining');
  n = await w.node('idle', asNode); // its line flaps: it dials again over the link that is still open here
  assert.equal(counted(), 1);
  n.close();
  await n.left();
  assert.equal(counted(), 2);
  n = await w.node('idle', asNode);
  await says(n, 'draining');
  await says(n, 'restarting');
  n = await w.node('idle', { hello: { release: R, keeper: true } }); // the new process is quicker than the old link's end
  n.close(); // and is taken back
  await n.left();
  n = await w.node('idle', asNode);
  assert.deepEqual([counted(), gone(w)], [2, []]);
  assert.deepEqual(w.db.recentEvents().filter((e) => e.kind === 'node.connected' || e.kind === 'node.disconnected').map((e) => [e.kind.slice(5), e.data.again ?? e.data.update ?? null]), [
    ['connected', null], ['connected', true], ['disconnected', null], ['connected', null], ['connected', null], ['disconnected', true], ['connected', null],
  ]);
  await says(n, 'failed');
  n.close();
  await n.left();
  assert.equal(counted(), 3, 'once its keeper has given its verdict, a link that ends is one again');
});
