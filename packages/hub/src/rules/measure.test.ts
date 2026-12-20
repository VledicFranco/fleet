// What the measure counts: weeks and days, time counted once, and which recorded events are acts done without asking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { dayOf, MAX_REPORT_MS, newTime, sessionAsk, unaskedAct, weekOf } from './index.ts';

test('a week runs from Monday to Sunday in the local time of the hub, across months and clock changes', () => {
  const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(weekOf(at(2026, 3, 2)), '2026-03-02'); // a Monday, at its first minute
  assert.equal(weekOf(at(2026, 3, 8, 23, 59)), '2026-03-02'); // its Sunday, at the last
  assert.equal(weekOf(at(2026, 3, 9)), '2026-03-09');
  assert.equal(weekOf(at(2026, 4, 1, 12)), '2026-03-30');
  assert.equal(weekOf(at(2027, 1, 1, 12)), '2026-12-28');
  assert.equal(dayOf(at(2026, 3, 8, 23, 59)), '2026-03-08');
});

test('looking counts once: two screens together, a report sent twice, a late one', () => {
  const s = 1000;
  assert.equal(newTime(30 * s, 1000 * s, null), 30 * s);
  assert.equal(newTime(30 * s, 1000 * s, 990 * s), 10 * s, 'another page had counted up to 10 s ago');
  assert.equal(newTime(30 * s, 1000 * s, 1000 * s), 0, 'the same report again');
  assert.equal(newTime(30 * s, 1000 * s, 900 * s), 30 * s, 'a gap nobody looked in stays out');
  assert.equal(newTime(8 * 3600 * s, 100_000 * s, null), MAX_REPORT_MS, 'one report adds two minutes at most');
  assert.equal(newTime(30 * s, 1000 * s, 5000 * s), 30 * s, 'the clock was set back: counting goes on');
});

test('acts done without asking: what Lysica or Fleet did in the owner\'s place, not what only reads or did not happen', () => {
  const act = (actor: FleetEvent['actor'], kind: string, data: Record<string, unknown> = {}) => unaskedAct({ actor, kind, data });
  for (const k of ['spawn', 'kill', 'prompt', 'answer', 'interrupt', 'handoff', 'task', 'task.cancel', 'release']) assert.equal(act('supervisor', `audit.${k}`), true, k);
  assert.equal(act('human', 'audit.spawn'), false, 'the owner did it');
  assert.equal(act('supervisor', 'audit.prompt', { accepted: false }), false);
  assert.equal(act('supervisor', 'audit.release', { refused: 'no', status: 409 }), false);
  for (const k of ['suggest', 'keys', 'forget', 'vault.read', 'lysica.ask', 'lysica.image', 'memory.remember', 'account.probe', 'gate.shadow']) assert.equal(act('supervisor', `audit.${k}`), false, k);
  assert.equal(act('system', 'rotation.complete'), true);
  assert.equal(act('system', 'audit.lysica.trust'), true);
  // The hub's handoff is the rotation counted above, or Lysica's own upkeep; the resume prompt belongs to the rotation.
  for (const k of ['audit.handoff', 'audit.prompt', 'audit.lysica.refresh', 'audit.lysica.start', 'audit.vault.use', 'task.started']) assert.equal(act('system', k), false, k);
});

test('what a session asks: permissions, an account out of usage, a folder, a setup screen; never a login or a probe', () => {
  const ask = (s: Partial<SessionInfo>) => sessionAsk({ role: 'worker', state: 'idle', ...s } as SessionInfo)?.kind ?? null;
  assert.equal(ask({ state: 'awaiting-permission' }), 'permission');
  assert.equal(ask({ state: 'limited' }), 'limited');
  assert.equal(ask({ state: 'gate', gate: 'trust' }), 'trust');
  assert.equal(ask({ state: 'gate', gate: 'onboarding' }), 'gate');
  assert.equal(ask({ state: 'gate', gate: 'login', role: 'login' }), null);
  assert.equal(ask({ state: 'busy' }), null);
});
