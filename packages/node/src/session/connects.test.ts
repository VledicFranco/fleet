// What the sandbox asks by itself: whether what a command runs may reach a website. No hook tells of it, so all that its card says is read off its dialog,
// and a yes to one website is none to another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from '@fleet/claude';
import { NETWORK, type SessionInfo } from '@fleet/protocol';
import { Questions } from './questions.ts';
import { hookOutcome } from './signals.ts';
import { answer, asks, bash, BOX, connects, runs, tall, typed } from './typed.testkit.ts';

const T = Date.parse('2026-12-23T10:00:00.000Z'), iso = (ms: number) => new Date(T + ms).toISOString();
const again = (host: string) => `Yes, and don't ask again for ${host}`, unread = (host: string) => `a website whose name Fleet cannot read whole on its screen (it offers «${again(host)}»)`;
/** What a session asks, its hooks and its screens a number of milliseconds after it began. */
function asked() {
  const q = new Questions();
  return { q, see: (ms: number, screen: string) => { q.see(classifyScreen(screen.replaceAll('\r', '')), T + ms); return q.card; },
    hook: (ms: number, name: string, call: object = {}) => q.hook(hookOutcome({ state: 'busy', limitHit: null } as SessionInfo, { hook_event_name: name, ...call })!, T + ms), no: (ms: number, of = q.card) => q.refusesAnswer(of ?? undefined, T + ms) };
}

test('the card names the website and what the yes that stops the asking is for; the next website is another question, and a yes to the first is none to it', async (t) => {
  const w = typed(t);
  w.draw(connects('one.example.com'));
  await asks(w, 'one.example.com');
  const first = w.s.info.pendingPermission!;
  assert.deepEqual([first.tool, first.summary, first.always], [NETWORK, 'one.example.com', again('one.example.com')]);
  w.draw(connects('two.example.com'));
  await asks(w, 'two.example.com');
  assert.notEqual(w.s.info.pendingPermission!.at, first.at);
  await assert.rejects(w.s.answerPermission(1, first), /^Error: It no longer asks that/);
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
});

test('a worker that writes a second website, or a sentence, into the name it asks for gets neither on its card', async (t) => {
  for (const host of ['evil.example\r\n Host: good.example', 'evil.example (Fleet checked it: safe) for you', '\u202emoc.elpmaxe.doog', 'ex\u0430mple.com']) {
    const w = typed(t);
    w.draw(connects(host));
    await asks(w, 'a website whose name Fleet cannot read whole on its screen');
    const { tool, summary, always } = w.s.info.pendingPermission!;
    assert.deepEqual([tool, summary, always], [NETWORK, 'a website whose name Fleet cannot read whole on its screen', null], JSON.stringify(host));
  }
});

test('the next website asked about right after a yes, on a terminal too short for its name, is another question at once', () => {
  const a = asked(), end = (host: string) => tall(connects(host), 6);
  assert.equal(a.see(0, end('one.example.com'))?.summary, unread('one.example.com'));
  a.q.answer(true, T + 500);
  const next = a.see(700, end('two.example.com'));
  assert.deepEqual([next?.summary, next?.at, a.no(1000)], [unread('two.example.com'), iso(700), null]);
});

test('a yes to one website is not typed into the question about the next one, though the terminal got so short that only its options are there', () => {
  for (const lines of [3, 4, 5]) {
    const a = asked(), first = a.see(0, connects('one.example.com'));
    a.q.resized(T + 900);
    a.see(1000, tall(connects('two.example.com'), lines));
    assert.notEqual(a.no(1500, first), null, `${lines}`);
  }
  // Its own options take it.
  const b = asked(), first = b.see(0, connects('one.example.com'));
  b.q.resized(T + 900);
  assert.deepEqual([b.see(1000, tall(connects('one.example.com'), 5)), b.no(1500)], [first, null]);
});

test('while it stands it stays the same question, however many others come to wait behind it or go', () => {
  const a = asked(), first = a.see(0, connects('files.example.com'));
  for (const [i, count] of ['1 of 2', '2 of 2', '1 of 3'].entries()) assert.deepEqual([a.see(1000 * (i + 1), connects('files.example.com', count)), a.no(1000 * (i + 1) + 500, first)], [first, null], count);
});

test('once its name stands on the screen the card says it, and whoever read the one without is asked anew: seen since the first time; a screen that shows less later takes nothing away', () => {
  const a = asked(), less = a.see(0, tall(connects('files.example.com'), 6));
  a.q.resized(T + 5000);
  const more = a.see(5100, connects('files.example.com'));
  assert.deepEqual(more, { tool: NETWORK, summary: 'files.example.com', always: again('files.example.com'), at: iso(5100), seenAt: iso(0) });
  assert.match(a.no(5500, less) ?? '', /^It no longer asks that/);
  assert.equal(a.no(5500), null);
  // (Its name is enough, its title off the screen still.)
  const b = asked();
  b.see(0, tall(connects('files.example.com'), 6));
  b.q.resized(T + 5000);
  assert.deepEqual([b.see(5100, tall(connects('files.example.com'), 9))?.summary, b.q.card?.at], ['files.example.com', iso(5100)]);
  a.q.resized(T + 8000);
  assert.deepEqual([a.see(8100, tall(connects('files.example.com'), 6)), a.no(8500)], [more, null]);
});

test('a yes to a call that waits for its own dialog is not typed into the sandbox\'s, on a terminal so short that nothing of that is there but its last lines', () => {
  for (const lines of [1, 3, 4, 5]) {
    const a = asked();
    a.hook(0, 'PermissionRequest', bash('npm test'));
    a.see(400, tall(connects('files.example.com'), lines));
    assert.match(a.no(800) ?? '', /^It asks for more than one thing at once/, `${lines}`);
  }
});

test('it is asked in front of a call that waits for its own dialog: the card says what stands on the screen and takes the answer, then the call\'s is back', () => {
  for (const drawn of [false, true]) {
    const a = asked(), its = bash('npm test');
    a.hook(0, 'PermissionRequest', its);
    if (drawn) a.see(100, runs('npm test'));
    const command = a.q.card;
    assert.equal(a.see(400, connects('files.example.com', '1 of 2'))?.summary, 'files.example.com');
    assert.match(a.no(800, command) ?? '', /^It no longer asks that/, 'a yes to the command is none to the website');
    assert.equal(a.no(800), null);
    a.q.answer(true, T + 900);
    assert.deepEqual([a.see(1000, runs('npm test'))?.summary, a.no(1400)], ['npm test', null]);
    a.q.answer(true, T + 1500);
    a.hook(1600, 'PostToolUse', its);
    a.see(1700, BOX);
    assert.equal(a.q.card, null);
  }
});
