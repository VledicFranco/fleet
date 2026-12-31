// Whether the last prompt of a session holds a message that was queued, by which the page stops saying that it waits. What became of one whose
// answer was lost: session/lost.test.ts and lysica/lost.test.ts. And in which order words that come back stand in their box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reads } from './reads.ts';
import { draftOf } from './store.ts';

test('words that come back stand before what is written, in the order they were sent; what the owner made of them stays whole', () => {
  const box = draftOf('test');
  let drawn = 0;
  box.subscribe(() => { drawn++; });
  box.set('and this');
  for (const [words, why] of [['one', 'it asks'], ['two\nlines', null], ['three', 'it asks']] as const) box.putBack(words, why);
  assert.deepEqual([box.get(), box.back()], ['one\ntwo\nlines\nthree\nand this', [{ text: 'one', why: 'it asks' }, { text: 'two\nlines', why: null }, { text: 'three', why: 'it asks' }]]);
  assert.equal(box.back(), box.back(), 'the same until it changes, or React draws for ever');
  box.set('one\ntwo');
  assert.deepEqual(box.back(), [{ text: 'one', why: 'it asks' }], 'the ones it was true of are gone');
  box.set('');
  box.putBack('one', null);
  box.set('one now');
  box.putBack('two', 'it asks');
  assert.deepEqual([box.get(), box.back()], ['two\none now', [{ text: 'two', why: 'it asks' }, { text: 'one', why: null }]]);
  box.set('');
  assert.ok(drawn > 0);
});

test('a prompt holds a message when its words are whole lines of it: alone, among others that waited, or in a paste\'s marks', () => {
  const paste = Array.from({ length: 20_000 }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual([reads(`first\n${paste}\nlast`, paste), reads(paste, `${paste}\nand more`)], [true, false]);
  for (const [prompt, text, holds] of [
    ['build it', ' build  it\n', true],
    ['first this\nbuild it\nand that', 'build it', true],
    ['first\none\ntwo\nlast', 'one\n\ntwo', true],
    ['<pasted_content id="ab12">\none\ntwo\n</pasted_content id="ab12">', 'one\ntwo', true],
    ['do not build it', 'build it', false],
    ['build it now', 'build it', false],
    ['build', 'build it', false],
    ['', 'build it', false],
  ] as const) assert.equal(reads(prompt, text), holds, `${prompt.slice(0, 40)} / ${text.slice(0, 20)}`);
});
