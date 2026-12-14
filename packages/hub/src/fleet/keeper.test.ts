// The keeper with a stub hub (ADR-006): it starts her when none runs, revives her own session rather than starting a
// second, answers the folder question only for a session it started after the owner let her into that camp (never for
// one the owner is answering), backs off after a failure and says why, and waits while computers report in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { campKey } from '../lysica/index.ts';
import type { Hub } from './hub.ts';
import { LysicaKeeper, LYSICA_TRUSTED } from './keeper.ts';

function stub(opts: { fail?: string } = {}) {
  const settings = new Map<string, string>();
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const audits: string[] = [];
  const events: string[] = [];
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
    handoff: async () => { throw new Error('not expected'); },
    rpc: async (_n: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (opts.fail) throw new Error(opts.fail);
      if (method === 'session.spawn') {
        const s = { id: `s${calls.length}`, nodeId: 'n1', accountId: String(params.accountId), role: 'supervisor', name: String(params.name), state: 'gate', gate: 'trust', cwd: String(params.cwd), createdAt: new Date().toISOString() } as SessionInfo;
        hub.sessions.set(s.id, s);
        return s;
      }
      if (method === 'session.revive') { const s = { ...hub.sessions.get(String(params.sessionId))!, state: 'idle' as const }; hub.sessions.set(s.id, s); return s; }
      return { ok: true };
    },
  };
  const keeper = new LysicaKeeper(hub as unknown as Hub, { apiToken: 'tok', enabled: true, bootGraceMs: 0 });
  return { hub, keeper, calls, audits, events, settings };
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
