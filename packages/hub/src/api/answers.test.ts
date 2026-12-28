// The owner's answers with a mark, on a real hub and server with a stand-in node: sent again, as a browser does by itself when its line is
// cut before any reply, each is given once, and is told again what became of it, though what it answered is over by then.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MARK_KEPT_MS } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { Answers } from './answers.ts';
import { arrived, owner, soon, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;
type Node = Awaited<ReturnType<World['node']>>;
const accounts = ['a1', 'a2', 'a3'].map((id) => ({ id, status: 'ready' }));
const ASKED = { tool: 'Bash', summary: 'npm run deploy', at: '1' }, YES = { choice: 1, asked: ASKED, mark: 'm1' }, OK = { status: 200, body: { ok: true } };
const asOwner = async (w: World) => {
  const { base, cookie } = await owner(w);
  return async (what: string, body: object, as: Record<string, string> = { cookie }) => {
    const r = await fetch(`http://${base}/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', ...as }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
};
const asks = async (n: Node) => { n.session('awaiting-permission', { pendingPermission: ASKED }); await n.heard(); };
const given = (n: Node, method: string) => n.calls.filter((c) => c.method === `session.${method}`).length;
/** The answer YES as the server hands it over; `counted`: each end of it that is to be counted among what fails (O-4). */
const asked = () => {
  const counted: number[] = [];
  return { counted, c: { actor: 'human' as const, body: YES, url: new URL('http://hub/api/sessions/s-n1/answer'), countOnce: () => (status: number) => { counted.push(status); } } };
};
const audited = (w: World, kind: string) => w.db.auditEvents().filter((e) => e.kind === `audit.${kind}`).length;

test('sent again, an answer that counted is told as one that did, and is not given to what is asked by then: a permission, a folder, another account', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { accounts, results: { 'session.answer': { ok: true }, 'session.trust': { ok: true } } }), post = await asOwner(w);
    for (const [what, body, before, after] of [
      ['answer', YES, () => asks(n), () => n.session('busy')],
      ['trust', { mark: 'm2' }, () => n.session('gate', { gate: 'trust' }), () => n.session('gate', { gate: 'trust', otherFolder: true })],
      ['handoff', { mark: 'm3' }, () => n.session('limited', { autoRotate: false }), () => n.session('limited', { autoRotate: false, accountId: 'a1' })],
    ] as const) {
      await before();
      await n.heard();
      const first = await post(`sessions/s-n1/${what}`, body);
      after();
      await n.heard();
      const again = await post(`sessions/s-n1/${what}`, body);
      assert.deepEqual([first.status, again.status, given(n, what), audited(w, what)], [200, 200, 1, 1], what);
      if (what === 'handoff') assert.deepEqual([again.body.id, again.body.accountId], ['s-n1', 'a1'], 'the session as it is by now'); else assert.deepEqual([first, again], [OK, OK]);
    }
    const kept = [...w.db.state('answers.marks', (v) => v as object).all()];
    assert.deepEqual([kept.length, JSON.stringify(kept).includes('npm run')], [3, false], 'and never what was asked');
  } finally { await w.done(); }
});

test('the owner\'s word on a task, sent again: it counted, and is told so with the task as it is', async () => {
  const w = await world(undefined, null, undefined, {}, { tasks: true });
  try {
    const n = await w.node('idle', { accounts }), post = await asOwner(w);
    const { task } = w.db.tasks.add({ key: 'shop', objective: 'Open the shop.', output: 'the shop', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'human' });
    assert.ok(w.db.tasks.update(task.id, { attempts: 0 }, { status: 'suspended' }));
    const yes = { ok: true, mark: 'm1' }, first = await post(`tasks/${task.id}/confirm`, yes);
    assert.deepEqual([first.status, first.body.status], [200, 'solved']);
    assert.deepEqual([await post(`tasks/${task.id}/confirm`, yes), audited(w, 'task.confirm')], [first, 1]);
    assert.equal((await post(`tasks/${task.id}/confirm`, { ok: true, mark: 'm2' })).status, 409, 'another tap is another answer');
    await n.heard();
  } finally { await w.done(); }
});

test('sent again while it is on its way, it waits for the same reply; refused, it stays refused in the same words, though it would go in by now', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { hold: ['session.answer'] }), post = await asOwner(w), at = 'sessions/s-n1/answer';
    await asks(n);
    const first = post(at, YES);
    await arrived(n, 'session.answer');
    const again = post(at, YES);
    assert.equal(await soon(again, 200), 'still waiting');
    n.send({ t: 'rpc.result', id: n.held[0].id, ok: false, error: 'It no longer asks that: look at what it asks now' });
    const refused = { status: 409, body: { error: 'It no longer asks that: look at what it asks now' } };
    assert.deepEqual([await first, await again, await post(at, YES), given(n, 'answer')], [refused, refused, refused, 1]);
    const next = post(at, { ...YES, mark: 'm2' });
    await soon(next, 200);
    n.send({ t: 'rpc.result', id: n.held[1].id, ok: true, result: { ok: true } });
    assert.deepEqual([await next, given(n, 'answer')], [OK, 2], 'the next tap is an answer of its own');
  } finally { await w.done(); }
});

test('an answer under way for longer than a hub waits for the one before it: sent again it gets the same reply, and not that nobody knows', async () => {
  const w = await world();
  try {
    const answers = new Answers(w.hub, 50), { c, counted } = asked(), never = () => assert.fail('given again');
    let reply = (_: object): void => undefined;
    const first = answers.once(c, () => new Promise<object>((is) => { reply = is; }), never), again = answers.once(c, never, never);
    assert.equal(await soon(again, 400), 'still waiting');
    reply({ ok: true });
    assert.deepEqual([await first, await again, counted], [{ ok: true }, { ok: true }, []]);
  } finally { await w.done(); }
});

test('a hub has its last 50 replies at hand: the newest is told again as it was, the one that came before those only as given', async () => {
  const w = await world();
  try {
    const answers = new Answers(w.hub), { c } = asked(), give = (n: number) => answers.once<object>({ ...c, body: { mark: `m${n}` } }, () => ({ undo: n }), (first) => first ?? {});
    for (let n = 0; n <= 50; n++) await give(n);
    assert.deepEqual([await give(50), await give(1), await give(0)], [{ undo: 50 }, { undo: 1 }, {}]);
  } finally { await w.done(); }
});

test('across a release: the hub that takes over tells what became of it with the one before, once that is known, and gives nothing again', async () => {
  for (const counted of [true, false]) {
    const old = await world();
    let next: World | undefined;
    try {
      next = await world(old.dir);
      const n = await old.node('idle', { hold: ['session.answer'] }), before = await asOwner(old), after = await asOwner(next), at = 'sessions/s-n1/answer';
      await asks(n);
      const first = before(at, YES);
      await arrived(n, 'session.answer');
      old.hub.standby();
      next.hub.activate();
      const again = after(at, YES);
      assert.equal(await soon(again, 300), 'still waiting');
      n.send({ t: 'rpc.result', id: n.held[0].id, ok: counted, ...(counted ? { result: { ok: true } } : { error: 'It asks for nothing' }) });
      const told = counted ? OK : { status: 409, body: { error: 'It asks for nothing' } };
      const back = await next.node('busy');
      assert.deepEqual([await first, await again, await after(at, YES), given(n, 'answer'), given(back, 'answer')], [told, told, told, 1, 0]);
    } finally { await next?.done(true); await old.done(); }
  }
});

test('a hub that died over an answer: the next one says that nobody knows, and does not give it again; what cannot be written down is not given', async () => {
  const w = await world(), file = new DatabaseSync(path.join(w.dir, 'fleet.db'));
  try {
    const { c, counted } = asked(), never = () => assert.fail('given again');
    void new Answers(w.hub).once(c, () => new Promise(() => undefined), never);
    await assert.rejects(new Answers(w.hub, 150).once(c, never, never), { status: 504, message: 'what became of this is not known: look at how it stands before you do it again' });
    assert.deepEqual(counted, [504], 'the hub that died could not count it');
    const n = await w.node('idle'), post = await asOwner(w);
    await asks(n);
    file.exec("CREATE TRIGGER full BEFORE INSERT ON feature_state BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    assert.deepEqual(await post('sessions/s-n1/answer', { ...YES, mark: 'm2' }), { status: 507, body: { error: 'not given: Fleet could not write down that it was going to (database or disk is full)' } });
    file.exec("DROP TRIGGER full; CREATE TRIGGER full BEFORE UPDATE ON feature_state BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    assert.deepEqual([await post('sessions/s-n1/answer', { ...YES, mark: 'm3' }), given(n, 'answer')], [{ status: 200, body: { accepted: true } }, 1], 'given, whatever becomes of the record');
  } finally { file.close(); await w.done(); }
});

test('only the owner gives an answer its mark: a short text, for one answer alone, forgotten after a week; without one it is given each time it comes', async () => {
  const w = await world();
  try {
    const n = await w.node('idle', { results: { 'session.answer': { ok: true } } }), post = await asOwner(w), at = 'sessions/s-n1/answer';
    const her = { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    await asks(n);
    assert.deepEqual(await post(at, { ...YES, choice: 3 }, her), { status: 403, body: { error: 'only the owner gives an answer its mark' } });
    for (const mark of ['', 'x'.repeat(65), 7, null]) assert.deepEqual(await post(at, { ...YES, mark }), { status: 400, body: { error: 'mark is a text of 1 to 64 characters' } });
    assert.equal(given(n, 'answer'), 0);
    const kept = w.db.state('answers.marks', (v) => v as { asked: string; at: number }), now = Date.now();
    kept.set('old', { asked: 'x', at: now - MARK_KEPT_MS });
    kept.set('week', { asked: 'x', at: now - MARK_KEPT_MS + 60_000 });
    assert.deepEqual(await post(at, YES), OK);
    for (const [what, body] of [[at, { ...YES, choice: 3 }], ['sessions/s-n1/handoff', YES]] as const) assert.deepEqual(await post(what, body), { status: 409, body: { error: 'this mark came with another answer: give each its own' } });
    assert.deepEqual([...kept.all().keys()].sort(), ['m1', 'week']);
    const { mark: _, ...plain } = YES;
    assert.deepEqual([await post(at, plain), await post(at, plain), given(n, 'answer')], [OK, OK, 3]);
  } finally { await w.done(); }
});
