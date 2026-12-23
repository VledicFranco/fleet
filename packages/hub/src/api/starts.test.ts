// A start whose sender gave it an id, on a real hub and server with a stand-in node: sent again, as a browser does by itself
// when its line is cut, it is not done again, whatever became of it, nor by the hub that takes over.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { START_KEPT_MS, Starts } from './starts.ts';
import { arrived, owner, soon, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
type Answer = { status: number; body: Record<string, unknown> };
const accounts = [{ id: 'a1', status: 'ready' }];
const ASK = { nodeId: 'n1', cwd: '/w', name: 'w', prompt: 'Fix the typo.', spawnId: 'mark-1' };
const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => {
  const t = new Date().toISOString();
  return { id, nodeId: 'n1', accountId: 'a1', name: 'w', cwd: '/w', role: 'worker', state: 'busy', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...over };
};
const asOwner = async (w: World) => {
  const { base, cookie } = await owner(w);
  return async (body: Record<string, unknown>): Promise<Answer> => {
    const r = await fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
};
const spawns = (n: Node) => n.calls.filter((c) => c.method === 'session.spawn').map((c) => c.params.spawnId);
/** The stand-in node answers the spawn it holds. */
const answers = (n: Node, says: { result: SessionInfo } | { error: string }) => n.send({ t: 'rpc.result', id: n.held.at(-1)!.id, ok: 'result' in says, ...says });
const audited = (w: World) => w.db.auditEvents().filter((e) => e.kind === 'audit.spawn').length;

test('sent again while the first is on its way, and after: one session, the same answer; with another body it is refused', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, hold: ['session.spawn'] }), start = await asOwner(w);
    const first = start(ASK);
    await arrived(n, 'session.spawn');
    const again = start(ASK);
    assert.equal(await soon(again, 300), 'still waiting', 'nobody knows yet');
    answers(n, { result: session('s-new', { spawnId: 'mark-1' }) });
    assert.deepEqual([(await first).body.id, (await again).body.id], ['s-new', 's-new']);
    n.send({ t: 'session', session: session('s-new', { spawnId: 'mark-1', state: 'idle' }) });
    await n.heard();
    const later = await start(ASK);
    assert.deepEqual([later.status, later.body.id, later.body.state], [200, 's-new', 'idle'], 'as it is by now');
    const other = await start({ ...ASK, prompt: 'Delete the old price tables.' });
    assert.deepEqual([other.status, other.body.error], [409, 'this spawnId came with another start: give each its own']);
    assert.deepEqual([spawns(n), audited(w)], [['mark-1'], 1], 'the computer keeps the id with the session');
  } finally { await w.done(); }
});

test('a refused start stays refused, in the same words, though it would go through by now', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, hold: ['session.spawn'] }), start = await asOwner(w);
    const first = start(ASK);
    await arrived(n, 'session.spawn');
    const again = start(ASK);
    answers(n, { error: 'node session cap reached (4)' });
    const refused = { status: 409, body: { error: 'node session cap reached (4)' } };
    assert.deepEqual([await first, await again, await start(ASK)], [refused, refused, refused]);
    // By the hub itself, before the computer is asked.
    const none = { ...ASK, accountId: 'a9', spawnId: 'mark-2' };
    assert.deepEqual([await start(none), await start(none)].map((r) => r.status), [400, 400]);
    assert.deepEqual(spawns(n), ['mark-1']);
    const next = start({ ...ASK, spawnId: 'mark-3' });
    await until('another start, which is done', () => spawns(n).length === 2);
    answers(n, { result: session('s-new', { spawnId: 'mark-3' }) });
    assert.equal((await next).status, 200);
  } finally { await w.done(); }
});

test('a refusal that quotes git: sent again the owner reads git\'s own line again', async () => {
  const w = await world();
  try {
    const ownerError = 'could not make a worktree in /w: fatal: bad object HEAD';
    const refuse = { 'session.spawn': { error: 'could not make a worktree in the repository of /w', ownerError } };
    const n = await w.node('idle', { accounts, hello: { worktrees: true }, refuse }), start = await asOwner(w);
    const refused = { status: 400, body: { error: ownerError } }, tree = { ...ASK, worktree: true };
    assert.deepEqual([await start(tree), await start(tree), spawns(n)], [refused, refused, ['mark-1']]);
  } finally { await w.done(); }
});

test('a refusal that cannot be written down, for the disk is full by then, is still what the owner is told', async () => {
  const w = await world();
  const file = new DatabaseSync(path.join(w.dir, 'fleet.db'));
  try {
    file.exec("CREATE TRIGGER full BEFORE UPDATE ON feature_state BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    const n = await w.node('idle', { accounts, refuse: { 'session.spawn': 'node session cap reached (4)' } }), start = await asOwner(w);
    assert.deepEqual([await start(ASK), spawns(n)], [{ status: 409, body: { error: 'node session cap reached (4)' } }, ['mark-1']]);
    assert.equal(w.db.state('sessions.starts', (v) => v as { failed?: unknown }).get('mark-1')?.failed, undefined, 'it was not written');
  } finally { file.close(); await w.done(); }
});

test('a start under way for longer than a hub waits for the one before it, as while git makes a worktree: sent again it gets the same answer', async () => {
  const w = await world();
  try {
    const starts = new Starts(w.hub, 50);
    let begun = (_: SessionInfo): void => undefined;
    const first = starts.once('mark-1', ASK, () => new Promise((is) => { begun = is; }));
    const again = starts.once('mark-1', ASK, () => assert.fail('started again'));
    assert.equal(await soon(again, 400), 'still waiting');
    begun(session('s-new', { spawnId: 'mark-1' }));
    assert.deepEqual([(await first).id, (await again).id], ['s-new', 's-new']);
  } finally { await w.done(); }
});

test('an id that a session has, though no start is remembered by it, is refused, however often it is sent', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, results: { 'session.spawn': session('s-new') } }), start = await asOwner(w);
    n.send({ t: 'session', session: session('s-hers', { spawnId: 'mark-1' }) });
    await n.heard();
    const refused = { status: 409, body: { error: 'a session has this spawnId already: give each start its own' } };
    assert.deepEqual([await start(ASK), await start(ASK), spawns(n)], [refused, refused, []]);
    assert.equal((await start({ ...ASK, spawnId: 'mark-2' })).status, 200);
  } finally { await w.done(); }
});

test('a computer lost before it answered: asked again nobody knows, until its session turns up with the id', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, hold: ['session.spawn'] }), start = await asOwner(w);
    const first = start(ASK);
    await arrived(n, 'session.spawn');
    n.close();
    const lost = { status: 503, body: { error: 'node disconnected' } };
    assert.deepEqual([await first, await start(ASK)], [lost, lost]);
    const back = await w.node('idle', { accounts });
    back.send({ t: 'session', session: session('s-late', { spawnId: 'mark-1' }) });
    await back.heard();
    assert.deepEqual([(await start(ASK)).body.id, spawns(back)], ['s-late', []]);
  } finally { await w.done(); }
});

test('across a release: the hub that takes over starts nothing again, and gives what became of it with the one before', async () => {
  for (const goes of ['starts', 'refused'] as const) {
    const old = await world();
    let next: World | undefined; // removes the data dir the two share
    try {
      next = await world(old.dir);
      const n = await old.node('idle', { accounts, hold: ['session.spawn'] }), before = await asOwner(old), after = await asOwner(next);
      const first = before(ASK);
      await arrived(n, 'session.spawn');
      old.hub.standby();
      next.hub.activate();
      const again = after(ASK);
      assert.equal(await soon(again, 300), 'still waiting', 'the hub before it is not done with it');
      assert.equal((await after({ ...ASK, prompt: 'Delete the old price tables.' })).status, 409);
      if (goes === 'refused') {
        answers(n, { error: 'node session cap reached (4)' });
        assert.deepEqual([(await first).status, (await again).body], [409, { error: 'node session cap reached (4)' }]);
      } else {
        answers(n, { result: session('s-new', { spawnId: 'mark-1' }) });
        assert.equal((await first).body.id, 's-new');
        const n2 = await next.node('idle', { accounts });
        n2.send({ t: 'session', session: session('s-new', { spawnId: 'mark-1' }) });
        assert.equal((await again).body.id, 's-new');
        assert.deepEqual(spawns(n2), []);
      }
      assert.deepEqual(spawns(n), ['mark-1']);
    } finally { try { await old.done(next !== undefined); } finally { await next?.done(); } }
  }
});

test('a hub that died over a start: the next one says that nobody knows, and starts nothing', async () => {
  const w = await world();
  try {
    const died = new Starts({ db: w.db, sessions: new Map() }), next = new Starts({ db: w.db, sessions: w.hub.sessions }, 200);
    void died.once('mark-1', ASK, () => new Promise(() => undefined));
    const again = () => next.once('mark-1', ASK, () => assert.fail('started again'));
    await assert.rejects(again(), (e: { status?: number }) => e.status === 504);
    w.hub.sessions.set('s-new', session('s-new', { spawnId: 'mark-1' }));
    assert.equal((await again()).id, 's-new');
  } finally { w.hub.sessions.delete('s-new'); await w.done(); }
});

test('without an id every request is a start, as before; the id is the owner\'s to give, a text, and is forgotten after a month', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, results: { 'session.spawn': session('s-new') } }), start = await asOwner(w);
    const { spawnId: _, ...plain } = ASK;
    assert.deepEqual([(await start(plain)).status, (await start(plain)).status, spawns(n)], [200, 200, [undefined, undefined]]);
    for (const bad of ['', 'x'.repeat(65), 7, null, {}]) assert.equal((await start({ ...ASK, spawnId: bad })).status, 400, JSON.stringify(bad));
    const { base } = await owner(w), token = (await import('../auth/index.ts')).loadSecrets(w.dir, {}).secrets.apiToken;
    const hers = await fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(ASK) });
    assert.deepEqual([hers.status, spawns(n).length], [403, 2]);
    const kept = w.db.state('sessions.starts', (v) => v as { asked: string; at: number });
    kept.set('old', { asked: 'x', at: Date.now() - START_KEPT_MS - 1000 });
    kept.set('month', { asked: 'x', at: Date.now() - START_KEPT_MS + 60_000 });
    assert.equal((await start(ASK)).status, 200);
    assert.deepEqual([...kept.all().keys()].sort(), ['mark-1', 'month']);
    assert.equal(JSON.stringify([...kept.all()]).includes('typo'), false, 'and never what was written');
  } finally { await w.done(); }
});
