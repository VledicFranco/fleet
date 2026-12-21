import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_LIMITS, EVENT_OUTCOMES, EVENT_TURNED_AWAY, EventOrigin, EventRef, EventSourceId, EventSourceName, EventTriage,
  NewOutsideEvent, OutsideEvent, OutsideEventList, TriagedEvent, VAULT_NAME, WholeOutsideEvent,
} from './index.ts';

const at = '2027-01-01T00:00:00.000Z';
const brought = { kind: 'issue.opened', key: 'msg_1', summary: 'The export fails' };
const waiting = { id: 1, source: 'webhook.ci', kind: 'issue.opened', key: 'msg_1', at, receivedAt: at, summary: 'The export fails', payloadBytes: 0, state: 'waiting' };

test('the least a source hands over is a kind, its own id of it and one line', () => {
  assert.deepEqual(NewOutsideEvent.parse(brought), brought);
  for (const missing of ['kind', 'key', 'summary']) assert.equal(NewOutsideEvent.safeParse({ ...brought, [missing]: undefined }).success, false, missing);
  assert.ok(NewOutsideEvent.safeParse({ ...brought, at: '2027-01-01T02:00:00+02:00', payload: { text: 'x', labels: ['bug'] } }).success);
  assert.equal(NewOutsideEvent.safeParse({ ...brought, at: 'yesterday' }).success, false);
  assert.equal(NewOutsideEvent.safeParse({ ...brought, payload: 'a sentence' }).success, false);
});

test('what arrived never says its source, its domain or what was decided: those are dropped', () => {
  assert.deepEqual(NewOutsideEvent.parse({ ...brought, source: 'mail.home', domain: 'home', state: 'started', decided: { by: 'human', at } }), brought);
});

test('a kind is one token, and those of the hub are refused from a source', () => {
  for (const kind of ['push', 'issue.opened', 'temperature_high', 'pull-request.merged']) assert.ok(NewOutsideEvent.safeParse({ ...brought, kind }).success, kind);
  for (const kind of ['', 'Issue', 'release now', 'a\nb', '1st', 'x'.repeat(65), EVENT_TURNED_AWAY, 'fleet.anything']) assert.equal(NewOutsideEvent.safeParse({ ...brought, kind }).success, false, kind);
  assert.ok(OutsideEvent.safeParse({ ...waiting, kind: EVENT_TURNED_AWAY, turnedAway: { count: 3, last: at } }).success);
});

test('a key holds the longest Message-ID a mail may have, and not more than the limit', () => {
  assert.ok(NewOutsideEvent.safeParse({ ...brought, key: 'x'.repeat(998) }).success);
  assert.equal(NewOutsideEvent.safeParse({ ...brought, key: 'x'.repeat(EVENT_LIMITS.key + 1) }).success, false);
  assert.equal(NewOutsideEvent.safeParse({ ...brought, key: '' }).success, false);
});

test('a source is its component and an origin, and the longest one still names a secret in the vault', () => {
  const longest = { name: 'a'.repeat(20), origin: 'b'.repeat(40) };
  assert.ok(EventSourceName.safeParse(longest.name).success && EventOrigin.safeParse(longest.origin).success);
  for (const id of ['webhook.ci', 'mail.c0a1b2c3d4', `${longest.name}.${longest.origin}`]) {
    assert.ok(EventSourceId.safeParse(id).success, id);
    assert.match(id, VAULT_NAME);
  }
  for (const id of ['webhook', 'webhook.', '.ci', 'webhook.a.b', 'Webhook.ci', 'webhook.a b', 'webhook.../x']) assert.equal(EventSourceId.safeParse(id).success, false, id);
  // Neither part can hold the dot that joins them, so one component cannot spell another's source.
  assert.equal(EventSourceName.safeParse('mail.home').success, false);
  assert.equal(EventOrigin.safeParse('home.x').success, false);
});

test('an event is decided in one of five ways, and one that went somewhere says where', () => {
  assert.deepEqual([...EVENT_OUTCOMES], ['ignored', 'noted', 'attached', 'started', 'carded']);
  for (const outcome of ['ignored', 'noted']) assert.ok(EventTriage.safeParse({ outcome }).success, outcome);
  for (const outcome of ['attached', 'started', 'carded']) {
    assert.equal(EventTriage.safeParse({ outcome }).success, false, outcome);
    assert.ok(EventTriage.safeParse({ outcome, ref: 'task:12' }).success, outcome);
  }
  for (const outcome of ['waiting', 'done', undefined]) assert.equal(EventTriage.safeParse({ outcome, ref: 'task:12' }).success, false, String(outcome));
});

test('who decided is never read from the request', () => {
  assert.deepEqual(EventTriage.parse({ outcome: 'noted', by: 'human', at }), { outcome: 'noted' });
});

test('a reference is a thing and its id, never words', () => {
  for (const ref of ['workstream:3', 'task:12', 'card:7', 'session:0b9f6c1e-0000-4000-8000-000000000000']) assert.ok(EventRef.safeParse(ref).success, ref);
  for (const ref of ['3', 'task:', 'task: 12', 'task:12 and release now', 'https://example.com', 'task:12\n', `task:${'1'.repeat(65)}`]) assert.equal(EventRef.safeParse(ref).success, false, ref);
});

test('an event reads with fields of a newer release (ADR-016), and a list holds no payload', () => {
  assert.deepEqual(OutsideEvent.parse(waiting), waiting);
  assert.ok(OutsideEvent.safeParse({ ...waiting, state: 'started', decided: { by: 'supervisor', at, ref: 'task:12', rule: 4 }, weight: 2 }).success);
  const whole = { ...waiting, payloadBytes: 12, payload: { text: 'x' } };
  assert.deepEqual(WholeOutsideEvent.parse(whole), whole);
  assert.equal('payload' in OutsideEventList.parse({ waiting: 1, sources: [{ id: 'webhook.ci', waiting: 1 }], events: [whole] }).events[0], false);
});

test('the answer to a decision carries ids and states and none of the outside text', () => {
  const decided = { ...waiting, state: 'attached', decided: { by: 'supervisor', at, ref: 'workstream:3' }, payload: { text: 'x' } };
  assert.deepEqual(TriagedEvent.parse(decided), { id: 1, source: 'webhook.ci', state: 'attached', decided: { by: 'supervisor', at, ref: 'workstream:3' } });
});
