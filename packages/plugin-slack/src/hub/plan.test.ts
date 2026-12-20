// Which conversations and threads one round reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationsToRead, threadsToRead, type Candidate, type Place } from './plan.ts';

const NOW = new Date('2026-12-16T15:00:00Z');
const some = (kind: Candidate['kind'], n: number): Candidate[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${kind[0]}${String(i).padStart(3, '0')}`, kind }));
const of = (places: Map<string, Place> = new Map(), waiting: string[] = [], now = NOW) => ({ places, waiting: new Set(waiting), now });
const ids = (list: Candidate[]) => list.map((c) => c.id);
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const ts = (hoursAgo: number) => `${NOW.getTime() / 1000 - hoursAgo * 3600}.000100`;
const count = (list: Candidate[], kind: string) => list.filter((c) => c.kind === kind).length;

test('a small workspace is read whole, every time', () => {
  const all = [...some('direct', 10), ...some('group', 3), ...some('channel', 20)];
  assert.deepEqual(ids(conversationsToRead(all, 40, of())).sort(), ids(all).sort());
  const places = new Map(all.map((c) => [c.id, { read: minutesAgo(3) }]));
  assert.deepEqual(ids(conversationsToRead(all, 40, of(places))).sort(), ids(all).sort());
});

test('the never read come first, the direct ones before the channels, and leave some calls for the others', () => {
  const all = [...some('channel', 120), ...some('direct', 50)];
  assert.deepEqual([count(conversationsToRead(all, 40, of()), 'direct'), count(conversationsToRead(all, 40, of()), 'channel')], [40, 0]);
  const places = new Map(some('direct', 40).map((c) => [c.id, { read: minutesAgo(3) }]));
  const round = conversationsToRead(all, 40, of(places));
  assert.equal(round.length, 40);
  assert.equal(round.filter((c) => !places.has(c.id)).length, 30);
  assert.deepEqual(ids(round.slice(0, 10)), ids(some('direct', 50).slice(40)));
});

test('then every direct chat has its place each time before the channels, which keep a part even when there are too many', () => {
  const known = (all: Candidate[]) => of(new Map(all.map((c) => [c.id, { read: minutesAgo(3) }])));
  const usual = [...some('channel', 120), ...some('direct', 20)], crowded = [...some('channel', 120), ...some('direct', 90)];
  assert.equal(count(conversationsToRead(usual, 40, known(usual)), 'direct'), 20);
  const round = conversationsToRead(crowded, 40, known(crowded));
  assert.deepEqual([count(round, 'direct'), count(round, 'channel')], [28, 12]);
});

test('where somebody waits or something was said lately has its turn more often, and what was read last comes last', () => {
  const all = some('channel', 60);
  const places = new Map<string, Place>(all.map((c) => [c.id, { read: minutesAgo(9), last: ts(24 * 30) }]));
  places.set('c050', { read: minutesAgo(3), last: ts(1) });
  places.set('c051', { read: minutesAgo(4), last: ts(24 * 30) });
  places.set('c052', { read: minutesAgo(4), last: ts(24 * 30) });
  const round = ids(conversationsToRead(all, 12, of(places, ['c051'])));
  assert.ok(round.includes('c050') && round.includes('c051') && !round.includes('c052'));
  assert.equal(round.at(-1), 'c050', 'a round cut short goes on with the rest');
});

test('turn after turn every conversation is read, however lively some are', () => {
  const all = [...some('direct', 60), ...some('channel', 90)], lively = new Set([...ids(some('direct', 30)), ...ids(some('channel', 30))]);
  const places = new Map<string, Place>(), gaps = new Map<string, number>();
  for (let round = 0; round < 60; round++) {
    const now = new Date(NOW.getTime() + round * 180_000);
    for (const c of conversationsToRead(all, 40, of(places, [], now))) {
      const before = places.get(c.id);
      if (before) gaps.set(c.id, Math.max(gaps.get(c.id) ?? 0, (now.getTime() - Date.parse(before.read)) / 180_000));
      places.set(c.id, { read: now.toISOString(), ...(lively.has(c.id) ? { last: `${now.getTime() / 1000}.0` } : {}) });
    }
    if (round === 4) assert.equal(places.size, 150, 'each once within a quarter of an hour');
  }
  const longest = (kind: string, busy: boolean) => Math.max(...[...gaps].filter(([id]) => id.startsWith(kind) && lively.has(id) === busy).map(([, n]) => n));
  assert.ok(longest('d', true) <= 4 && longest('c', true) <= 8, `lively: ${longest('d', true)} and ${longest('c', true)} rounds`);
  assert.ok(longest('d', false) <= 8 && longest('c', false) <= 20, `silent: ${longest('d', false)} and ${longest('c', false)} rounds`);
});

test('threads: one of each kind in turn, the longest unread first and the owner\'s own sooner; a quiet one costs nothing', () => {
  const t = (key: string, o: object) => ({ key, read: minutesAgo(60), waits: false, mine: true, news: null, ...o });
  const keys = (all: ReturnType<typeof t>[], n: number) => threadsToRead(all, n, NOW).map((x) => x.key);
  const all = [
    t('old', { read: minutesAgo(90) }), t('quiet', { news: false }), t('waits', { waits: true, news: false }), t('never', { read: '' }), t('new', { news: true }),
  ];
  assert.deepEqual(keys(all, 10), ['new', 'waits', 'never', 'old']);
  assert.deepEqual(keys(all, 2), ['new', 'waits']);
  assert.deepEqual(keys([t('a', { mine: false }), t('b', {}), t('c', { mine: false, read: minutesAgo(150) })], 10), ['c', 'b', 'a'], 'others\' have their turn too');
  const full = [...Array.from({ length: 30 }, (_, i) => t(`w${i}`, { waits: true })), ...Array.from({ length: 30 }, (_, i) => t(`n${i}`, { news: true })), t('turn', {})];
  assert.deepEqual(['w', 'n', 't'].map((k) => keys(full, 20).filter((x) => x.startsWith(k)).length), [9, 10, 1], 'none keeps the others out');
});
