// What the measure counts: weeks and days, time counted once, and which recorded events are acts done without asking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { addLooked, answersByKey, dayOf, HER_REQUESTS, mayEndQueue, MAX_REPORT_MS, sessionAsk, unaskedAct, weekOf, type Span } from './index.ts';

test('a week runs from Monday to Sunday in the local time of the hub, across months and clock changes', () => {
  const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(weekOf(at(2026, 3, 2)), '2026-03-02'); // a Monday, at its first minute
  assert.equal(weekOf(at(2026, 3, 8, 23, 59)), '2026-03-02'); // its Sunday, at the last
  assert.equal(weekOf(at(2026, 3, 9)), '2026-03-09');
  assert.equal(weekOf(at(2026, 4, 1, 12)), '2026-03-30');
  assert.equal(weekOf(at(2027, 1, 1, 12)), '2026-12-28');
  assert.equal(dayOf(at(2026, 3, 8, 23, 59)), '2026-03-08');
});

test('looking counts once: two screens together, a report sent twice, a short glance between long ones', () => {
  const s = 1000;
  /** The total after these reports: [seconds, when it arrived]. */
  const total = (...reports: Array<[number, number]>) => {
    let sum = 0; let counted: Span[] = [];
    for (const [ms, at] of reports) { const r = addLooked(ms * s, at * s, counted); sum += r.fresh; counted = r.counted; }
    return sum / s;
  };
  assert.equal(total([30, 1000]), 30);
  assert.equal(total([30, 1000], [30, 1000]), 30, 'the same report again');
  assert.equal(total([30, 1000], [30, 1010]), 40, 'two screens, ten seconds apart');
  assert.equal(total([30, 1000], [30, 1100]), 60, 'a gap nobody looked in stays out');
  assert.equal(total([1, 1020], [30, 1030]), 30, 'a glance at the phone hides nothing of the computer\'s report');
  assert.equal(total([0.001, 1010], [0.001, 1020], [30, 1030]), 30, 'nor do reports made up to hide time');
  assert.equal(total([30, 1000], [30, 1030.4], [30, 1060.1]), 90.1, 'late by a moment: one stretch');
  assert.equal(total([8 * 3600, 100_000]), MAX_REPORT_MS / s, 'one report adds two minutes at most');
  assert.equal(total([30, 5000], [30, 1000]), 60, 'the clock was set back: counting goes on');
  assert.equal(addLooked(30 * s, 5000 * s, [[0, 900 * s], [4900 * s, 4910 * s]]).counted.length, 2, 'what no report can reach any more is dropped');
});

test('acts done without asking: what Lysica or Fleet did in the owner\'s place, not what only reads or did not happen', () => {
  const act = (actor: FleetEvent['actor'], kind: string, data: Record<string, unknown> = {}) => unaskedAct({ actor, kind, data });
  for (const k of ['spawn', 'prompt', 'task', 'task.cancel', 'release']) assert.equal(act('supervisor', `audit.${k}`), true, k);
  for (const k of HER_REQUESTS) assert.equal(act('supervisor', `audit.${k}`), false, `${k}: recorded before its computer is asked`);
  assert.equal(act('human', 'audit.spawn'), false, 'the owner did it');
  assert.equal(act('supervisor', 'audit.prompt', { accepted: false }), false);
  assert.equal(act('supervisor', 'audit.release', { refused: 'no', status: 409 }), false);
  for (const k of ['suggest', 'keys', 'forget', 'vault.read', 'lysica.ask', 'lysica.image', 'memory.remember', 'account.probe', 'gate.shadow']) assert.equal(act('supervisor', `audit.${k}`), false, k);
  assert.equal(act('system', 'rotation.complete'), true);
  assert.equal(act('system', 'audit.lysica.trust'), true);
  // The hub's handoff is the rotation counted above, or Lysica's own upkeep; the resume prompt belongs to the rotation.
  for (const k of ['audit.handoff', 'audit.prompt', 'audit.lysica.refresh', 'audit.lysica.start', 'audit.vault.use', 'task.started']) assert.equal(act('system', k), false, k);
});

test('keys that answer a question, and those that do not', () => {
  for (const k of ['1', '3', '\r', '\x1b', '\x1b[Z', '\x03', '2\r', '\x1b[B\r']) assert.equal(answersByKey(k), true, JSON.stringify(k));
  for (const k of ['', 'a', 'go on', '\x1b[A', '\x1b[I', '\x1b[O', '\x1b[?1;2c', '\x1b[24;80R', '\x1b[200~1\x1b[201~']) assert.equal(answersByKey(k), false, JSON.stringify(k));
  for (const k of ['2', '\x1b', '\x03']) assert.equal(mayEndQueue(k), true, JSON.stringify(k));
  for (const k of ['1', '3', '\r', 'use 2 files']) assert.equal(mayEndQueue(k), false, JSON.stringify(k));
});

test('what a session asks: permissions, an account out of usage, a folder, a setup screen; never a login or a probe', () => {
  const ask = (s: Partial<SessionInfo>) => sessionAsk({ role: 'worker', state: 'idle', ...s } as SessionInfo);
  assert.equal(ask({ state: 'awaiting-permission' }), 'permission');
  assert.equal(ask({ state: 'limited' }), 'limited');
  assert.equal(ask({ state: 'gate', gate: 'trust' }), 'trust');
  assert.equal(ask({ state: 'gate', gate: 'onboarding' }), 'gate');
  assert.equal(ask({ state: 'gate', gate: 'login', role: 'login' }), null);
  assert.equal(ask({ state: 'busy' }), null);
});
