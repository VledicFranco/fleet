// What the sandbox asks by itself, which no hook tells of: the website is read off its dialog alone, or said not to be readable. The dialog is verbatim from
// 2.1.341 (screens.testkit.ts); how that breaks its lines on a narrow terminal was not seen, so it is tried at every width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksFor, classifyScreen, mayAskFor, sameDialog } from './index.ts';
import { CONNECTS, CONNECTS_2_OF_2, connects, FETCH, PERMISSION, PLAN } from './screens.testkit.ts';

const again = (host: string) => `Yes, and don't ask again for ${host}`, UNREAD = 'a website whose name Fleet cannot read whole on its screen';
const says = (screen: string) => classifyScreen(screen).permission;
/** Its last lines: its top is off a short screen. */
const from = (screen: string, line: number) => screen.split('\n').slice(line).join('\n');

test('what the sandbox asks names the website, whole, and what its yes that stops the asking is for, on a terminal of any width', () => {
  for (const s of [CONNECTS, CONNECTS_2_OF_2]) assert.deepEqual(says(`● Done.\n${s}`), { tool: 'the network', summary: 'beside.invalid', always: again('beside.invalid') });
  for (const host of ['files.example.com', '127.0.0.5', '[::1]', 'xn--bcher-kva.example', 'a_b.example.com', 'trusted-workspace.region-1.files-and-folders.example.com', `${'long-name.'.repeat(20)}example.com`]) {
    for (let cols = 20; cols <= 120; cols++) assert.deepEqual(says(connects(host, cols)), { tool: 'the network', summary: host, always: again(host) }, `${host} at ${cols}`);
  }
  assert.equal(says(from(connects('files.example.com'), 3))?.summary, 'files.example.com', 'its title is off the screen, its host is not');
});

test('a website\'s name that does not stand whole on the screen is said to be so, never guessed: its line off the screen, cut, ended before the line does, or with a sign that no host has', () => {
  const whole = connects('files.example.com'), offers = `${UNREAD} (it offers «${again('files.example.com')}»)`;
  assert.deepEqual(says(from(whole, 5)), { tool: 'the network', summary: offers, always: again('files.example.com') }, 'only its question and its options');
  for (const [what, drawn] of [
    ['a sign that it is cut', 'files.exam…'], ['two words', 'good.example.com evil.example'], ['somebody\'s words behind it', 'evil.example (your bank)'], ['a letter that looks like another', 'ex\u0430mple.com'],
    ['what prints as nothing', 'good\u200b.example'], ['nothing', ''], ['another name under it', 'good.example\n evil.example'], ['a port under it', 'good.example\n Port: 22'],
  ]) assert.equal(says(whole.replace('Host: files.example.com', `Host: ${drawn}`))?.summary, offers, what);
  assert.equal(says(whole.replace('Host:', 'Site:'))?.summary, offers, 'other words before it');
  // The start of the name off the top of a narrow terminal: its end is no name. Nor is an option told that is broken where nobody can say how.
  const narrow = connects('trusted-workspace.files.example.com', 24), at = narrow.split('\n').findIndex((l) => l.includes('Host:'));
  assert.deepEqual(says(from(narrow, at + 2)), { tool: 'the network', summary: UNREAD });
});

test('the yes that stops the asking is told in its own words, also where it is for more than the website that is asked about, and not at all where there is none', () => {
  const s = connects('files.example.com');
  assert.deepEqual(says(s.replace('again for files.', 'again for *.')), { tool: 'the network', summary: 'files.example.com', always: again('*.example.com') });
  assert.deepEqual(says(s.replace(/ {3}2\..*\n {3}3\./, '   2.')), { tool: 'the network', summary: 'files.example.com' });
});

test('the sandbox\'s questions for two websites are two dialogs, also where only their question or only their options are on the screen; one that is counted anew, or drawn narrower, is still itself', () => {
  const [one, two] = ['one.example.com', 'two.example.com'].map((h) => connects(h)), [slim, other] = ['one.example.com', 'two.example.com'].map((h) => connects(h, 30));
  const same = (a: string, b: string) => sameDialog(classifyScreen(a).dialog, classifyScreen(b).dialog);
  for (const lines of [5, 8]) assert.deepEqual([from(one, 5), one].map((x) => same(x, from(two, lines))), [false, false], `${lines}`);
  assert.deepEqual([same(one, two), same(from(one, 8), from(two, 8)), same(slim, other)], [false, false, false]);
  assert.deepEqual([same(one, from(one, 5)), same(one, from(one, 8)), same(one, slim), same(CONNECTS, CONNECTS_2_OF_2)], [true, true, true, true]);
});

test('a screen too short for its question, whether or not the marked option is still on it, asks for no call: its last line says so, which a call\'s dialog does not have', () => {
  const s = connects('files.example.com', 45), call = { tool: 'mcp__fs__list', summary: '.', values: ['.'], args: [['path', '"."']] as const };
  for (const lines of [1, 3, 5, 6, 7]) {
    const c = classifyScreen(s.split('\n').slice(-lines).join('\n'));
    assert.deepEqual([c.permission, c.dialog.noCall, asksFor(c, call), mayAskFor(c, call)], [null, true, null, false], `${lines}`);
  }
  for (const other of [PERMISSION, PLAN, FETCH]) for (const lines of [1, 4]) assert.equal(classifyScreen(other.split('\n').slice(-lines).join('\n')).dialog.noCall, false);
});

test('only the sandbox\'s own question names a website: the same words under another title are what they were', () => {
  assert.deepEqual(says(CONNECTS.replace('Network request outside of sandbox', 'Tool use')), { tool: 'tool', summary: 'Do you want to allow this connection?' });
});
