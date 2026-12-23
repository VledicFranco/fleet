// The table that the hub and the node both read (A-23): what of the supervisor's goes where a session shows what.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supervisorKeysRefusal, supervisorPromptRefusal, supervisorWordsRefusal, type Showing } from './hers.ts';
import { KEYS } from './keys.ts';

const ALL: Showing[] = ['box', 'permission', 'setup', 'trust', 'starting', 'ended', 'menu', 'unknown'];
const { enter, esc, up, down, tab } = KEYS;

test('A-23 AC-1: the table gives the supervisor no key but Esc and no prompt where a session asks whether to trust a folder, starts, ended, or shows what Fleet cannot name', () => {
  for (const shows of ALL.filter((s) => !['box', 'permission', 'setup'].includes(s))) {
    assert.equal(supervisorKeysRefusal(shows, esc), null, shows);
    for (const keys of [enter, down, down + enter, '1', 'y', 'text', esc + enter, esc + esc, KEYS['ctrl-c'], '']) assert.match(supervisorKeysRefusal(shows, keys) ?? 'typed', /^It /, `${shows} ${JSON.stringify(keys)}`);
    assert.match(supervisorPromptRefusal(shows) ?? 'typed', /^It /, shows);
  }
});

test('A-23 AC-2 and AC-3: at a setup screen and at a permission it gives her up or down, then at most one Enter or digit, and no prompt', () => {
  for (const shows of ['setup', 'permission'] as const) {
    for (const keys of [esc, down, up + down, enter, '1', '9', down + down + enter, `${up}2`]) assert.equal(supervisorKeysRefusal(shows, keys), null, JSON.stringify(keys));
    for (const keys of [enter + enter, `1${enter}`, '12', enter + down, tab, KEYS['shift-tab'], 'y', '１', 'j', '\n', '\x1b[13u', '\x1bOM', '\x1b\r', KEYS.left]) assert.match(supervisorKeysRefusal(shows, keys) ?? 'typed', /^It asks to choose/, JSON.stringify(keys));
    assert.notEqual(supervisorPromptRefusal(shows), null);
  }
});

test('A-23: at the prompt box it gives her text and the named keys, with Enter only last and behind text; no other escape sequence, nor a pasted Enter', () => {
  assert.equal(supervisorPromptRefusal('box'), null);
  for (const keys of ['hello', `hello${enter}`, `/model${enter}`, 'ünï 日本', tab, KEYS['shift-tab'], KEYS['ctrl-c'], down + up, `a${KEYS.backspace}b${enter}`]) assert.equal(supervisorKeysRefusal('box', keys), null, JSON.stringify(keys));
  for (const keys of [enter, ` ${enter}`, down + enter, KEYS['ctrl-c'] + enter]) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /an enter goes only with text of yours/, JSON.stringify(keys));
  for (const keys of [`a${enter}b`, `a${enter}${enter}`, 'a\nb', `a${esc}`, '\x1b[13u', '\x1bOMa', '\x1b[200~a\r\x1b[201~', '\x9b13u', '\x18']) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /with enter only as the last key/, JSON.stringify(keys));
});

test('A-23: words of hers that start with ! are no prompt, whatever hides the mark from a reader', () => {
  for (const text of ['!ls', '  ! ls', '\n!ls', '\x1b!ls']) assert.match(supervisorWordsRefusal(text) ?? 'typed', /^It is no prompt/, JSON.stringify(text));
  for (const text of ['run ls!', '/cd /w', 'a\n!ls', '']) assert.equal(supervisorWordsRefusal(text), null);
});
