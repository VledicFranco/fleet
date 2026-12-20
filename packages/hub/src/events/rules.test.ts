import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_LIMITS, type NewOutsideEvent } from '@fleet/protocol';
import { cleanJson, isFull, keptOf, keyKept, MAX_DEPTH, mayDecide } from './rules.ts';

const now = '2027-01-01T00:00:00.000Z';
const kept = (e: Partial<NewOutsideEvent>, domain?: string) => keptOf('mail.home', domain, { kind: 'mail.received', key: 'k1', summary: 'Hello', ...e }, now);
const token = `gh${'p'}_abcdefghijklmnopqrstuvwxyz`;

test('a summary is one line, with nothing invisible and no secret, cut to size without half a character', () => {
  assert.equal(kept({ summary: ' The\u200b build\r\n\u001b[31m failed\u202e\u{e0041}\u2028again ' }).summary, 'The build [31m failed again');
  assert.equal(kept({ summary: `use ${token} now` }).summary, 'use [redacted] now');
  const long = kept({ summary: `${'a'.repeat(EVENT_LIMITS.summary - 2)}😀😀` }).summary;
  assert.deepEqual([long.length <= EVENT_LIMITS.summary, long.endsWith('a…'), /\p{Surrogate}/u.test(long)], [true, true, false]);
  assert.equal(kept({ summary: '\u200b' }).summary, 'mail.received', 'one with nothing to read is its kind');
});

test('a control character that becomes a space does not put a secret together again', () => {
  const split = 'the password\u0007is\u0007\u200b\u001bhunter22x';
  assert.deepEqual([kept({ summary: split }).summary, kept({}, split).domain], ['the [redacted]', 'the [redacted]']);
});

test('every text of a payload is cleaned, at any depth, its field names included; the rest is as it came', () => {
  const p = JSON.parse(`{"a":["x\u200by",{"note":"token ${token}"}],"n":1,"b":true,"z":null,"__proto__":{"c":"d"}}`) as Record<string, unknown>;
  assert.equal(JSON.stringify(cleanJson(p)), '{"a":["xy",{"note":"token [redacted]"}],"n":1,"b":true,"z":null,"__proto__":{"c":"d"}}');
  for (const k of ['password', 'access_token', 'apiKey', 'api-key', 'clientSecret']) assert.deepEqual(cleanJson({ [k]: 'abc', [`${k}s of ours`]: 'abc' }), { [k]: '[redacted]', [`${k}s of ours`]: 'abc' }, k);
  assert.deepEqual(cleanJson({ password: 123456, secret: { hint: 'blue' } }), { password: '[redacted]', secret: { hint: 'blue' } });
});

test('a payload nested without end is cut, not a crash', () => {
  const deep = JSON.parse(`${'{"a":'.repeat(20_000)}1${'}'.repeat(20_000)}`) as Record<string, unknown>;
  const out = JSON.stringify(cleanJson(deep));
  assert.equal(out, `${'{"a":'.repeat(MAX_DEPTH)}"[too deep]"${'}'.repeat(MAX_DEPTH)}`);
});

test('a payload past the limit is not kept, and its size still shows', () => {
  const at = kept({ payload: { text: 'x'.repeat(EVENT_LIMITS.payload - '{"text":""}'.length) } });
  assert.deepEqual([at.payloadBytes, at.payload?.length], [EVENT_LIMITS.payload, EVENT_LIMITS.payload]);
  const past = kept({ payload: { text: 'x'.repeat(EVENT_LIMITS.payload) } });
  assert.deepEqual([past.payloadBytes, past.payload], [EVENT_LIMITS.payload + '{"text":""}'.length, null]);
  assert.deepEqual([kept({}).payloadBytes, kept({}).payload], [0, null]);
});

test('a kind shaped like a secret is not kept, also once a source has put it in small letters', () => {
  const aws = `ak${'ia'}abcdefghijklmnop`;
  for (const kind of [token, aws, `build.${token}`, `wh${'sec'}_${'a1'.repeat(16)}`]) assert.deepEqual([kept({ kind }).kind, kept({ kind, summary: '\u200b' }).summary], ['event', 'event'], kind);
  for (const kind of ['issue.opened', 'password.changed', 'token-expired', 'a'.repeat(64)]) assert.equal(kept({ kind }).kind, kind);
});

test('two keys never become one by being cleaned', () => {
  assert.equal(keyKept('<a.b@example.com>'), '<a.b@example.com>');
  const hidden = [`${token}1`, `${token}2`, 'a\u200bb', 'ab ', 'a\nb'].map(keyKept);
  assert.equal(new Set([...hidden, keyKept('ab')]).size, 6);
  for (const k of hidden) assert.match(k, /^sha256:[0-9a-f]{64}$/);
});

test('when it happened is the source\'s word, in one form; without it, or for a day that does not exist, when it arrived', () => {
  assert.equal(kept({ at: '2026-12-31T23:30:00+02:00' }).at, '2026-12-31T21:30:00.000Z');
  assert.deepEqual([kept({}).at, kept({ at: '2026-13-45T00:00:00Z' }).at, kept({}).receivedAt], [now, now, now]);
});

test('the domain is the source\'s own, one line of at most 40 characters', () => {
  assert.equal(kept({}, 'household').domain, 'household');
  assert.equal(kept({}, 'x'.repeat(60)).domain?.length, EVENT_LIMITS.domain);
  assert.equal('domain' in kept({}), false);
});

test('a source is full at its own limit, and every source at the common one', () => {
  const counts = (...n: number[]) => new Map(n.map((brought, i) => [`s.${i}`, { brought }]));
  assert.equal(isFull(counts(EVENT_LIMITS.waitingPerSource - 1), 's.0'), false);
  assert.equal(isFull(counts(EVENT_LIMITS.waitingPerSource), 's.0'), true);
  assert.equal(isFull(counts(EVENT_LIMITS.waitingPerSource), 's.new'), false);
  assert.equal(isFull(counts(100, 100, 100, 100, 100), 's.new'), true);
});

test('what the owner decided only the owner changes', () => {
  const by = (who: 'human' | 'supervisor') => ({ decided: { by: who, at: now } });
  assert.deepEqual([mayDecide('supervisor', {}), mayDecide('supervisor', by('supervisor')), mayDecide('supervisor', by('human')), mayDecide('human', by('human')), mayDecide('human', by('supervisor'))], [true, true, false, true, true]);
});
