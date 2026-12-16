// The keeper with a stub hub (ADR-008): it starts her when none runs, revives her own session rather than starting a
// second, answers the folder question only for a session it started after the owner let her into that camp (never for
// one the owner is answering), backs off after a failure and says why, and waits while computers report in. The stub
// hub holds Maps like the real one: the review found the plan read Map.values() iterators twice and saw no accounts.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { campKey } from '../lysica/index.ts';
import type { Hub } from './hub.ts';
import { LysicaKeeper, LYSICA_ASLEEP, LYSICA_CURRENT, LYSICA_RETIRED, LYSICA_SUPERSEDING, LYSICA_TRUSTED } from './keeper.ts';

function stub(opts: { fail?: string; exitAtOnce?: boolean; failHandoff?: string; failKill?: boolean } = {}) {
  const settings = new Map<string, string>();
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const audits: string[] = [];
  const events: string[] = [];
  const handoffs: Array<[string, string, Record<string, unknown>]> = [];
  const node = { id: 'n1', name: 'desk', online: true, roots: ['/camp'], lastSeen: new Date().toISOString() } as NodeInfo;
  const hub = {
    bus: new EventEmitter(),
    nodes: new Map([[node.id, node]]),
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'ready' } as AccountInfo]]),
    sessions: new Map<string, SessionInfo>(),
    reported: new Set(['n1']),
    stopRequested: new Set<string>(),
    humanIsActive: (_id: string) => false,
    relaunchFor: (_s: SessionInfo): Record<string, unknown> => ({}),
    handoffRefusal: (_s: SessionInfo): string | null => null,
    startedAt: 0,
    cfg: { publicUrl: 'http://hub' },
    db: { setting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string) => { settings.set(k, v); } },
    audit: (_a: string, action: string) => { audits.push(action); },
    event: (e: { kind: string }) => { events.push(e.kind); },
    handoff: async (id: string, to: string) => {
      if (opts.failHandoff) throw new Error(opts.failHandoff);
      handoffs.push([id, to, hub.relaunchFor(hub.sessions.get(id)!)]);
      return hub.sessions.get(id)!;
    },
    rpc: async (_n: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'session.kill' && opts.failKill) throw new Error('rpc timeout');
      if (method === 'session.kill') hub.stopRequested.add(String(params.sessionId)); // as the node's exit event says
      if (method === 'session.forget') { hub.sessions.delete(String(params.sessionId)); return { ok: true }; }
      if (opts.fail) throw new Error(opts.fail);
      if (method === 'session.spawn') {
        const s = { id: `s${calls.length}`, nodeId: 'n1', accountId: String(params.accountId), role: 'supervisor', name: String(params.name), state: 'gate', gate: 'trust', cwd: String(params.cwd), createdAt: new Date().toISOString() } as SessionInfo;
        hub.sessions.set(s.id, s);
        return s;
      }
      if (method === 'session.revive') { const s = { ...hub.sessions.get(String(params.sessionId))!, state: opts.exitAtOnce ? 'spawning' as const : 'idle' as const }; hub.sessions.set(s.id, s); return s; }
      if (method === 'session.kill') { const s = { ...hub.sessions.get(String(params.sessionId))!, state: 'exited' as const }; hub.sessions.set(s.id, s); }
      return { ok: true };
    },
  };
  const keeper = new LysicaKeeper(hub as unknown as Hub, { apiToken: 'tok', enabled: true, bootGraceMs: 0 });
  return { hub, keeper, calls, audits, events, settings, handoffs };
}

test('starts her when none runs; leaves a gate the owner has not answered before to the owner', async () => {
  const t = stub();
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn']);
  assert.equal(t.calls[0].params.role, 'supervisor');
  assert.equal(t.calls[0].params.autoRotate, true);
  assert.deepEqual(t.calls[0].params.mcp, { hubUrl: 'http://hub', apiToken: 'tok' });
  // She waits at the folder question; the owner never let her into /camp, so the keeper does not answer it.
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn']);
  // The owner answers (the trust route records it) while the gate is still up: the keeper must not answer again.
  t.settings.set(LYSICA_TRUSTED, JSON.stringify([campKey('n1', '/camp')]));
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn']);
  assert.equal(t.keeper.status().state, 'awake');
});

test('a session it starts in a camp the owner already let her into gets that answer once', async () => {
  const t = stub();
  t.settings.set(LYSICA_TRUSTED, JSON.stringify([campKey('n1', '/camp')]));
  await t.keeper.wakeNow();
  await t.keeper.wakeNow();
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn', 'session.trust']);
  assert.deepEqual(t.audits, ['lysica.start', 'lysica.trust']);
});

test('her exited session is revived, not doubled', async () => {
  const t = stub();
  t.hub.sessions.set('old', { id: 'old', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'exited', cwd: '/camp', createdAt: '2026-12-14T00:00:00Z' } as SessionInfo);
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => [c.method, c.params.sessionId]), [['session.revive', 'old']]);
  assert.deepEqual(t.audits, ['lysica.revive']);
});

test('a failure backs off, is shown with its error, and "Try now" skips the back-off', async () => {
  const t = stub({ fail: 'account main needs login' });
  const st = await t.keeper.wakeNow();
  assert.equal(st.state, 'waiting');
  assert.equal(st.lastError, 'account main needs login');
  assert.ok(st.nextTryAt);
  assert.deepEqual(t.events, ['lysica.wake.failed']);
  await t.keeper.wakeNow();
  assert.equal(t.calls.length, 2, 'the owner asked: tried again at once');
});

test('waits, and says why, while a computer has not reported its sessions', async () => {
  const t = stub();
  t.hub.reported.clear();
  const st = await t.keeper.wakeNow();
  assert.equal(st.state, 'waiting');
  assert.match(st.reason ?? '', /report/);
  assert.equal(t.calls.length, 0);
});

const exitedLysica = (accountId = 'a1'): SessionInfo => ({ id: 'old', nodeId: 'n1', accountId, role: 'supervisor', name: 'Lysica', state: 'exited', cwd: '/camp', createdAt: '2026-12-14T00:00:00Z' } as SessionInfo);

test('her account is out of usage: her session moves to the account with headroom (the hub keeps accounts in a Map)', async () => {
  const t = stub();
  t.hub.accounts.set('a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'depleted', depletedUntil: '2999-01-01T00:00:00Z' } as AccountInfo);
  t.hub.accounts.set('a2', { id: 'a2', nodeId: 'n1', name: 'spare', status: 'ready' } as AccountInfo);
  t.hub.sessions.set('old', exitedLysica());
  await t.keeper.wakeNow();
  assert.deepEqual(t.handoffs.map(([id, to]) => [id, to]), [['old', 'a2']]);
  assert.deepEqual(t.handoffs[0][2].mcp, { hubUrl: 'http://hub', apiToken: 'tok' }, 'any handoff of her brings her current MCP server');
  assert.deepEqual(t.hub.relaunchFor({ role: 'worker', name: 'builder' } as SessionInfo), {}, 'a worker keeps what it was started with');
  assert.match(String(t.handoffs[0][2].appendSystemPrompt), /<identity>/);
});

test('the first computer has no ready account: she starts on the second', async () => {
  const t = stub();
  t.hub.nodes.set('n0', { id: 'n0', name: 'attic', online: true, roots: ['/attic'], lastSeen: new Date().toISOString() } as NodeInfo);
  t.hub.reported.add('n0');
  await t.keeper.wakeNow();
  assert.equal(t.calls[0].method, 'session.spawn');
  assert.equal(t.calls[0].params.accountId, 'a1');
  assert.equal(t.calls[0].params.cwd, '/camp');
});

test('a node without session.revive: she is started afresh instead, also when the owner asks again', async () => {
  const t = stub({ fail: 'unknown method session.revive' });
  t.hub.sessions.set('old', exitedLysica());
  await t.keeper.wakeNow();
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.revive', 'session.spawn'], 'the second ask starts her afresh, not another revive');
});

test('she exits right after every start: the back-off grows as time passes, and the same session is retried forever', async () => {
  // Real time, not forced steps: the keeper's own timer steps, with the clock moved past each back-off.
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T12:00:00Z') });
  try {
    const t = stub({ exitAtOnce: true });
    t.hub.sessions.set('old', exitedLysica());
    const step = () => (t.keeper as unknown as { step(): Promise<void> }).step();
    const die = () => { for (const s of t.hub.sessions.values()) t.hub.sessions.set(s.id, { ...s, state: 'exited' }); };
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      await step(); await step(); die();
      const next = t.keeper.status().nextTryAt;
      if (next) waits.push(Date.parse(next) - Date.now());
      mock.timers.tick(Math.max(5_000, ...(next ? [Date.parse(next) - Date.now() + 1] : [])));
    }
    assert.equal(t.calls.filter((c) => c.method === 'session.spawn').length, 0, 'her conversation is never given up by the keeper');
    assert.ok(t.calls.filter((c) => c.method === 'session.revive').length > 3, 'tried again after each back-off');
    assert.ok(t.calls.every((c) => c.params.sessionId === 'old'));
    assert.ok(waits.length >= 3 && waits.at(-1)! > waits[0], `the back-off grows: ${waits.join(', ')}`);
    assert.match(t.keeper.status().lastError ?? '', /right after every start/);
  } finally { mock.timers.reset(); }
});

test('the owner restarting her a few times in a minute is not a crash loop: the same session comes back each time', async () => {
  const t = stub();
  t.hub.sessions.set('old', exitedLysica());
  await t.keeper.wakeNow();
  for (let i = 0; i < 4; i++) {
    await t.hub.rpc('n1', 'session.kill', { sessionId: 'old' }); // her Restart button
    await t.keeper.settle();
  }
  assert.equal(t.calls.filter((c) => c.method === 'session.revive').length, 5);
  assert.equal(t.calls.filter((c) => c.method === 'session.spawn').length, 0);
  assert.equal(t.keeper.status().lastError, null);
  assert.equal(t.hub.sessions.get('old')?.state, 'idle');
});

test('a revive that fails (refused for now, or a start that fails) backs off and keeps her session', async () => {
  for (const fail of ['node session cap reached (8)', 'could not revive old: spawn ENOENT']) {
    const t = stub({ fail });
    t.hub.sessions.set('old', exitedLysica());
    for (let i = 0; i < 3; i++) await t.keeper.wakeNow();
    assert.deepEqual(t.calls.map((c) => c.method), ['session.revive', 'session.revive', 'session.revive'], fail);
  }
});

test('a revive carries her charter, her MCP server and model as they are now (an upgrade or a new token reaches her)', async () => {
  const t = stub();
  t.hub.sessions.set('old', exitedLysica());
  await t.keeper.wakeNow();
  const p = t.calls[0].params;
  assert.equal(t.calls[0].method, 'session.revive');
  assert.match(String(p.appendSystemPrompt), /<identity>/);
  assert.deepEqual(p.mcp, { hubUrl: 'http://hub', apiToken: 'tok' });
  assert.equal(p.model, null);
});

test('put to sleep by the owner: she is stopped and not started again until woken', async () => {
  const t = stub();
  t.hub.sessions.set('l', { ...exitedLysica(), id: 'l', state: 'idle' });
  t.settings.set(LYSICA_ASLEEP, 'true');
  const st = await t.keeper.settle();
  assert.equal(st.state, 'asleep', 'the sleep route answers asleep at once');
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill']);
  assert.deepEqual(t.audits, ['lysica.rest'], 'a stop for her sleep, not a retirement');
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), [], 'she wakes into the same conversation');
  await t.keeper.settle();
  assert.equal(t.calls.length, 1);
  assert.equal(t.keeper.status().state, 'asleep');
});

test('a retired duplicate is listed as retired (not deleted): when the one kept exits, that one is revived', async () => {
  const t = stub();
  t.hub.sessions.set('A', { ...exitedLysica(), id: 'A', state: 'idle', createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T09:00:00Z' });
  t.hub.sessions.set('B', { ...exitedLysica(), id: 'B', state: 'idle', createdAt: '2026-12-14T01:00:00Z', updatedAt: '2026-12-14T02:00:00Z' });
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => `${c.method}:${c.params.sessionId}`), ['session.kill:B'], 'the one used last (A) stays');
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), ['B']);
  t.hub.sessions.set('A', { ...t.hub.sessions.get('A')!, state: 'exited' });
  await t.keeper.settle();
  assert.equal(t.calls.at(-1)?.method, 'session.revive');
  assert.equal(t.calls.at(-1)?.params.sessionId, 'A');
});

test('the owner starts her afresh: her session is retired (stopped, kept on disk) and a new Lysica starts', async () => {
  const t = stub();
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  // While she runs: one call stops her and starts the new one, so the owner's request answers with the new session.
  await t.keeper.startFresh();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill', 'session.spawn']);
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), ['old']);
});

test('a move that fails backs off and is tried again; she is not started afresh behind the owner\'s back', async () => {
  const t = stub({ failHandoff: 'handoff failed: could not copy the conversation' });
  t.hub.accounts.set('a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'depleted', depletedUntil: '2999-01-01T00:00:00Z' } as AccountInfo);
  t.hub.accounts.set('a2', { id: 'a2', nodeId: 'n1', name: 'spare', status: 'ready' } as AccountInfo);
  t.hub.sessions.set('old', exitedLysica());
  for (let i = 0; i < 3; i++) await t.keeper.wakeNow();
  assert.equal(t.calls.filter((c) => c.method === 'session.spawn').length, 0);
  assert.match(t.keeper.status().lastError ?? '', /could not copy/);
});

test('the retired list is never pruned: a retired session the restarted hub has not heard of yet stays retired', async () => {
  const t = stub();
  t.settings.set(LYSICA_RETIRED, JSON.stringify(['away'])); // on a computer that has not reported since the hub restarted
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  await t.keeper.startFresh();
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]').sort(), ['away', 'old']);
});

test('start afresh waits until every online computer has reported (a session of hers there could not be retired)', async () => {
  const t = stub();
  t.hub.nodes.set('n2', { id: 'n2', name: 'laptop', online: true, roots: ['/l'], lastSeen: new Date().toISOString() } as NodeInfo);
  await assert.rejects(t.keeper.startFresh(), /reported/);
  assert.equal(t.calls.length, 0);
});

test('a retired session that will not stop does not keep her down: she starts anyway, and the failed stop is reported', async () => {
  const t = stub({ failKill: true });
  t.settings.set(LYSICA_RETIRED, JSON.stringify(['old']));
  t.hub.sessions.set('old', { ...exitedLysica(), state: 'idle' });
  await t.keeper.settle();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.kill', 'session.spawn']);
  assert.ok(t.events.includes('lysica.stop.failed'));
  // The failed stop has its own back-off: the next step neither calls that node again nor reports it again.
  await t.keeper.settle();
  assert.equal(t.calls.filter((c) => c.method === 'session.kill').length, 1);
  assert.equal(t.events.filter((e) => e === 'lysica.stop.failed').length, 1);
  // Its computer reconnects: the stop is tried again at once.
  t.hub.nodes.set('n1', { ...t.hub.nodes.get('n1')!, connectedAt: new Date().toISOString() });
  await t.keeper.settle();
  assert.equal(t.calls.filter((c) => c.method === 'session.kill').length, 2);
});

test('the hub asks the keeper before any handoff of her (a rotation included): refused while asleep or retired', () => {
  const t = stub();
  const her = { ...exitedLysica(), state: 'idle' } as SessionInfo;
  assert.equal(t.hub.handoffRefusal(her), null);
  t.settings.set(LYSICA_ASLEEP, 'true');
  assert.match(t.hub.handoffRefusal(her) ?? '', /asleep/);
  t.settings.set(LYSICA_ASLEEP, 'false');
  t.settings.set(LYSICA_RETIRED, JSON.stringify([her.id]));
  assert.match(t.hub.handoffRefusal(her) ?? '', /retired/);
});

test('her running session is remembered, and "start afresh" retires it even when its computer is away after a restart', async () => {
  const t = stub();
  t.hub.sessions.set('cur', { ...exitedLysica(), id: 'cur', state: 'idle' });
  await t.keeper.settle();
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_CURRENT) ?? 'null'), { id: 'cur', nodeId: 'n1' });
  // A hub restart: the laptop holding her has not reported, so the hub lists nothing of hers.
  const r = stub();
  r.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'away', nodeId: 'laptop' }));
  r.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date(Date.now() - 60 * 60_000).toISOString() } as NodeInfo);
  await r.keeper.startFresh();
  assert.ok(JSON.parse(r.settings.get(LYSICA_RETIRED) ?? '[]').includes('away'));
});

test('a new start supersedes her earlier sessions only once it succeeded: a failed start retires nothing', async () => {
  // Her session x was on a computer that has been away longer than the grace.
  const away = (t: ReturnType<typeof stub>) => {
    t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: '2026-12-14T00:00:00Z' } as NodeInfo);
    t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'idle' });
  };
  const failing = stub({ fail: 'node session cap reached (8)' });
  away(failing);
  await failing.keeper.wakeNow();
  assert.equal(failing.calls.at(-1)?.method, 'session.spawn');
  assert.deepEqual(JSON.parse(failing.settings.get(LYSICA_RETIRED) ?? '[]'), [], 'her conversation is not given up for a start that failed');
  assert.deepEqual(JSON.parse(failing.settings.get(LYSICA_SUPERSEDING) ?? '[]'), []);
  const ok = stub();
  away(ok);
  await ok.keeper.wakeNow();
  // x's computer is away: it waits for that computer's report (retired if it reports x exited), and the new session is
  // her current one, so x is never revived meanwhile.
  assert.deepEqual(JSON.parse(ok.settings.get(LYSICA_SUPERSEDING) ?? '[]'), [{ id: 'x', nodeId: 'laptop' }], 'the new conversation supersedes x');
  assert.notEqual(JSON.parse(ok.settings.get(LYSICA_CURRENT) ?? 'null')?.id, 'x');
  ok.hub.nodes.set('laptop', { ...ok.hub.nodes.get('laptop')!, online: true });
  ok.hub.reported.add('laptop');
  ok.hub.sessions.set('x', { ...ok.hub.sessions.get('x')!, state: 'exited' });
  await ok.keeper.settle();
  assert.deepEqual(JSON.parse(ok.settings.get(LYSICA_RETIRED) ?? '[]'), ['x'], 'reported exited: retired');
});

test('her remembered session is forgotten when it is removed from the list: the keeper does not wait for it', async () => {
  const t = stub();
  t.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'gone', nodeId: 'n1' }));
  t.keeper.start();
  try {
    t.hub.bus.emit('session.removed', 'other');
    assert.notEqual(t.settings.get(LYSICA_CURRENT), 'null');
    t.hub.bus.emit('session.removed', 'gone');
    assert.equal(t.settings.get(LYSICA_CURRENT), 'null');
  } finally { t.keeper.stop(); }
});

test('a superseded session that came back while she started is left to the duplicate rule, which then keeps one', async () => {
  for (const typing of [false, true]) {
    const t = stub();
    if (typing) t.hub.humanIsActive = (id: string) => id === 'x';
    t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date(Date.now() - 60 * 60_000).toISOString() } as NodeInfo);
    t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'idle', updatedAt: '2026-12-14T00:00:00Z' } as SessionInfo);
    // The laptop reconnects with x running while the spawn is under way (its inventory comes after).
    const rpc = t.hub.rpc;
    t.hub.rpc = async (n: string, m: string, p: Record<string, unknown>) => {
      if (m === 'session.spawn') t.hub.nodes.set('laptop', { ...t.hub.nodes.get('laptop')!, online: true });
      return rpc(n, m, p);
    };
    await t.keeper.wakeNow();
    assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), [], 'x is not retired at once');
    // Next step, once the laptop has reported and the new one runs: the duplicate rule leaves exactly one.
    t.hub.reported.add('laptop');
    for (const s of t.hub.sessions.values()) if (s.id !== 'x') t.hub.sessions.set(s.id, { ...s, state: 'idle', updatedAt: new Date().toISOString() });
    await t.keeper.settle();
    const kills = t.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId);
    assert.equal(kills.length, 1);
    assert.equal(kills[0] === 'x', !typing, typing ? 'the one the owner types into stays' : 'else the one used last stays');
    assert.equal([...t.hub.sessions.values()].filter((s) => s.state !== 'exited').length, 1);
  }
});

test('a superseded session listed as running on a computer that has not reported is decided on its report: exited, retired', async () => {
  const t = stub();
  t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date(Date.now() - 60 * 60_000).toISOString() } as NodeInfo);
  t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'idle' } as SessionInfo);
  const rpc = t.hub.rpc;
  t.hub.rpc = async (n: string, m: string, p: Record<string, unknown>) => {
    if (m === 'session.spawn') t.hub.nodes.set('laptop', { ...t.hub.nodes.get('laptop')!, online: true }); // reconnects, not reported
    return rpc(n, m, p);
  };
  await t.keeper.wakeNow();
  const fresh: string = [...t.hub.sessions.keys()].find((id) => id !== 'x')!;
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_SUPERSEDING) ?? '[]'), [{ id: 'x', nodeId: 'laptop' }], 'undecided while the laptop has not reported');
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_CURRENT) ?? 'null'), { id: fresh, nodeId: 'n1' }, 'the new session is her current one at once');
  // The laptop reports: x had exited (it rebooted). And the new one exits too.
  t.hub.reported.add('laptop');
  t.hub.sessions.set('x', { ...t.hub.sessions.get('x')!, state: 'exited' });
  t.hub.sessions.set(fresh, { ...t.hub.sessions.get(fresh)!, state: 'exited' });
  await t.keeper.settle();
  assert.ok(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]').includes('x'));
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_SUPERSEDING) ?? '[]'), []);
  assert.ok(!t.calls.some((c) => c.method === 'session.revive' && c.params.sessionId === 'x'), 'x is never revived');
  assert.equal(t.calls.at(-1)?.params.sessionId, fresh, 'the new conversation is the one revived');
});

test('after a hub restart a pending superseded session waits for its computer\'s report: reported running and typed into, it stays', async () => {
  const t = stub();
  t.settings.set(LYSICA_SUPERSEDING, JSON.stringify([{ id: 'x', nodeId: 'laptop' }]));
  t.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'n', nodeId: 'n1' }));
  t.hub.sessions.set('n', { ...exitedLysica(), id: 'n', state: 'idle', updatedAt: '2026-12-14T00:00:00Z' } as SessionInfo);
  // The restarted hub loads the laptop offline (still re-dialling) and lists nothing on it.
  t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date().toISOString() } as NodeInfo);
  await t.keeper.settle();
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), [], 'not retired while its computer is away');
  // It connects (not reported yet): still waiting.
  t.hub.nodes.set('laptop', { ...t.hub.nodes.get('laptop')!, online: true });
  await t.keeper.settle();
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]'), []);
  // The laptop reports x running, and the owner is typing into it.
  t.hub.reported.add('laptop');
  t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'idle', updatedAt: '2026-12-14T00:00:00Z' } as SessionInfo);
  t.hub.humanIsActive = (id: string) => id === 'x';
  await t.keeper.settle();
  assert.ok(!t.calls.some((c) => c.method === 'session.kill' && c.params.sessionId === 'x'), 'x, typed into, is not killed');
  assert.ok(t.calls.some((c) => c.method === 'session.kill' && c.params.sessionId === 'n'), 'the duplicate rule keeps x');
});

test('an old conversation that comes back running untouched never pushes out her current one', async () => {
  const t = stub();
  // x waited on a permission answer on the laptop, which then dropped off for hours; n started on n1 since.
  t.settings.set(LYSICA_SUPERSEDING, JSON.stringify([{ id: 'x', nodeId: 'laptop' }]));
  t.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'n', nodeId: 'n1' }));
  t.hub.sessions.set('n', { ...exitedLysica(), id: 'n', state: 'idle', updatedAt: '2026-12-14T00:00:00Z' } as SessionInfo);
  t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: true, roots: ['/l'], lastSeen: new Date().toISOString() } as NodeInfo);
  t.hub.reported.add('laptop');
  t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'awaiting-permission', updatedAt: new Date().toISOString() } as SessionInfo);
  await t.keeper.settle();
  const kills = t.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId);
  assert.deepEqual(kills, ['x'], 'the old one is stopped, her current one is untouched');
  assert.ok(!JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]').includes('n'));
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_SUPERSEDING) ?? '[]'), []);
});

test('"start her afresh" also retires the sessions still waiting for their computer\'s report', async () => {
  const t = stub();
  t.settings.set(LYSICA_SUPERSEDING, JSON.stringify([{ id: 'x', nodeId: 'laptop' }]));
  t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date().toISOString() } as NodeInfo);
  await t.keeper.startFresh();
  assert.ok(JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]').includes('x'));
  assert.deepEqual(JSON.parse(t.settings.get(LYSICA_SUPERSEDING) ?? '[]'), []);
});

test('someone who starts typing into a superseded session during the step\'s stops is not overruled', async () => {
  const t = stub();
  t.settings.set(LYSICA_SUPERSEDING, JSON.stringify([{ id: 'x', nodeId: 'laptop' }]));
  t.settings.set(LYSICA_RETIRED, JSON.stringify(['r']));
  t.settings.set(LYSICA_CURRENT, JSON.stringify({ id: 'n', nodeId: 'n1' }));
  t.hub.sessions.set('n', { ...exitedLysica(), id: 'n', state: 'idle' } as SessionInfo);
  t.hub.sessions.set('r', { ...exitedLysica(), id: 'r', state: 'idle' } as SessionInfo); // retired, still running: stopped first
  t.hub.nodes.set('laptop', { id: 'laptop', name: 'laptop', online: false, roots: ['/l'], lastSeen: new Date().toISOString() } as NodeInfo);
  let typing = false;
  t.hub.humanIsActive = (id: string) => typing && id === 'x';
  const rpc = t.hub.rpc;
  t.hub.rpc = async (n: string, m: string, p: Record<string, unknown>) => {
    if (m === 'session.kill' && p.sessionId === 'r') {
      // During the stop: the laptop comes back and reports x, and the owner starts typing into it.
      t.hub.nodes.set('laptop', { ...t.hub.nodes.get('laptop')!, online: true });
      t.hub.reported.add('laptop');
      t.hub.sessions.set('x', { ...exitedLysica(), id: 'x', nodeId: 'laptop', state: 'idle' } as SessionInfo);
      typing = true;
    }
    return rpc(n, m, p);
  };
  await t.keeper.settle();
  assert.ok(!JSON.parse(t.settings.get(LYSICA_RETIRED) ?? '[]').includes('x'), 'x, typed into, is not retired');
  assert.ok(!t.calls.some((c) => c.method === 'session.kill' && c.params.sessionId === 'x'));
});

test('a hub handing over to a newer release (ADR-006) leaves Lysica to the hub that has the port', async () => {
  const t = stub();
  (t.hub as unknown as { handingOver: boolean }).handingOver = true;
  await t.keeper.wakeNow();
  assert.equal(t.calls.length, 0, 'a hub on standby starts no Lysica: the active hub, on the same database, may be starting her');
  (t.hub as unknown as { handingOver: boolean }).handingOver = false;
  await t.keeper.wakeNow();
  assert.deepEqual(t.calls.map((c) => c.method), ['session.spawn']);
});
