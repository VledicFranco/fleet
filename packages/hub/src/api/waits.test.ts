// Long polls (POST /api/sessions/:id/wait) on a real hub and server: what ends them early, and what they answer then
// (a stop, a hand-over to a new release, a caller hanging up, a session removed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { owner, sleep, soon, world } from './world.testkit.ts';

test('a hub stopping ends its long polls at once (timedOut), and a wait asked while it stops does not start unless it holds already', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const waiting = w.hub.waitSession('s1', (s) => s.state === 'idle', 60_000);
    await sleep(50);
    w.hub.closeAll();
    assert.equal(await soon(waiting), false, 'answered timedOut at once, so the caller asks again (the next hub)');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'idle', 60_000), 100), false, 'asked while it stops: at once');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'busy', 60_000), 100), true, 'a condition that holds already is answered as it is');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a standby ends the waits already open; a wait asked on standby waits as usual, until the stop', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const idle = (s: SessionInfo) => s.state === 'idle';
    const open = w.hub.waitSession('s1', idle, 60_000);
    await sleep(50);
    w.hub.standby();
    assert.equal(await soon(open), false, 'ended by the standby: the caller asks the new hub');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'busy', 60_000)), true, 'a condition that holds is answered on standby too');
    let settled: boolean | null = null;
    const onStandby = w.hub.waitSession('s1', idle, 60_000).then((v) => { settled = v; return v; });
    await sleep(100);
    assert.equal(settled, null, 'asked on standby, it waits: a rollback may make this hub the active one again');
    w.hub.closeAll();
    assert.equal(await soon(onStandby), false, 'the stop ends it');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a caller that hangs up ends its wait, whether before it is asked or while it waits', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const idle = (s: SessionInfo) => s.state === 'idle';
    const gone = new AbortController();
    gone.abort();
    assert.equal(await soon(w.hub.waitSession('s1', idle, 60_000, gone.signal)), false, 'already gone');
    const leaving = new AbortController();
    const waiting = w.hub.waitSession('s1', idle, 60_000, leaving.signal);
    await sleep(50);
    leaving.abort();
    assert.equal(await soon(waiting), false, 'at once, not at its timeout');
    assert.equal(w.hub.bus.listenerCount('session:s1'), 0, 'nothing left listening');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a caller hanging up on POST /api/sessions/:id/wait ends the wait on the hub', async () => {
  const w = await world();
  try {
    await w.node('busy');
    const { base, cookie } = await owner(w);
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const caller = new AbortController();
    const asked = fetch(`http://${base}/api/sessions/s-n1/wait`, { method: 'POST', signal: caller.signal, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ until: 'idle', timeoutMs: 60_000 }) }).catch(() => 'hung up');
    for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') === 0; i++) await sleep(25);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, 'the wait is open');
    caller.abort();
    assert.equal(await asked, 'hung up');
    for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') > 0; i++) await sleep(25);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 0, 'not held for its timeout');
  } finally { await w.done(); }
});

test('a session its node no longer lists ends the waits on it at once', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const waiting = w.hub.waitSession('s-n1', (s) => s.state === 'idle', 60_000);
    await sleep(50);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, 'the wait is open');
    n1.forget();
    assert.equal(await soon(waiting, 5000), false, 'removed: answered at once (the inventory crosses a socket), not at the timeout');
    assert.equal(w.hub.sessions.has('s-n1'), false);
  } finally { await w.done(); }
});

test('what POST /wait answers when it ends early: the session as it is now on a standby or a stop, as it was when it began if removed', async () => {
  for (const end of ['standby', 'stop', 'removed'] as const) {
    const w = await world();
    try {
      const n1 = await w.node('busy');
      const { base, cookie } = await owner(w);
      for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
      assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
      const asked = fetch(`http://${base}/api/sessions/s-n1/wait`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ until: 'exited', timeoutMs: 60_000 }) })
        .then(async (r) => (await r.json()) as { timedOut: boolean; session?: SessionInfo });
      for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') === 0; i++) await sleep(25);
      assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, `${end}: the wait is open`);
      n1.session('idle'); // a change that does not end the wait
      for (let i = 0; i < 40 && w.hub.sessions.get('s-n1')?.state !== 'idle'; i++) await sleep(25);
      assert.equal(w.hub.sessions.get('s-n1')?.state, 'idle', `${end}: the node's change reached the hub`);
      if (end === 'standby') w.hub.standby();
      else if (end === 'stop') w.hub.closeAll();
      else n1.forget();
      const got = await soon(asked, 5000);
      assert.notEqual(got, 'still waiting', `${end}: answered at once`);
      const r = got as { timedOut: boolean; session?: SessionInfo };
      assert.equal(r.timedOut, true, end);
      assert.equal(r.session?.state, end === 'removed' ? 'busy' : 'idle', `${end}: the session ${end === 'removed' ? 'as it was when the wait began' : 'as it is now'}`);
    } finally { await w.done(); }
  }
});

test('a session its node says it removed (forgotten) ends the waits on it at once', async () => {
  const w = await world();
  try {
    const n1 = await w.node('exited');
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const waiting = w.hub.waitSession('s-n1', (s) => s.state === 'awaiting-permission', 60_000);
    await sleep(50);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, 'the wait is open');
    n1.removed();
    assert.equal(await soon(waiting, 5000), false, 'removed: answered at once (the message crosses a socket), not at the timeout');
    assert.equal(w.hub.sessions.has('s-n1'), false);
  } finally { await w.done(); }
});

test('the stand-in node fails at once when the hub refuses its link (a hub on standby), instead of waiting forever', async () => {
  const w = await world();
  try {
    w.hub.standby();
    await assert.rejects(soon(w.node('idle'), 2000).then((v) => { if (v === 'still waiting') throw new Error('still waiting'); return v; }), /before its welcome \(1012\)/);
  } finally { await w.done(); }
});

test('POST /wait refuses an unknown condition or a timeout that is not 0 ms or more, with a 400 that says why', async () => {
  const w = await world();
  try {
    await w.node('busy');
    const { base, cookie } = await owner(w);
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const ask = (body: unknown) => fetch(`http://${base}/api/sessions/s-n1/wait`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(async (r) => ({ status: r.status, body: (await r.json()) as { error?: string; timedOut?: boolean } }));
    const typo = await ask({ until: 'idel' });
    assert.equal(typo.status, 400);
    assert.match(typo.body.error ?? '', /until must be one of idle, permission, change, exited/);
    const soonish = await ask({ until: 'idle', timeoutMs: 'soon' });
    assert.equal(soonish.status, 400);
    assert.match(soonish.body.error ?? '', /timeoutMs must be a number/);
    assert.deepEqual(await ask({ until: 'change', timeoutMs: 0 }), { status: 200, body: { session: w.hub.sessions.get('s-n1'), timedOut: true } }, 'a valid wait still answers');
  } finally { await w.done(); }
});

