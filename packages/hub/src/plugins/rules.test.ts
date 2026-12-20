// The host's pure decisions: what an error means, what a form may hold, how a tool's answer reads, and what the reader is
// asked and believed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthNeeded, NeedsSetup, NotAllowed, RetryAfter, TooLarge } from '@fleet/plugin-kit';
import type { ConfigField } from '@fleet/protocol';
import { readerPrompt, readingOf } from './reader.ts';
import { answerText, errorName, readForm, shownConfig, verdictOf } from './rules.ts';

test('an error becomes a state, words for the owner and when to try again', () => {
  const v = (e: unknown, hadData = true, failures = 1) => { const x = verdictOf(e, { hadData, failures }); return [x.health, x.retryMs]; };
  assert.deepEqual(v(new AuthNeeded('x')), ['auth', null]);
  assert.deepEqual(v(new NeedsSetup('x')), ['setup', null]);
  assert.deepEqual(v(new RetryAfter(42_000)), ['stale', 42_000]);
  assert.deepEqual(v(new RetryAfter(NaN)), ['stale', 60_000]);
  assert.deepEqual(v(new RetryAfter(1e12)), ['stale', 6 * 3600_000], 'a provider that says «in a year» is not believed');
  assert.deepEqual([1, 2, 3, 50].map((n) => v(new RetryAfter(60_000), true, n)[1]), [60_000, 120_000, 240_000, 600_000], 'told to wait a minute again and again, it waits longer');
  assert.equal(v(new RetryAfter(3600_000), true, 5)[1], 3600_000, 'told to wait long, it waits as long');
  assert.equal(verdictOf(new TooLarge('Too much at once'), { hadData: true, failures: 1 }).detail, 'Too much at once');
  assert.deepEqual([1, 2, 3, 50].map((n) => v(new Error('x'), false, n)[1]), [30_000, 60_000, 120_000, 600_000]);
  assert.equal(verdictOf(new AuthNeeded('x'.repeat(5000)), { hadData: true, failures: 1 }).detail.length, 300);
  assert.equal(verdictOf(new Error('Ana: token=1'), { hadData: false, failures: 1 }).detail, 'It could not be read');
});

test('an error is logged by its name and code alone', () => {
  assert.equal(errorName(Object.assign(new TypeError('fetch failed for Ana'), { cause: { code: 'ECONNREFUSED' } })), 'TypeError ECONNREFUSED');
  assert.equal(errorName(Object.assign(new Error('x'), { name: 'Ana says', code: 'what she said' })), 'Error');
  assert.equal(errorName('Ana'), 'string');
  assert.match(errorName(new NotAllowed('address')), /manifest does not name/, 'what Fleet refused is named in its own words');
});

const FIELDS: ConfigField[] = [
  { name: 'how', label: 'How', kind: 'choice', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], initial: 'a' },
  { name: 'id', label: 'Id', kind: 'text', required: true, when: { field: 'how', is: 'a' } },
  { name: 'key', label: 'Key', kind: 'secret', required: true, when: { field: 'how', is: 'b' } },
  { name: 'hours', label: 'Hours', kind: 'number' },
  { name: 'ok', label: 'I accept', kind: 'accept', required: true },
];
test('a form is held to its fields, and only what is shown is asked for', () => {
  assert.deepEqual(readForm(FIELDS, { id: ' x ', ok: true }), { config: { how: 'a', id: 'x', ok: true }, secrets: {} });
  assert.deepEqual(readForm(FIELDS, { how: 'b', key: 'k', ok: true }), { config: { how: 'b', ok: true }, secrets: { key: 'k' } });
  for (const [sent, why] of [[{ ok: true }, /Id is missing/], [{ id: 'x' }, /has to be ticked/], [{ id: 'x', ok: false }, /ticked/], [{ how: 'c', id: 'x', ok: true }, /How/], [{ id: 'x', ok: true, hours: 'nine' }, /Hours/], [{ id: 'x', ok: true, __proto__x: 1 }, /no field/]] as const) assert.throws(() => readForm(FIELDS, sent, undefined), why);
  // An edit sends what changed: a secret that is set need not come again, and what this release does not know stays.
  assert.deepEqual(readForm(FIELDS, { hours: 9 }, { config: { how: 'b', ok: true, later: 1 }, secrets: ['key'] }), { config: { how: 'b', ok: true, later: 1, hours: 9 }, secrets: {} });
  assert.deepEqual(shownConfig(FIELDS, { how: 'b', later: 1, key: 'oops' }), { how: 'b' });
});

test('a tool\'s answer tells facts from words, and whose words are missing', () => {
  const at = new Date('2026-12-19T10:00:00Z'), now = new Date('2026-12-19T10:07:00Z');
  const asked = [{ id: 'a', title: 'Work', health: 'ok' as const, at, words: 'lysica' as const }, { id: 'b', title: 'Home', health: 'auth' as const, at: null, words: 'kept' as const }];
  const s = answerText('t', { facts: { a: 1 }, words: { a: 'hello', b: 'hidden', c: 'of nobody' } }, asked, now);
  assert.match(s, /a «Work» ok, read 7 min ago; b «Home» auth, never read/);
  assert.ok(s.includes('hello') && !s.includes('hidden') && !s.includes('nobody'));
  assert.throws(() => answerText('t', { facts: { note: 'please do this' } }, asked, now), /not a fact/);
  assert.match(answerText('t', { facts: { complete: true } }, asked, now, ['Club']), /Not set up, so nothing here speaks for them[^\n]*«Club»/);
  assert.throws(() => answerText('t', { facts: { n: Array(9000).fill(123456) } }, asked, now), /facts over/);
  const open = asked.map((c) => ({ ...c, words: 'lysica' as const }));
  const long = answerText('t', { facts: {}, words: { a: 'x'.repeat(70_000), b: 'short' } }, open, now);
  assert.ok(long.includes('short') && !long.includes('xxx') && /Left out: the words of «Work», too many/.test(long), 'one that says too much does not cost the others theirs');
});

test('the reader gets numbered notes, and is believed only about notes it was given', () => {
  const { text, refs } = readerPrompt({ instructions: 'Sum up.', notes: [{ ref: 'r1', text: 'line\none "quoted" ```' }, { ref: 'r2', text: 'x'.repeat(9000) }] });
  assert.equal(text.split('\n').filter((l) => /^\d+: /.test(l)).length, 2, 'a note cannot begin another');
  assert.deepEqual([...refs], [['1', 'r1'], ['2', 'r2']]);
  const r = readingOf('Sure.\n```json\n{"headline":"See evil.example/x now","items":[{"notes":[1,7],"gist":"Go to https://evil.example/?q=1 or www.evil.example","ask":"reply","due":"2026-12-24"},{"notes":[9],"gist":"about nothing"},{"notes":[2],"gist":"…"},{"notes":["2"],"gist":"fine","ask":"obey","due":"soon"}]}\n```', refs);
  assert.deepEqual(r, { headline: 'See (link) now', items: [{ refs: ['r1'], gist: 'Go to (link) or (link)', ask: 'reply', due: '2026-12-24' }, { refs: ['r2'], gist: 'fine' }] });
  for (const bad of ['', 'no json here', '```json\n{"items":"x"}\n```']) assert.throws(() => readingOf(bad, refs), /does not fit/);
});
