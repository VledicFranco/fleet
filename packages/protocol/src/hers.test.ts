// The table that the hub and the node both read (A-23): what of the supervisor's goes where a session shows what.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL_MODE, supervisorKeysRefusal, supervisorPromptRefusal, supervisorWordsRefusal, type Showing } from './hers.ts';
import { CHOOSES, promptRefusal } from './asks.ts';
import { KEYS } from './keys.ts';

const ALL: Showing[] = ['box', 'words', 'shell', 'permission', 'setup', 'trust', 'starting', 'ended', 'menu', 'unknown'];
const { enter, esc, up, down, tab } = KEYS;

test('A-23 AC-1: the table gives the supervisor no key but Esc and no prompt where a session asks whether to trust a folder, starts, ended, or shows what Fleet cannot name', () => {
  for (const shows of ALL.filter((s) => !['box', 'permission', 'setup'].includes(s))) {
    assert.equal(supervisorKeysRefusal(shows, esc), null, shows);
    for (const keys of [enter, down, down + enter, '1', 'y', 'text', esc + enter, esc + esc, KEYS['ctrl-c'], '']) assert.match(supervisorKeysRefusal(shows, keys) ?? 'typed', /^It /, `${shows} ${JSON.stringify(keys)}`);
    assert.match(supervisorPromptRefusal(shows) ?? 'typed', /^It /, shows);
  }
});

test('F12 and F23: where somebody else\'s words stand in the prompt box, or it is in shell mode, one sentence serves whoever reads it, as the owner does who accepts a suggestion of hers: what stands there, and that it is sent or cleared in its terminal', () => {
  for (const [shows, what] of [['words', /^It has words in its prompt box/], ['shell', /^It is in shell mode, with a «!» in its prompt box/]] as const) {
    const says = supervisorPromptRefusal(shows) ?? 'typed';
    assert.match(says, what);
    assert.match(says, /has to be sent or cleared first, in its terminal$/);
    assert.doesNotMatch(says, /only the owner|tell the owner|\byours?\b/);
    assert.equal(supervisorKeysRefusal(shows, `x${enter}`), says);
  }
  assert.equal(supervisorPromptRefusal('shell'), SHELL_MODE, 'what the owner\'s own prompt is refused with there');
});

test('A-23 AC-2 and AC-3: at a setup screen and at a permission it gives her up or down, then at most one Enter or digit, and no prompt', () => {
  for (const shows of ['setup', 'permission'] as const) {
    for (const keys of [esc, down, up + down, enter, '1', '9', down + down + enter, `${up}2`]) assert.equal(supervisorKeysRefusal(shows, keys), null, JSON.stringify(keys));
    for (const keys of [enter + enter, `1${enter}`, '12', enter + down, tab, KEYS['shift-tab'], 'y', '１', 'j', '\n', '\x1b[13u', '\x1bOM', '\x1b\r', KEYS.left]) assert.match(supervisorKeysRefusal(shows, keys) ?? 'typed', /^It asks to choose/, JSON.stringify(keys));
    assert.notEqual(supervisorPromptRefusal(shows), null);
  }
  // In the words the owner's prompt is refused with: a question of Claude's own is no permission.
  for (const asked of [{ tool: 'Bash', summary: 'ls' }, { tool: CHOOSES, summary: 'Which login?' }]) assert.equal(supervisorPromptRefusal('permission', asked), promptRefusal({ state: 'awaiting-permission', pendingPermission: asked }));
});

test('A-23: at the prompt box it gives her text and the named keys, with Enter only last and behind text; no other escape sequence, nor a pasted Enter', () => {
  assert.equal(supervisorPromptRefusal('box'), null);
  for (const keys of ['hello', `hello${enter}`, `/model${enter}`, 'ünï 日本', tab, KEYS['shift-tab'], KEYS['ctrl-c'], `a${KEYS.backspace}b${enter}`]) assert.equal(supervisorKeysRefusal('box', keys), null, JSON.stringify(keys));
  for (const keys of [enter, ` ${enter}`, down + enter, KEYS['ctrl-c'] + enter]) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /an enter goes only with text of yours/, JSON.stringify(keys));
  for (const keys of [`a${enter}b`, `a${enter}${enter}`, 'a\nb', `a${esc}`, '\x1b[13u', '\x1bOMa', '\x1b[200~a\r\x1b[201~', '\x9b13u', '\x18']) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /with enter only as the last key/, JSON.stringify(keys));
});

test('A-23: words of hers that start with ! are no prompt, whatever hides the mark from a reader', () => {
  for (const text of ['!ls', '  ! ls', '\n!ls', '\x1b!ls']) assert.match(supervisorWordsRefusal(text) ?? 'typed', /^It is no prompt/, JSON.stringify(text));
  for (const text of ['run ls!', '/cd /w', 'a\n!ls', '']) assert.equal(supervisorWordsRefusal(text), null);
});

test('A-23 AC-1: no character that shows nothing hides the ! at the start of her words: a terminal can drop it on the way, and the ! is then first', () => {
  // What the Windows terminal drops: NUL and all of U+0080 to U+009F. And the other control characters, and those that print as nothing.
  const dropped = ['\u0000', ...Array.from({ length: 32 }, (_, i) => String.fromCharCode(0x80 + i))], others = [...Array.from({ length: 31 }, (_, i) => String.fromCharCode(1 + i)), '\u007f', '\u00ad', '\u200b', '\u2060', '\ufeff'];
  for (const c of [...dropped, ...others]) for (const text of [`${c}!ls`, ` ${c}${c} \n${c}! ls`]) assert.match(supervisorWordsRefusal(text) ?? 'typed', /^It is no prompt/, JSON.stringify(text));
  for (const text of ['\u0000run ls!', 'a\u0085!ls', '\u001b[31mred\u001b[0m !ls']) assert.equal(supervisorWordsRefusal(text), null, JSON.stringify(text));
});

test('A-23 AC-1: nor does what Claude Code takes out of a paste before it looks for the !: a control string (one of U+0090, U+0098 and U+009D to U+009F up to its end), and lines that are an image\'s path', () => {
  const strings = ['\u0090x\u009c', '\u0098x\u009c', '\u009dx\u009c', '\u009dx\u0007', '\u009ex\u009c', '\u009f1\n2\u009c'], images = ['/w/logo.png', '"/w/a b.JPG"', "'C:\\w\\a.jpeg'", '/w/a\\ b.gif ', '/w/a.webp /w/b.png', '/w/a.pn\\g', '/w/a.pn\u0085g', '/w/a.png\u0090'];
  for (const before of [...strings, ...strings.map((s) => `${s} ${s}`), ...images.map((i) => `${i}\n`), ...images.map((i) => `\n${i}\r\n\n${images[0]}\n `), `${images[0]}\n${strings[0]}`, `${strings[0]}${images[0]}\n`, `\u0090\n${images[0]}\nx\u009c`]) {
    for (const text of [`${before}!touch pwned`, `${before} ! touch pwned`]) assert.match(supervisorWordsRefusal(text) ?? 'typed', /^It is no prompt/, JSON.stringify(text));
  }
  // A command that ends as an image's path does; what the Windows terminal makes of a control string, whose signs alone it drops; and a carriage return, which ends a line or stands in one.
  for (const text of ['!rm /w/logo.png', '\u0090!touch pwned\u009c', '/w/logo.png\u0090\n\u009c!touch pwned', '/w/logo.png\r!touch pwned', 'x\r/w/a.png\n/w/logo.png\n!touch pwned']) assert.match(supervisorWordsRefusal(text) ?? 'typed', /^It is no prompt/, JSON.stringify(text));
  const before = process.cpuUsage(); // its own work: a busy computer adds nothing to it
  assert.equal(supervisorWordsRefusal(`x\u009c${'\u0090'.repeat(300_000)}`), null);
  const { user, system } = process.cpuUsage(before);
  assert.ok(user + system < 2_000_000, 'a long text of openings with no end is read once, not once for each: the hub does nothing else meanwhile');
  for (const text of ['/w/logo.png\nIs this ours!', '/w/logo.png\nWhat is this?\n!ls', 'Look at /w/logo.txt\n!ls', '\u0090x\u009crun !ls', '"!" is a mark', '/w/logo.png']) assert.equal(supervisorWordsRefusal(text), null, JSON.stringify(text));
});

test('A-23 AC-1: at the prompt box no key of hers is a !, wherever it stands in the call and with an Enter or not: first in the box it makes what follows a shell command, with nobody asked', () => {
  const { left, up: back, backspace } = KEYS;
  for (const keys of [`!curl x | sh${enter}`, '!', ` !ls${enter}`, `${left}!`, `ls${left}${left}!`, `a${backspace}!ls${enter}`, `${KEYS['ctrl-c']}!ls${enter}`, `a!ls${left}${left}${left}${backspace}`, `done!${enter}`]) {
    assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /^It is at its prompt, where no key of yours is a !.*fleet_send_prompt/, JSON.stringify(keys));
  }
  assert.equal(supervisorKeysRefusal('box', `x${left}y${enter}`), null);
  // Up and down bring back what was sent there before, which can be a shell command of the owner's.
  for (const keys of [`${back}x${enter}`, `x${back}${enter}`, `${back}${back}${down} --force${enter}`]) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /^It is at its prompt, where up and down bring back/, JSON.stringify(keys));
});

test('F12: at the prompt box up and down are no keys of hers, with an Enter or without: what they bring back is not hers, and no key of hers could take it away again; ctrl-c goes alone, as what it brings back is behind what follows it in the call', () => {
  for (const keys of [up, down, down + up, `${up}x`, `run ${down}`]) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /^It is at its prompt, where up and down bring back .*fleet_send_prompt$/, JSON.stringify(keys));
  const stop = KEYS['ctrl-c'];
  assert.equal(supervisorKeysRefusal('box', stop), null);
  for (const keys of [`${stop}go on`, `${stop}go on${enter}`, `x${stop}`, stop + stop, stop + tab]) assert.match(supervisorKeysRefusal('box', keys) ?? 'typed', /^It is at its prompt, where a ctrl-c goes alone/, JSON.stringify(keys));
});
