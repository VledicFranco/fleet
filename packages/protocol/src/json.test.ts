// The one reader of a JSON file the owner wrote: every mistake with its line, and words for others that quote nothing of the
// file. What each mistake in the grammar is called is tested where the owner meets it (hub/src/domains/file.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { readChecked } from './index.ts';

const Shelf = z.object({ books: z.array(z.string().max(12)).default(() => []), light: z.enum(['on', 'off']).optional() }).strict();
const read = (text: string) => readChecked(text, Shelf);

test('a file that is right is its value, also with the mark Windows editors put before it', () => {
  assert.deepEqual(read('{"books": ["Emma"]}'), { value: { books: ['Emma'] } });
  assert.deepEqual(read('\uFEFF{}'), { value: { books: [] } });
});

test('each mistake is told with its line, the first line first, and `plain` quotes nothing of the file', () => {
  const file = '{\n  "books": ["Emma",\n    "SECRET-A-LONG-TITLE"],\n  "light": "SECRET-DIM",\n  "SECRET-KEY": 1,\n  "books": []\n}';
  const got = read(file);
  assert.ok('problems' in got);
  assert.deepEqual(got.problems.map((p) => [p.line, p.plain]), [
    [4, 'light: it is one of on, off'], [5, 'there is a key here that Fleet does not know'], [6, 'a key is written twice'],
  ]);
  assert.match(got.problems.map((p) => p.what).join(), /SECRET-DIM.*SECRET-KEY.*books is written twice/, 'who wrote it is told which');
  const long = read('{"books": [\n"Emma",\n"SECRET-A-LONG-TITLE"]}');
  assert.ok('problems' in long);
  assert.deepEqual(long.problems.map((p) => p.line), [3]);
  assert.doesNotMatch([...got.problems, ...long.problems].map((p) => p.plain).join(), /SECRET/);
});

test('text that is no JSON, or no UTF-8, is told with the line it goes wrong on, and without a word of it', () => {
  const plain = (text: string) => { const got = read(text); assert.ok('problems' in got); return got.problems.map((p) => [p.line, p.plain]); };
  assert.deepEqual(plain('{\n  "SECRET" 1}'), [[2, 'the : after a key is missing']]);
  assert.deepEqual(plain(''), [[1, 'the file ends here, and a value is missing (a text goes in quotes; no comments, no , before a ] or })']]);
  // As Node reads the bytes of a UTF-16 file.
  assert.deepEqual(plain(Buffer.from('\uFEFF{"books": []}', 'utf16le').toString('utf8')), [[1, 'this is not UTF-8 text: save the file as UTF-8']]);
});
