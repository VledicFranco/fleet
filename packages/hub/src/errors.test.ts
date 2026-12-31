// What the node says when it refuses to type (its session/note.ts, session/questions.ts and session/hers.ts), run through the hub's mapping. The hub never
// imports the node, so the sentences are read from its source: one that is added or reworded there is held to the same answer here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SHELL_MODE, supervisorPromptRefusal } from '@fleet/protocol';
import { nodeError } from './errors.ts';

/** The sentences among the constants at the top level of a file of the node's, or of the protocol's that it takes some from: `const NAME = '…';`, or in a table `const NAME = {` … `};`. */
function refusals(file: string, dir = 'node/src/session'): Record<string, string> {
  const text = fs.readFileSync(path.resolve(import.meta.dirname, '../..', dir, file), 'utf8').replaceAll('\r\n', '\n');
  const found: Record<string, string> = {};
  for (const [, name, value] of text.matchAll(/^(?:export )?const ([A-Z_]+) = ('.*'|\{\n(?: .*\n)+\});$/gm))
    for (const [k, [, words]] of [...value.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].entries()) found[value.startsWith('{') ? `${name}.${k + 1}` : name] = words.replace(/\\(.)/g, '$1');
  return found;
}

test('each reason a node gives not to type an answer, a prompt or keys is a 409, a conflict with what the session shows now, never a 400', () => {
  const { NETWORK: who, CHOOSES: tool, ...asks } = refusals('asks.ts', 'protocol/src'); // who asks where the sandbox does, and the tool that asks to choose: no reasons
  assert.deepEqual([who, tool], ['the network', 'AskUserQuestion']);
  const all = { ...refusals('note.ts'), ...refusals('questions.ts'), ...refusals('hers.ts'), ...refusals('trust.ts'), ...asks };
  for (const name of ['ON_ITS_WAY', 'IN_ITS_BOX', 'KEYS_MEANWHILE', 'NOTHING', 'WHICH', 'LOST', 'KEPT', 'CHOOSE_THERE', 'MENU_OPEN', 'TRUSTS', 'GIVEN', 'NO_SUCH_YES.1', 'NO_SUCH_YES.2', 'UNTOLD', 'BESIDE']) assert.ok(all[name]?.includes(' '), `${name} is read from the node's source`);
  for (const words of [SHELL_MODE, ...(['words', 'shell', 'trust', 'menu', 'unknown'] as const).map((shows) => supervisorPromptRefusal(shows)!)]) all[words] = words;
  assert.deepEqual(Object.entries(all).filter(([, words]) => nodeError(words).status !== 409), []);
});

test('N-14 AC-3: a stop that failed, and a handoff that could not go on for it, is a 409 too: the session still runs', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/session/managed-session.ts'), 'utf8');
  const words = /`(the stop failed: [^$`]+)\$/.exec(source)?.[1] ?? assert.fail('the sentence is read from the node\'s source');
  assert.deepEqual([`${words}7)`, `handoff failed: ${words}7)`].map((w) => nodeError(w).status), [409, 409]);
});

test('AUTO-USAGE: a check of usage asked for beside a login of its account, and one that a login ends, is a 409 too', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/daemon/account-book.ts'), 'utf8');
  const said = (re: RegExp) => re.exec(source)?.slice(1) ?? assert.fail(`the sentence is read from the node's source: ${re}`);
  const [refused] = said(/new Error\(`(a login of [^`]+)`/), [ended] = said(/new Ended\(`([^`]+)\$\{own\.ended\}`/), [why] = said(/endCheck\(id, '(a login [^']+)'\)/);
  assert.deepEqual([refused.replace('${name}', 'work'), ended + why].map((w) => [w, nodeError(w).status]), [
    ['a login of work is already under way: finish or close it first', 409], ['the check of its usage was ended: a login is already under way there', 409]], 'as docs/spec.md has them');
});

test('USAGE-PANEL 2: a check of usage of an account that is told to wait is a 409 too', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/daemon/probe.ts'), 'utf8');
  const [, words] = /super\(`([^`$]+)/.exec(source) ?? assert.fail('the sentence is read from the node\'s source');
  assert.deepEqual([words, nodeError(words).status], ['It is told to wait: Claude Code says that the usage page is rate limited', 409], 'as docs/spec.md has it');
});

test('what became of a session while a move or a start of it waited for the login of its account is a 409 too', () => {
  const source = fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/daemon/restart.ts'), 'utf8');
  const stopped = [...source.matchAll(/stoppedSince\(s, '([^']+)'\)/g)].map(([, when]) => `the session was stopped ${when}`);
  const again = /'(the session was started again [^']+)'/.exec(source)?.[1] ?? assert.fail('the sentence is read from the node\'s source');
  assert.equal(stopped.length, 2);
  assert.deepEqual([...stopped, again].map((w) => nodeError(w).status), [409, 409, 409]);
});

test('each reason not to take a message with images now is a 409 too', () => {
  const at = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../node/src/session', file), 'utf8');
  const typing = at('typing.ts'), thrown = [...typing.slice(typing.indexOf('async typePictures'), typing.indexOf('async typeIn')).matchAll(/throw new Error\((.*)\);/g)].map((m) => m[1]).join('\n');
  const words = [...`${thrown}\n${at('leftover.ts')}\n${at('pictures.ts')}`.matchAll(/[`'](It [^`'$]+)/g)].map((m) => m[1]);
  for (const one of ['It has words in its prompt box', 'It is not ready for images', 'It has images of a message', 'It is possibly still reading', 'It is missing ']) assert.ok(words.some((w) => w.startsWith(one)), one);
  assert.deepEqual(words.filter((w) => nodeError(w).status !== 409), []);
});
