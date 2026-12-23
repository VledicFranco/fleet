// Whether the last prompt of a session holds a message that was queued, by which the page stops saying that it waits. What became of one whose
// answer was lost: session/lost.test.ts and lysica/lost.test.ts. And in which order words that come back stand in their box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reads } from './sent.ts';
import { draftOf } from './store.ts';

test('words that come back stand before what is written, in the order they were sent; what the owner made of them stays whole', () => {
  const box = draftOf('test');
  let drawn = 0;
  box.subscribe(() => { drawn++; });
  box.set('and this');
  for (const [words, unsure] of [['one', false], ['two\nlines', true], ['three', false]] as const) box.putBack(words, unsure);
  assert.deepEqual([box.get(), box.unsure()], ['one\ntwo\nlines\nthree\nand this', true]);
  box.set('one\ntwo');
  assert.equal(box.unsure(), false, 'the ones it was true of are gone');
  box.set('');
  box.putBack('one', true);
  box.set('one now');
  box.putBack('two');
  assert.deepEqual([box.get(), box.unsure()], ['two\none now', true]);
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
