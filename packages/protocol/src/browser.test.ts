import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import * as browser from './browser.ts';

/** Every module a file depends on, as TypeScript's own parser reads it (any quote style, dynamic imports too). */
const importsOf = (f: string) => ts.preProcessFile(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), true, true).importedFiles.map((i) => i.fileName);

test('the browser door offers the frame codec, the keys, the name rule, what a session waits for, how a prompt it took is read, what the hub logs of a card and of a rule, why a node has no room, which computers a release leaves alone, one word of a command to paste, which ended work the owner has yet to hear of, whether an account is refused for its plan and how Claude\'s words are joined, and pulls in no zod', () => {
  for (const name of ['encodeTermFrame', 'decodeTermFrame', 'KEYS', 'keysToData', 'chunkInput', 'bracketedPaste', 'VAULT_NAME', 'promptRefusal', 'sameQuestion', 'visible', 'promptWords', 'promptMadeOf', 'CARD_LOG', 'RULE_LOG', 'WORKER_STEPS', 'decodeViewFrame', 'siteOf', 'endUnseen', 'withMore', 'accountRefused']) assert.ok(name in browser, name);
  // frames.ts, keys.ts, media.ts, names.ts, pictures.ts and prompts.ts import nothing at all, and asks.ts, byhand.ts, plan.ts and told.ts only a type, which the bundler erases, so nothing can pull zod in
  // behind them; the door re-exports only them.
  assert.deepEqual(importsOf('frames.ts'), [], 'frames.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('keys.ts'), [], 'keys.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('names.ts'), [], 'names.ts must import nothing: the web bundle takes it');
  assert.deepEqual([importsOf('media.ts'), importsOf('pictures.ts')], [[], []], 'media.ts and pictures.ts must import nothing: the web bundle takes them');
  assert.deepEqual(importsOf('prompts.ts'), [], 'prompts.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('cardlog.ts'), [], 'cardlog.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('rulelog.ts'), [], 'rulelog.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('room.ts'), [], 'room.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('idle.ts'), [], 'idle.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('shell.ts'), [], 'shell.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('view.ts'), [], 'view.ts must import nothing: the web bundle takes it');
  assert.deepEqual(importsOf('words.ts'), [], 'words.ts must import nothing: the web bundle takes it');
  const asks = fs.readFileSync(new URL('asks.ts', import.meta.url), 'utf8');
  assert.deepEqual([importsOf('asks.ts'), asks.match(/^import (?!type )/gm)], [['./model.ts'], null], 'asks.ts may import types only: the web bundle takes it');
  const byhand = fs.readFileSync(new URL('byhand.ts', import.meta.url), 'utf8');
  assert.deepEqual([importsOf('byhand.ts'), byhand.match(/^import (?!type )/gm)], [['./model.ts'], null], 'byhand.ts may import types only: the web bundle takes it');
  const plan = fs.readFileSync(new URL('plan.ts', import.meta.url), 'utf8');
  assert.deepEqual([importsOf('plan.ts'), plan.match(/^import (?!type )/gm)], [['./model.ts'], null], 'plan.ts may import types only: the web bundle takes it');
  const told = fs.readFileSync(new URL('told.ts', import.meta.url), 'utf8');
  assert.deepEqual([importsOf('told.ts'), told.match(/^import (?!type )/gm)], [['./model.ts'], null], 'told.ts may import types only: the web bundle takes it');
  assert.deepEqual(importsOf('browser.ts').sort(), ['./asks.ts', './byhand.ts', './cardlog.ts', './frames.ts', './idle.ts', './keys.ts', './media.ts', './names.ts', './pictures.ts', './plan.ts', './prompts.ts', './room.ts', './rulelog.ts', './shell.ts', './told.ts', './usage.ts', './view.ts', './words.ts']);
});
