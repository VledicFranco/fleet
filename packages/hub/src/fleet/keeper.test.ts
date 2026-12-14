// The keeper with a stub hub (ADR-006): it starts her when none runs, revives her own session rather than starting a
// second, answers the folder question only for a session it started after the owner let her into that camp (never for
// one the owner is answering), backs off after a failure and says why, and waits while computers report in. The stub
// hub holds Maps like the real one: the review found the plan read Map.values() iterators twice and saw no accounts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { campKey } from '../lysica/index.ts';
import type { Hub } from './hub.ts';
import { LysicaKeeper, LYSICA_ASLEEP, LYSICA_TRUSTED } from './keeper.ts';

function stub(opts: { fail?: string; exitAtOnce?: boolean } = {}) {
  const settings = new Map<string, string>();
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const audits: string[] = [];
  const events: string[] = [];
  const handoffs: Array<[string, string]> = [];
  const node = { id: 'n1', name: 'desk', online: true, roots: ['/camp'], lastSeen: new Date().toISOString() } as NodeInfo;
  const hub = {
    bus: new EventEmitter(),
    nodes: new Map([[node.id, node]]),
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'ready' } as AccountInfo]]),
    sessions: new Map<string, SessionInfo>(),
    reported: new Set(['n1']),
    startedAt: 0,
    cfg: { publicUrl: 'http://hub' },
    db: { setting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string) => { settings.set(k, v); } },
    audit: (_a: string, action: string) => { audits.push(action); },
    event: (e: { kind: string }) => { events.push(e.kind); },
    handoff: async (id: string, to: string) => { handoffs.push([id, to]); return hub.sessions.get(id)!; },
    rpc: async (_n: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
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
  assert.deepEqual(t.handoffs, [['old', 'a2']]);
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

test('she exits right after every start: the back-off is not reset by her brief comebacks, and her session is given up', async () => {
  const t = stub({ exitAtOnce: true });
  t.hub.sessions.set('old', exitedLysica());
  const die = () => { for (const s of t.hub.sessions.values()) t.hub.sessions.set(s.id, { ...s, state: 'exited' }); };
  // Each round: the keeper acts, sees her "spawning" (ok must not reset anything), then her process exits.
  for (let i = 0; i < 4; i++) { await t.keeper.settle(); await t.keeper.settle(); die(); }
  assert.equal(t.calls.filter((c) => c.method === 'session.revive').length, 3);
  const st = t.keeper.status();
  assert.equal(st.state, 'waiting');
  assert.match(st.lastError ?? '', /right after every start/);
  assert.ok(st.nextTryAt);
  // The owner's "Try now" starts her afresh instead of reviving the session that keeps dying.
  await t.keeper.wakeNow();
  assert.equal(t.calls.at(-1)?.method, 'session.spawn');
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
  assert.deepEqual(t.audits, ['lysica.retire']);
  await t.keeper.settle();
  assert.equal(t.calls.length, 1);
  assert.equal(t.keeper.status().state, 'asleep');
});
