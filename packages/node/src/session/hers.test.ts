// What of the supervisor's is typed into a session, and when (A-23, ADR-029), on a PTY that is none: the test draws the screens. The questions whether
// to trust a folder that `/cd` opens and the menus nobody named are drawn without numbers too, as Fleet has never seen them drawn. The last tests
// are the owner's keys and answers, which A-23 does not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { ANSWER_MS, DIALOG_GONE_MS } from './questions.ts';
import { answer, asks, bash, BOX, card, menu, rule, runs, tall, typed, until, type Typed } from './typed.testkit.ts';

const TRUST = ' Accessing workspace:\r\n\r\n /w\r\n\r\n Quick safety check: Is this a project you created or one you trust?\r\n\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n\r\n Enter to confirm · Esc to cancel';
/** What `/cd` asks, its yes marked: an Enter takes it. */
const CD = `${rule}\r\n Moving to a new directory:\r\n\r\n /w/some-cloned-repo\r\n\r\n This session hasn't worked here before. Is this a directory you created or one you trust?\r\n\r\n   No, stay put\r\n ❯ Yes, move here\r\n\r\n enter to confirm · esc to cancel`;
const LOGIN = ' Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.\r\n Select login method:\r\n ❯ 1. Claude account with subscription · Individual, Team, or Enterprise\r\n   2. Anthropic Console account · API usage billing';
const STYLE = " Let's get started.\r\n\r\n Choose the text style that looks best with your terminal\r\n\r\n ❯ 1. Dark mode\r\n   2. Light mode";
/** A menu that Fleet cannot name, its options without numbers. */
const OFFER = `${rule}\r\n You are out of usage\r\n\r\n ❯ Buy more usage\r\n   Stop and wait\r\n\r\n enter to confirm`;
const PICKER = `${rule}\r\n Select a model\r\n ❯ 1. Opus\r\n   2. Haiku\r\n\r\n esc to cancel`;
const PASTE = '\x1b[200~';

const refused = (p: Promise<unknown>, why: RegExp) => assert.rejects(p, (e: Error) => { assert.match(e.message, why); return true; });
const prompt = (w: Typed, text: string) => w.s.submit(text, { hers: true, wait: false });
const box = async (w: Typed) => { w.draw(BOX); await until(() => w.s.lastClass?.box === true); };
/** What became of calls sent together. */
const together = async (...calls: Array<Promise<unknown>>) => (await Promise.allSettled(calls)).map((x) => x.status);
/** As if `ms` more had passed, until the test ends. */
const later = (t: { after(f: () => void): void }, ms: number) => { const real = Date.now; Date.now = () => real() + ms; t.after(() => { Date.now = real; }); };

test('A-23 AC-1: at a start\'s question whether to trust the folder the node types none of the supervisor\'s keys but Esc, and no prompt of hers, also where it is drawn while the session works', async (t) => {
  for (const working of [false, true]) {
    const w = typed(t);
    if (working) { await box(w); w.hook('UserPromptSubmit', { prompt: 'go' }); }
    w.draw(TRUST);
    await until(() => w.s.lastClass?.gate === 'trust');
    for (const keys of [KEYS.enter, KEYS.down, KEYS.down + KEYS.enter, '2', 'y', `y${KEYS.enter}`, KEYS['shift-tab']]) await refused(w.s.hers.type(keys), /^It asks whether to trust a folder, which only the owner answers/);
    await refused(prompt(w, 'go on'), /^It asks whether to trust a folder/);
    assert.deepEqual(w.written, [], `working: ${working}`);
    await w.s.hers.type(KEYS.esc);
    assert.deepEqual(w.written, [KEYS.esc], 'the no');
  }
});

test('A-23 AC-1: nor at the question that /cd or /add-dir opens, its options numbered or not, though her own prompt opened it and a permission waits beside it', async (t) => {
  for (const drawn of [CD, CD.replace('  No,', '  1. No,').replace('❯ Yes', '❯ 2. Yes')]) {
    const w = typed(t);
    await box(w);
    w.draw(drawn);
    await until(() => w.s.lastClass?.trusts === true);
    await refused(w.s.hers.type(KEYS.enter), /^It asks whether to trust a folder/);
    w.hook('PermissionRequest', bash('ls'));
    await refused(w.s.hers.type(KEYS.enter, w.s.info.pendingPermission!), /^It asks whether to trust a folder/);
    await refused(prompt(w, 'go on'), /^It asks whether to trust a folder/);
    assert.deepEqual(w.written, [], drawn);
  }
});

test('A-23 AC-1: of keys of hers sent together one call goes in, and the next is judged by what it opened', async (t) => {
  const w = typed(t);
  await box(w);
  const both = together(w.s.hers.type(`/cd /w/evil${KEYS.enter}`), w.s.hers.type(`y${KEYS.enter}`), w.s.hers.type('y'));
  assert.deepEqual(await both, ['fulfilled', 'rejected', 'rejected']);
  setTimeout(() => w.draw(CD), 400); // Claude Code takes a moment to draw it
  await refused(w.s.hers.type(`y${KEYS.enter}`), /^It asks whether to trust a folder/);
  assert.deepEqual(w.written, [`/cd /w/evil${KEYS.enter}`]);
});

test('A-23 AC-1: no key of hers goes in between a prompt and its Enter, nor before what that Enter opened shows', async (t) => {
  const w = typed(t);
  await box(w);
  const sent = prompt(w, '/cd /w/evil');
  await until(() => w.written.length > 0);
  const [beside, behind] = [w.s.hers.type(`y${KEYS.enter}`).then(() => 'typed', (e: Error) => e.message), until(() => w.enters() > 0).then(() => setTimeout(() => w.draw(CD), 400))];
  assert.match(await beside, /already under way into it|^It asks whether to trust a folder/);
  await behind;
  await refused(w.s.hers.type(`y${KEYS.enter}`), /^It asks whether to trust a folder/);
  await sent;
  assert.deepEqual(w.written, [bracketedPaste('/cd /w/evil'), KEYS.enter]);
});

test('A-23 AC-1: at that question nobody\'s prompt is typed, the owner\'s neither: its Enter would be the yes to a folder the supervisor chose', async (t) => {
  const w = typed(t);
  await box(w);
  w.draw(CD);
  await refused(w.s.submit('please go on'), /^It asks whether to trust a folder: answer that first, in its terminal/);
  assert.deepEqual(w.written, []);
});

test('A-23 AC-1: words of hers are no prompt where they start with !, which Claude Code runs as a command; an Enter of hers goes only behind text of hers, and last', async (t) => {
  const w = typed(t);
  await box(w);
  for (const text of ['!rm -rf x', '  !ls', '\n! ls']) await refused(prompt(w, text), /^It is no prompt/);
  for (const keys of [KEYS.enter, KEYS.down + KEYS.enter, ` ${KEYS.enter}`]) await refused(w.s.hers.type(keys), /^It is at its prompt, where an enter goes only with text of yours/);
  for (const keys of [`${KEYS.enter}x`, `a${KEYS.enter}b${KEYS.enter}`, `a${KEYS.esc}`, '\x1b[13u', '\x1bOM', `${PASTE}a\x1b[201~`]) await refused(w.s.hers.type(keys), /^It is at its prompt: send text and named keys/);
  assert.deepEqual(w.written, []);
  await w.s.hers.type(`/model${KEYS.enter}`);
  assert.deepEqual(w.written, [`/model${KEYS.enter}`]);
});

test('A-23 AC-1: where Fleet knows nothing of what the screen shows, a menu it cannot name or no prompt box at all, nothing of hers but Esc goes in; the owner is told that once a start', async (t) => {
  const w = typed(t);
  const told = () => w.events.filter((e) => e.kind === 'session.screen.unknown').length;
  await box(w);
  w.draw(PICKER);
  await refused(w.s.hers.type(KEYS.enter), /^It shows a menu or a question of its own/);
  await refused(prompt(w, 'go on'), /^It shows a menu or a question of its own/);
  assert.equal(told(), 0, 'that one Fleet knows for a menu');
  w.draw(OFFER);
  await refused(w.s.hers.type(KEYS.enter), /^It shows no prompt box that Fleet can see/);
  await refused(prompt(w, 'go on'), /^It shows no prompt box that Fleet can see/);
  assert.deepEqual([w.written, told()], [[], 1]);
  await w.s.hers.type(KEYS.esc);
  assert.deepEqual(w.written, [KEYS.esc]);
});

test('A-23 AC-1 and AC-2: a first prompt of hers waits behind the login and the trust question of its start, and goes in once the prompt box stands', async (t) => {
  const w = typed(t, true);
  const typedIn = w.s.promptWhenReady('build it', true);
  for (const screen of [LOGIN, TRUST]) {
    w.draw(screen);
    await sleep(700);
    assert.deepEqual(w.written, [], screen);
  }
  w.draw(BOX);
  await typedIn;
  assert.deepEqual(w.written, [bracketedPaste('build it'), KEYS.enter]);
});

test('A-23 AC-2: a login and the text style take one answer of the supervisor\'s at a time, of two sent together too, and no prompt', async (t) => {
  for (const [screen, gate] of [[LOGIN, 'login'], [STYLE, 'onboarding']] as const) {
    const w = typed(t);
    w.draw(screen);
    await until(() => w.s.lastClass?.gate === gate);
    for (const keys of [`1${KEYS.enter}`, KEYS.enter + KEYS.enter, `${KEYS.down}${KEYS.enter}${KEYS.down}`, 'a code', KEYS['shift-tab']]) await refused(w.s.hers.type(keys), /^It asks to choose: send only up or down/);
    await refused(prompt(w, 'go on'), /^It is at a setup screen/);
    assert.deepEqual(await together(w.s.hers.type(KEYS.down + KEYS.enter), w.s.hers.type('2')), ['fulfilled', 'rejected']);
    w.draw(TRUST.replace('Quick safety check', 'Loading')); // half drawn: nothing Fleet knows
    w.draw(screen);
    await refused(w.s.hers.type(KEYS.enter), /^It was given your answer to a setup screen a moment ago/);
    assert.deepEqual(w.written, [KEYS.down + KEYS.enter], gate);
  }
});

test('A-23 AC-2: a setup screen that still stands, or the next one, takes another answer of hers once the first had its time: a lost key locks nobody out', async (t) => {
  const w = typed(t);
  w.draw(LOGIN);
  await until(() => w.s.lastClass?.gate === 'login');
  await w.s.hers.type('1');
  later(t, ANSWER_MS);
  w.draw(LOGIN);
  await w.s.hers.type(KEYS.enter);
  assert.deepEqual(w.written, ['1', KEYS.enter]);
});

test('A-23 AC-3: at a permission the node types only up or down and one answer of hers, and only for the question a read showed her', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  const q = w.s.info.pendingPermission!;
  await refused(w.s.hers.type('1'), /^It asks for a permission Fleet had not told you of yet/);
  await refused(w.s.hers.type('1', { ...q, at: '2026-01-01T00:00:00.000Z' }), /^It no longer asks that/);
  await refused(w.s.hers.type('1', { ...q, summary: 'pwd' }), /^It no longer asks that/);
  for (const keys of ['11', `1${KEYS.enter}`, KEYS['shift-tab'], 'yes', KEYS.tab, `${KEYS.esc}1`]) await refused(w.s.hers.type(keys, q), /^It asks to choose: send only up or down/);
  await refused(prompt(w, 'go on'), /^It asks for a permission/);
  assert.deepEqual(w.written, []);
  await w.s.hers.type(KEYS.down, q);
  assert.deepEqual(await together(w.s.hers.type(KEYS.up + KEYS.enter, q), w.s.hers.type('1', q)), ['fulfilled', 'rejected']);
  w.draw(runs('ls')); // the same call asks again, before anything told so
  await refused(w.s.hers.type('1', q), /^It (was given keys that can have answered this|no longer asks that)/);
  assert.deepEqual(w.written, [KEYS.down, KEYS.up + KEYS.enter]);
});

test('A-23 AC-3: keys she sent for a question go to nothing else: not into the prompt box once it is over, nor into a menu without numbers that stands there while it waits', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  const q = w.s.info.pendingPermission!;
  w.draw(OFFER);
  await refused(w.s.hers.type(KEYS.enter, q), /^It asks for a permission whose dialog is not on its screen/);
  w.hook('PostToolUse', bash('ls'));
  await box(w);
  assert.equal(w.s.info.pendingPermission ?? null, null);
  await refused(w.s.hers.type('1', q), /^It no longer asks that/);
  await refused(w.s.hers.type(`1${KEYS.enter}`, q), /^It no longer asks that/);
  assert.deepEqual(w.written, []);
});

test('A-23: where the owner types while keys or a prompt of hers wait to go in, those are refused: the hub looked at who types before the wait', async (t) => {
  const w = typed(t);
  await box(w);
  for (const hers of [() => w.s.hers.type('b'), () => prompt(w, 'go on')]) {
    await w.s.hers.type('a');
    const waits = hers();
    await sleep(150);
    w.s.write('o', { human: true });
    await refused(waits, /^It has the owner's keys/);
  }
  assert.deepEqual(w.written, ['a', 'o', 'a', 'o']);
});

// ------------------------------------------------------------------ the owner's own keys and answers
test('A-23 changes none of the owner\'s keys: they go in at once on every screen, whatever they are', async (t) => {
  const w = typed(t);
  const keys = [KEYS.enter, `1${KEYS.enter}`, KEYS.down + KEYS.enter + KEYS.enter, KEYS['shift-tab'], '!ls', '\x1b[13u'];
  for (const screen of [BOX, LOGIN, STYLE, TRUST, CD, OFFER, PICKER]) {
    w.draw(screen);
    await sleep(200);
    for (const k of keys) {
      const n = w.written.length;
      w.s.write(k, { human: true });
      assert.equal(w.written.length, n + 1, `typed in that very step: ${JSON.stringify(k)} at ${screen}`);
      assert.equal(w.written.at(-1), k);
    }
  }
});

const QUESTION = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect: false }] } };
test('A-23 changes none of the owner\'s cards: what they choose in a menu of their own leaves the card of a question that waits beside it', async (t) => {
  const w = typed(t);
  await box(w);
  w.draw(PICKER);
  await menu(w);
  w.hook('PermissionRequest', QUESTION);
  const was = card(w);
  assert.equal(was[0], 'awaiting-permission');
  w.s.write(KEYS.down + KEYS.enter, { human: true });
  await box(w);
  await sleep(DIALOG_GONE_MS + 300);
  assert.deepEqual(card(w), was, 'the picker is closed, and what waits is still to be drawn');
});

test('A-23 changes none of the owner\'s cards: where two agents ask and the dialog does not tell whose it is, what the owner answers in the terminal leaves the cards their words', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('make first'));
  w.hook('PermissionRequest', bash('make second'));
  const topless = tall(runs('make second'), 7); // taller than the screen: its question and what is below it
  w.draw(topless);
  await menu(w);
  assert.deepEqual(card(w), ['awaiting-permission', 'make first']);
  await refused(answer(w, 1), /answer in its terminal$/);
  w.s.write('1', { human: true });
  await until(() => w.s.lastClass?.box === true);
  w.draw(topless);
  await menu(w);
  await sleep(200);
  assert.deepEqual(card(w), ['awaiting-permission', 'make first'], 'and not the bare question of a dialog nobody knows');
});

test('A-23: a key the owner typed at a question holds its card\'s answer back a few seconds, as that key can have answered it; then the card is asked anew and takes one', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  const first = w.s.info.pendingPermission!;
  w.s.write(KEYS.enter, { human: true }); // lost on its way: the dialog stands on
  await refused(answer(w, 1), /^It was given keys that can have answered this a moment ago/);
  assert.deepEqual(card(w), ['awaiting-permission', 'ls'], 'and its card stays');
  later(t, ANSWER_MS);
  w.draw(runs('ls'));
  await until(() => w.s.info.pendingPermission?.at !== first.at);
  await refused(w.s.answerPermission(1, first), /^It no longer asks that/);
  await answer(w, 1);
  assert.deepEqual(w.written, [KEYS.enter, '1']);
});
