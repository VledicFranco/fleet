// What the node says when it refuses to type (its session/note.ts, session/questions.ts and session/hers.ts), run through the hub's mapping. The hub never
// imports the node, so the sentences are read from its source: one that is added or reworded there is held to the same answer here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nodeError } from './errors.ts';

/** The sentences among the constants at the top level of a file of the node's: `const NAME = '…';`, or in a table `const NAME = {` … `};`. */
function refusals(file: string): Record<string, string> {
  const text = fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/session', file), 'utf8').replaceAll('\r\n', '\n');
  const found: Record<string, string> = {};
  for (const [, name, value] of text.matchAll(/^(?:export )?const ([A-Z_]+) = ('.*'|\{\n(?: .*\n)+\});$/gm))
    for (const [k, [, words]] of [...value.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].entries()) found[value.startsWith('{') ? `${name}.${k + 1}` : name] = words.replace(/\\(.)/g, '$1');
  return found;
}

test('each reason a node gives not to type an answer, a prompt or keys is a 409, a conflict with what the session shows now, never a 400', () => {
  const all = { ...refusals('note.ts'), ...refusals('questions.ts'), ...refusals('hers.ts') };
  for (const name of ['ON_ITS_WAY', 'IN_ITS_BOX', 'KEYS_MEANWHILE', 'NOTHING', 'WHICH', 'LOST', 'KEPT', 'MENU_OPEN', 'NO_SUCH_YES.1', 'NO_SUCH_YES.2', 'UNTOLD', 'BESIDE']) assert.ok(all[name]?.includes(' '), `${name} is read from the node's source`);
  assert.deepEqual(Object.entries(all).filter(([, words]) => nodeError(words).status !== 409), []);
});
