// What reaches the hub over its links, on the real hub and its database: a message, or a part of one, that this version cannot read costs
// itself alone, and the log says which kind and which fields, never what stood in them; and a database that takes no writes costs the link
// of the computer it failed for, never the hub.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type SessionInfo } from '@fleet/protocol';
import { SessionGrants } from '../vault/index.ts';
import { owner, sleep, soon, until, world } from './world.testkit.ts';

/** The lines the hub writes into its log from now on. */
function logged(t: TestContext): string[] {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  return lines;
}
/** As on a full disk: from now on SQLite itself refuses every write, and reads go on. */
const writes = (w: Awaited<ReturnType<typeof world>>, on: boolean) => (w.db as unknown as { db: DatabaseSync }).db.exec(`PRAGMA query_only = ${on ? 0 : 1}`);
const at = '2026-12-22T10:00:00.000Z';
const session = (id: string, state: string): Record<string, unknown> => ({ id, nodeId: 'n1', accountId: 'a1', name: id, cwd: '/w', role: 'worker', state, createdAt: at, updatedAt: at, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
const states = (all: Iterable<SessionInfo>) => Object.fromEntries([...all].map((s) => [s.id, s.state]));

test('an inventory with a session and an account this hub cannot read keeps the others and counts as the computer\'s report; the log names the fields once', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a1', status: 'ready' }, { id: 'a2', status: 'napping' }] });
    assert.equal(w.hub.reported.has('n1'), true, 'its first inventory is its report: Lysica waits for no other');
    assert.deepEqual([[...w.hub.accounts.keys()], states(w.hub.sessions.values())], [['a1'], { 's-n1': 'idle' }]);
    for (let k = 0; k < 2; k++) n.send({ t: 'inventory', accounts: [], sessions: [session('s-n1', 'busy'), session('new', 'compacting'), session('good', 'idle')] });
    await n.heard();
    assert.deepEqual(states(w.hub.sessions.values()), { 's-n1': 'busy', good: 'idle' });
    assert.deepEqual(lines, [
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: inventory (accounts[].status)',
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: inventory (sessions[].state)',
    ]);
  } finally { await w.done(); }
});

test('a session its computer lists in a way this hub cannot read is not taken for removed: it stays as last read, but for its end, until the computer lists it no more', async (t) => {
  logged(t);
  const w = await world();
  try {
    const n = await w.node('busy');
    n.send({ t: 'session', session: session('gone', 'idle') });
    await n.heard();
    const removed: string[] = [];
    w.hub.bus.on('session.removed', (id: string) => removed.push(id));
    n.send({ t: 'inventory', accounts: [], sessions: [session('s-n1', 'compacting')] });
    await n.heard();
    assert.deepEqual([states(w.hub.sessions.values()), removed], [{ 's-n1': 'busy' }, ['gone']]);
    n.send({ t: 'inventory', accounts: [], sessions: [{ ...session('s-n1', 'exited'), cwd: '/w/moved', grant: 'advise' }] });
    await n.heard();
    const { state, cwd, grant } = w.hub.sessions.get('s-n1')!;
    assert.deepEqual([state, cwd, grant], ['exited', '/w', 'observe'], 'that it ended can be read by itself');
    n.forget();
    await n.heard();
    assert.deepEqual([w.hub.sessions.size, removed], [0, ['gone', 's-n1']]);
  } finally { await w.done(); }
});

test('a list with an entry that has no id to read says of nothing that it is gone, also once its computer is away, and the log says what is wrong with it; the other list does', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('busy', { accounts: [{ id: 'a1', status: 'ready' }] });
    w.db.budget.worker('session:s-n1');
    const kept = () => [states(w.hub.sessions.values()), [...w.hub.accounts.keys()], w.db.state('registry.sessions', (v) => v).count()];
    for (const nameless of [{ ...session('s-n1', 'busy'), id: 42 }, null]) {
      n.send({ t: 'inventory', accounts: [{ id: 'a1', status: 'ready', nodeId: 'n1', name: 'a1', configDir: '/c' }], sessions: [nameless] });
      await n.heard();
      assert.deepEqual(kept(), [{ 's-n1': 'busy' }, ['a1'], 1]);
    }
    n.send({ t: 'inventory', accounts: [], sessions: [{ ...session('s-n1', 'busy'), id: 42 }] });
    await n.heard();
    assert.deepEqual(kept(), [{ 's-n1': 'busy' }, [], 1]);
    assert.equal(lines[0], '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: inventory (sessions[].id)');
    n.close();
    await n.left();
    assert.equal(w.hub.budget.usage().workers.used, 1, 'a worker of the supervisor\'s holds its place');
  } finally { await w.done(); }
});

test('a message of a kind or with a field this hub does not know is left out and logged, and the link goes on', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle');
    n.send({ t: 'moon.phase', full: true });
    n.send({ t: 'session', session: session('s-n1', 'compacting') });
    n.session('busy');
    await n.heard();
    assert.equal(w.hub.sessions.get('s-n1')?.state, 'busy');
    assert.deepEqual(lines, [
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: moon.phase (a kind it does not know)',
      '[fleet-hub] computer "n1" sent what this version cannot read, so it is left out: session (session.state)',
    ]);
  } finally { await w.done(); }
});

test('a computer of another protocol version keeps its link, and the log says so once; one of the same version is no news', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    await w.node('idle', { nodeId: 'same' });
    for (let k = 0; k < 2; k++) {
      const n = await w.node('idle', { hello: { protocol: PROTOCOL_VERSION + 1 } });
      assert.equal(w.hub.nodes.get('n1')?.online, true);
      n.close();
      await n.left();
    }
    assert.deepEqual(lines, [`[fleet-hub] computer "n1" speaks version ${PROTOCOL_VERSION + 1} of the protocol and this hub version ${PROTOCOL_VERSION}: its link stays, and what this hub cannot read of it is left out and logged`]);
  } finally { await w.done(); }
});

test('what a page sends that this hub cannot read is logged too, and its socket goes on', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    const heard: string[] = [];
    page.on('message', (m) => heard.push((JSON.parse(String(m)) as { t: string }).t));
    await once(page, 'open');
    page.send(JSON.stringify({ t: 'input', sessionId: 's', data: 42 }));
    page.send('{');
    page.send(JSON.stringify({ t: 'ping' }));
    await until('the pong', () => heard.includes('pong'));
    assert.deepEqual(lines, [
      '[fleet-hub] a page sent what this version cannot read, so it is left out: input (data)',
      '[fleet-hub] a page sent what this version cannot read, so it is left out: something that is not JSON',
    ]);
    page.close();
  } finally { await w.done(); }
});

test('a database that takes no writes ends the link of the computer it failed for, its hello included, and never the hub; once it takes them again, the computer is back with all it has', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle');
    const { base, cookie } = await owner(w);
    const answers = async () => (await fetch(`http://${base}/api/fleet`, { headers: { cookie } })).status;
    const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
    const seen: boolean[] = [];
    page.on('message', (m) => { const x = JSON.parse(String(m)) as { t: string; node?: { online: boolean } }; if (x.t === 'node') seen.push(x.node!.online); });
    await once(page, 'open');

    writes(w, false);
    n.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', data: { lastMessage: 'secret' } } });
    await n.left();
    assert.equal(await answers(), 200);
    await until('the page to hear that it is offline', () => seen.at(-1) === false);

    for (let k = 0; k < 2; k++) {
      const again = new WebSocket(`ws://${base}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
      again.on('open', () => again.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'n1', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] })));
      assert.equal((await once(again, 'close'))[0], 4500, 'told to dial again');
      await n.left();
    }
    assert.equal(await answers(), 200);
    const why = 'attempt to write a readonly database';
    assert.deepEqual(lines, [
      `[fleet-hub] computer "n1": its event "hook.Stop" could not be kept and is lost (${why}). Its link is closed (4500); it dials again and says what it has now`,
      `[fleet-hub] computer "n1": that it went offline could not be recorded (${why})`,
      `[fleet-hub] computer "n1": its hello could not be kept (${why}). Its link is closed (4500); it dials again and says what it has now`,
    ], 'each once, however often it dials');

    writes(w, true);
    const back = await w.node('busy');
    assert.deepEqual([w.hub.nodes.get('n1')?.online, w.hub.reported.has('n1'), states(w.hub.sessions.values())], [true, true, { 's-n1': 'busy' }]);
    writes(w, false);
    back.send({ t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', data: {} } });
    await back.left();
    assert.equal(lines.length, 5, 'a computer that was back is news again');
    writes(w, true);
    page.close();
  } finally { await w.done(); }
});

test('a session or an account that is gone is told to every page and whoever waits for it before it is written, so also when the database takes no writes; the next inventory clears what stayed written', async (t) => {
  logged(t);
  const gone = {
    'session.removed': { t: 'session.removed', sessionId: 's-n1' },
    'an inventory without the session': { t: 'inventory', accounts: [], sessions: [] },
    'account.removed': { t: 'account.removed', accountId: 'a1' },
  };
  for (const [what, message] of Object.entries(gone)) {
    let grants!: SessionGrants;
    const w = await world(undefined, null, (hub, db) => { grants = new SessionGrants(hub, db.grants); grants.start(); return { vault: null, key: null, grants }; });
    try {
      const n = await w.node('idle', { accounts: [{ id: 'a1', status: 'ready' }] });
      grants.bind('hash', { id: 's-n1', nodeId: 'n1' }, ['KEY'], 'human');
      const { base, cookie } = await owner(w);
      const page = new WebSocket(`ws://${base}/ws`, { headers: { cookie, origin: `http://${base}` } });
      const heard: string[] = [];
      page.on('message', (m) => { const x = JSON.parse(String(m)) as { t: string; sessionId?: string; accountId?: string }; if (x.t.endsWith('.removed')) heard.push(`${x.t} ${x.sessionId ?? x.accountId}`); });
      await once(page, 'open');
      const removed: string[] = [];
      w.hub.bus.on('session.removed', (id: string) => removed.push(id));
      const waits = what === 'account.removed' ? null : w.hub.waitSession('s-n1', () => false, 60_000);

      writes(w, false);
      n.send(message);
      await n.left();
      writes(w, true);
      const told = what === 'account.removed' ? 'account.removed a1' : 'session.removed s-n1';
      await until(`${what}: the page to hear of it`, () => heard.includes(told), 2000);
      if (waits) assert.deepEqual([removed, await soon(waits)], [['s-n1'], false], what);

      const back = await w.node('idle');
      back.forget();
      await back.heard();
      const kept = (feature: string) => w.db.state(feature, (v) => v).count();
      assert.deepEqual([w.hub.sessions.size, w.hub.accounts.size, kept('registry.sessions'), kept('registry.accounts'), w.db.grants.sessions()], [0, 0, 0, 0, []], what);
      page.close();
    } finally { grants.stop(); await w.done(); }
  }
});

test('the events that were on their way behind what the hub could not keep are counted in its log, for they are lost with that link', async (t) => {
  const lines = logged(t);
  const w = await world();
  try {
    const n = await w.node('idle');
    const { base } = await owner(w);
    const stop = { t: 'event', event: { at, kind: 'hook.Stop', sessionId: 's-n1', data: {} } };
    writes(w, false);
    for (let k = 0; k < 4; k++) n.send(stop);
    await n.left();
    // A computer of a release that did not wait for its welcome sends all it had right behind its hello.
    const old = new WebSocket(`ws://${base}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    await once(old, 'open');
    for (const m of [{ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'n1', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] }, { t: 'inventory', accounts: [], sessions: [] }, stop]) old.send(JSON.stringify(m));
    await once(old, 'close');
    await until('both links to be told of', () => lines.filter((l) => l.includes('behind')).length === 2);
    assert.deepEqual(lines.filter((l) => l.includes('behind')), [
      '[fleet-hub] computer "n1": 3 more events were on their way behind that, and are lost with its link',
      '[fleet-hub] computer "n1": 1 more event was on its way behind that, and is lost with its link',
    ]);
    assert.deepEqual(w.db.sessionEvents('s-n1'), []);
    writes(w, true);
  } finally { await w.done(); }
});

test('a computer writes nothing into the log but what happened on it, and never as the owner: a forged audit, card, release or memory event changes neither the audit nor the memory, and is logged', async (t) => {
  const lines = logged(t);
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const n1 = await w.node('idle');
    const n2 = await w.node('idle', { nodeId: 'n2' });
    const { base, cookie } = await owner(w);
    const event = (n: typeof n1, kind: string, more: Record<string, unknown> = {}) => n.send({ t: 'event', event: { at, kind, actor: 'human', data: {}, ...more } });
    const get = async (route: string) => (await fetch(`http://${base}${route}`, { headers: { cookie } })).json();
    const remembered = async () => ((await get('/api/memory/search?q=milk')) as { hits: unknown[] }).hits.length;

    event(n1, 'hook.Stop', { sessionId: 's-n1', data: { lastMessage: 'buy milk' } });
    await n1.heard();
    for (let k = 0; k < 100 && !(await remembered()); k++) await sleep(20);
    assert.equal(await remembered(), 1, 'what the session said is in memory');
    assert.equal(w.db.sessionEvents('s-n1').find((e) => e.kind === 'hook.Stop')?.actor, 'system', 'the hub says who acted, never the computer');

    const before = JSON.stringify(await get('/api/audit'));
    const forged = ['audit.forget', 'audit.vault.reveal', 'audit.card.answer', 'card.expired', 'release.committed', 'memory.note', 'hookish', 'Session.exited'];
    for (const kind of forged) event(n2, kind, { sessionId: 's-n1' });
    event(n2, 'audit.forget', { sessionId: 's-n1' });
    await n2.heard();
    assert.equal(JSON.stringify(await get('/api/audit')), before);
    assert.equal(await remembered(), 1);
    assert.deepEqual(w.db.recentEvents(500).filter((e) => forged.includes(e.kind)), []);
    const refused = (from: string, kind: string) => `[fleet-hub] computer "${from}" sent an event a computer may not write (only hook.*, session.*, account.* and node.*), so it is refused: ${kind}`;
    assert.deepEqual(lines, forged.map((k) => refused('n2', k)), 'each once');

    // One that fills the log with kinds nobody knows hides neither its own forgery nor another's.
    for (let k = 0; k < 205; k++) n1.send({ t: `made-up-${k}` });
    event(n1, 'audit.forget');
    await n1.heard();
    event(n2, 'audit.trust');
    await n2.heard();
    assert.deepEqual(lines.slice(-2), [refused('n1', 'audit.forget'), refused('n2', 'audit.trust')]);
  } finally { await w.done(); }
});
