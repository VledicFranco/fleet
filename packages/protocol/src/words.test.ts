// Claude's words as they come: what joins on to what is there does, what comes twice stands once, and what has a hole before it waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NodeToHub } from './messages.ts';
import { WORDS_AT_ONCE, WORDS_LIVE, withMore, type MoreWords } from './words.ts';

const at = '2026-01-01T00:00:00.000Z', more = (id: string, from: number, text: string, marks: object = {}): MoreWords => ({ id, at, from, text, ...marks });
const texts = (all: readonly { id: string; text: string }[]) => all.map((w) => `${w.id}: ${w.text}`);

test('what goes on from where a message stood is put behind it; said whole again it takes its place; a hole, and a part that comes twice, change nothing', () => {
  let had = withMore([], [more('a', 0, 'One.')]);
  had = withMore(had, [more('a', 4, ' Two.'), more('b', 0, 'Else.')]);
  assert.deepEqual(texts(had), ['a: One. Two.', 'b: Else.']);
  for (const came of [more('a', 4, ' Two.'), more('a', 40, 'far'), more('c', 7, 'no beginning')]) assert.equal(withMore(had, [came]), had, JSON.stringify(came));
  assert.deepEqual(texts(withMore(had, [more('a', 0, 'One. Two. Three.', { lost: true })])), ['a: One. Two. Three.', 'b: Else.']);
  assert.deepEqual([texts(withMore(had, [more('a', 0, '')])), withMore(had, [more('gone', 0, '')]) === had], [['b: Else.'], true], 'one that nobody keeps goes');
});

test('no more than so many messages of a session stand here, and no more than so much of each', () => {
  const had = Array.from({ length: WORDS_AT_ONCE + 3 }, (_, i) => more(`m${i}`, 0, 'x')).reduce<ReturnType<typeof withMore>>((h, m) => withMore(h, [m]), []);
  assert.deepEqual([had.length, had[0].id], [WORDS_AT_ONCE, 'm3']);
  assert.equal(withMore(withMore([], [more('a', 0, 'x'.repeat(WORDS_LIVE - 1))]), [more('a', WORDS_LIVE - 1, 'yyy')])[0].text.length, WORDS_LIVE);
  const says = (text: string) => NodeToHub.safeParse({ t: 'words', sessionId: 's', said: [more('a', 0, text)] }).success;
  assert.deepEqual([says('x'.repeat(WORDS_LIVE)), says('x'.repeat(WORDS_LIVE + 1))], [true, false], 'a computer cannot send more at once either');
});
