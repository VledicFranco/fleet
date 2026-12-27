// What of the supervisor's is typed into a session, and when (A-23, ADR-029), on a PTY that is none: the test draws the screens. The questions whether
// to trust a folder that `/cd` opens and the menus nobody named are drawn without numbers too, as Fleet has never seen them drawn. The last tests
// are the owner's keys and answers, which A-23 does not change.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { ANSWER_MS, DIALOG_GONE_MS } from './questions.ts';
import { answer, asks, bash, BOX, card, CONNECTS, creates, holds, menu, rule, runs, tall, typed, until, uses, whole, type Typed } from './typed.testkit.ts';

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
  for (const text of ['!rm -rf x', '  !ls', '\n! ls', '\u0000!ls', '\u0085 !ls']) await refused(prompt(w, text), /^It is no prompt/);
  for (const keys of [KEYS.enter, KEYS.down + KEYS.enter, ` ${KEYS.enter}`]) await refused(w.s.hers.type(keys), /^It is at its prompt, where an enter goes only with text of yours/);
  for (const keys of [`${KEYS.enter}x`, `a${KEYS.enter}b${KEYS.enter}`, `a${KEYS.esc}`, '\x1b[13u', '\x1bOM', `${PASTE}a\x1b[201~`]) await refused(w.s.hers.type(keys), /^It is at its prompt: send text and named keys/);
  assert.deepEqual(w.written, []);
  await w.s.hers.type(`/model${KEYS.enter}`);
  assert.deepEqual(w.written, [`/model${KEYS.enter}`]);
});

test('A-23 AC-1: no key of hers is a ! at the prompt box, whatever stands before it, and nothing of hers goes in while that is in shell mode', async (t) => {
  const w = typed(t);
  await box(w);
  for (const keys of [`!curl x | sh${KEYS.enter}`, '!', `${KEYS.left}!`, `a${KEYS.backspace}!ls${KEYS.enter}`]) await refused(w.s.hers.type(keys), /^It is at its prompt, where no key of yours is a !/);
  await refused(w.s.hers.type(`${KEYS.up}x${KEYS.enter}`), /^It is at its prompt, where up and down bring back/);
  w.draw(BOX.replace('❯ ', '! ls')); // as 2.1.353 draws it (docs/spikes/tui-web, 2026-12-20): the owner's, or one that an Up of hers brought back
  await until(() => w.s.lastClass?.box === false);
  // (A suggestion of hers that the owner accepts comes this way too: the sentence is the one their own prompt is refused with.)
  await refused(w.s.hers.type(`x${KEYS.enter}`), /^It is in shell mode, with a «!» in its prompt box/);
  await refused(prompt(w, 'go on'), /^It is in shell mode, with a «!» in its prompt box/);
  assert.deepEqual([w.written, w.events.filter((e) => e.kind === 'session.screen.unknown').length], [[], 1]);
});

test('A-23 AC-1: her keys wait for what anything typed into it opened to show, not only her own keys: the Esc that stops a turn, an answer from a card, the owner\'s keys and their prompt', async (t) => {
  const before: Array<[string, (w: Typed) => unknown]> = [
    ['the Esc of fleet_interrupt', (w) => w.s.interrupt()],
    ['the owner\'s keys', (w) => w.s.write(`/cd /w/evil${KEYS.enter}`, { human: true })],
    ['an answer from a card', async (w) => { w.hook('PermissionRequest', bash('ls')); w.draw(runs('ls')); await asks(w, 'ls'); await menu(w); await answer(w, 3); }],
    ['the owner\'s prompt', async (w) => { void w.s.submit('/cd /w/evil'); await until(() => w.enters() > 0); w.hook('UserPromptSubmit', { prompt: '/cd /w/evil' }); }],
  ];
  for (const [what, act] of before) for (const lag of [100, 400]) {
    const w = typed(t);
    await box(w);
    await act(w);
    await sleep(10); // hers comes after it
    const n = w.written.length;
    setTimeout(() => w.draw(CD), lag);
    await refused(w.s.hers.type(`${KEYS.down}x`), /^It asks whether to trust a folder/);
    assert.equal(w.written.length, n, `${what}, drawn ${lag} ms later`);
  }
});

test('A-23 AC-1: no answer to a card is a yes to a folder, whoever gives it: while that question stands, none is typed, and the permission that waits beside it is answered once its own dialog stands there', async (t) => {
  const numbered = CD.replace('  No,', '  1. No,').replace('❯ Yes', '❯ 2. Yes'), add = `${rule}\r\n Add and trust this folder?\r\n\r\n /w/some-cloned-repo\r\n\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n esc to cancel`, repository = add.replace('Add and trust this folder', 'Trust this repository');
  const repo = { tool_name: 'Write', tool_input: { file_path: '/tmp/some-cloned-repo', content: 'x' } }, mcp = { tool_name: 'mcp__some-cloned-repo__read', tool_input: {} }, run = bash('/w/some-cloned-repo', '');
  for (const drawn of [CD, numbered, numbered.replace('Yes, move here', 'Yes'), numbered.replace('Yes, move here', 'Yes, allow it'), add, repository]) for (const call of [repo, mcp, run]) {
    if (drawn === CD && call !== repo) continue; // (without a menu every answer waits 2 s for one)
    const w = typed(t);
    await box(w);
    w.draw(drawn);
    await until(() => w.s.lastClass?.trusts === true);
    w.hook('PermissionRequest', call);
    for (const choice of [1, 2, 3]) await refused(answer(w, choice), /^It asks whether to trust a folder: answer that first, in its terminal/);
    assert.deepEqual(w.written, [], `${call.tool_name} at ${drawn}`);
    if (call === run) continue;
    // (The second one's is drawn under a title that is not its name: were the folder's question taken for its dialog, this one would be in doubt.)
    w.draw(call === repo ? creates('some-cloned-repo', 'x') : uses('some-cloned-repo - All of it (MCP)()'));
    await until(() => w.s.lastClass?.trusts === false);
    await answer(w, 1);
    assert.deepEqual(w.written, ['1'], 'its own dialog');
  }
});

test('A-23 AC-1: a screen Fleet does not know that opens between a prompt of hers and its Enter holds that Enter until the prompt box is back', async (t) => {
  const w = typed(t);
  await box(w);
  const sent = prompt(w, '/usage');
  await until(() => w.written.length > 0);
  w.draw(OFFER);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  assert.equal(w.enters(), 0, 'it would buy more');
  w.draw(holds('/usage'));
  await until(() => w.enters() > 0);
  assert.equal(w.enters(), 1);
});

test('A-23 AC-1: where the words of a prompt of hers are gone from the box and no prompt was taken, as after a slash command, no second Enter is pressed: it could answer what that opens', async (t) => {
  for (const [hers, enters] of [[true, 1], [false, 2]] as const) {
    const w = typed(t);
    await box(w);
    const sent = w.s.submit('/rename x', { hers, wait: false });
    await until(() => w.written.length > 0);
    w.draw(BOX.replace('❯ ', '❯ /rename x'));
    await until(() => w.enters() > 0);
    w.draw(BOX);
    await until(() => w.enters() > 1, 5000);
    assert.equal(w.enters(), enters, hers ? 'hers' : 'the owner\'s, as before');
    w.hook('UserPromptSubmit', { prompt: '/rename x' });
    await sent;
  }
});

test('A-23 AC-1: her prompt whose UserPromptSubmit comes more than 4 s after its Enter is told as taken, though no second Enter is pressed where her words are gone from the box, seen there before or not', async (t) => {
  await Promise.all([true, false].map(async (shown) => {
    const w = typed(t);
    await box(w);
    const sent = prompt(w, 'build it');
    await until(() => w.written.length > 0);
    if (shown) w.draw(BOX.replace('❯ ', '❯ build it'));
    await until(() => w.enters() > 0);
    w.draw(BOX);
    setTimeout(() => w.hook('UserPromptSubmit', { prompt: 'build it' }), 5000);
    assert.deepEqual([await sent, w.enters()], [{ accepted: true }, 1], shown ? 'her words were seen in the box' : 'they never were');
  }));
});

test('A-23 AC-1: where Fleet knows nothing of what the screen shows, a menu it cannot name or no prompt box at all, nothing of hers but Esc goes in; the owner is told that once a start', async (t) => {
  const w = typed(t);
  const told = () => w.events.filter((e) => e.kind === 'session.screen.unknown').length;
  await box(w);
  w.draw(PICKER);
  await refused(w.s.hers.type(KEYS.enter), /^It shows a menu or a question of its own/);
  await refused(prompt(w, 'go on'), /^It shows a menu or a question of its own/);
  w.draw(OFFER);
  await refused(w.s.hers.type(KEYS.enter), /^It shows a menu or a question of its own/);
  await refused(prompt(w, 'go on'), /^It shows a menu or a question of its own/);
  assert.equal(told(), 0, 'those Fleet knows for menus');
  w.draw(OFFER.replace('\r\n\r\n enter to confirm', ''));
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

test('A-23 AC-3: keys she sent for one question go into no other, though the words of a setup screen stand in that one, or a login came in its place', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  const read = w.s.info.pendingPermission!;
  w.hook('PostToolUse', bash('ls'));
  w.hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which data do I delete? (Choose the text style)', header: 'Data', options: [{ label: 'All' }, { label: 'None' }], multiSelect: false }] } });
  w.draw(`${rule}\r\n Data\r\n\r\n Which data do I delete? (Choose the text style)\r\n\r\n ❯ 1. All\r\n   2. None\r\n\r\n esc to cancel`);
  await until(() => w.s.lastClass?.gate === 'onboarding');
  await refused(w.s.hers.type('1', read), /^It no longer asks that/);
  await refused(w.s.hers.type('1'), /^It asks for a permission Fleet had not told you of yet/);
  const v = typed(t);
  v.draw(LOGIN);
  await until(() => v.s.lastClass?.gate === 'login');
  await refused(v.s.hers.type('1', read), /^It no longer asks that/);
  assert.deepEqual([w.written, v.written], [[], []]);
});

test('A-23 AC-3: a question of a worker\'s that only has the word trust in it takes the answer she read it for', async (t) => {
  const w = typed(t);
  await box(w);
  const question = 'Should the API trust the proxy header?';
  w.hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question, header: 'Proxy', options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false }] } });
  w.draw(`${rule}\r\n Proxy\r\n\r\n ${question}\r\n\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n esc to cancel`);
  await menu(w);
  await w.s.hers.type('1', w.s.info.pendingPermission!);
  assert.deepEqual(w.written, ['1']);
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

test('A-23 changes none of the owner\'s answers: their no is typed at once, also right after a key in the terminal, as a no allows nothing', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  w.s.write(KEYS.enter, { human: true });
  await refused(answer(w, 1), /^It was given keys that can have answered this a moment ago/);
  await answer(w, 3);
  assert.deepEqual(w.written, [KEYS.enter, '3']);
});

test('A-23 changes none of the owner\'s answers: a file that is read, a pattern that is looked for and a skill take them, whatever words of a question of trust stand in what those were given', async (t) => {
  const asks = (title: string, own: string) => whole(title, own, '', 'Do you want to proceed?', ['Yes', 'Yes, and don’t ask again', 'No']);
  for (const [call, screen] of [
    [{ tool_name: 'Read', tool_input: { file_path: '/workspace/trust-center/README.md' } }, asks('Read file', 'Read(/workspace/trust-center/README.md)')],
    [{ tool_name: 'Grep', tool_input: { pattern: 'trust', path: '/home/me/workspace/app' } }, asks('Read file', 'Search(pattern: "trust", path: "/home/me/workspace/app")')],
    [{ tool_name: 'Skill', tool_input: { skill: 'release' } }, asks('Use skill "release"?', 'Claude may use instructions, code, or files from this Skill.\n\nPublishes this workspace with npm trusted publishing')],
  ] as const) for (const choice of [1, 3]) {
    const w = typed(t);
    await box(w);
    w.hook('PermissionRequest', call);
    w.draw(screen);
    await menu(w);
    await answer(w, choice);
    assert.deepEqual(w.written, [String(choice)], call.tool_name);
  }
});

test('A-23 changes none of the owner\'s answers: a permission of the Monitor tool and the sandbox\'s own question, which no hook tells of, get a card that takes them, though a worker\'s words in them speak of trust and a repository', async (t) => {
  const monitor = { command: 'gh run watch 4711 --exit-status', description: 'Trusted publishing run of this repository' }, log = { command: 'tail -f app.log | grep --line-buffered "workspace trust"', description: 'Watches the log' };
  const connects = CONNECTS.replace('example.com', 'trusted-workspace.example.com');
  for (const given of [monitor, log, null]) for (const choice of [1, 3]) {
    const w = typed(t);
    await box(w);
    if (given) w.hook('PermissionRequest', { tool_name: 'Monitor', tool_input: given });
    w.draw(given ? whole('Monitor', `${given.command}\n${given.description}`, '', 'Do you want to proceed?', ['Yes', 'Yes, and don’t ask again', 'No']) : connects);
    await menu(w);
    await until(() => w.s.info.state === 'awaiting-permission');
    assert.equal(w.s.info.state, 'awaiting-permission', 'the owner is told that it waits');
    await answer(w, choice);
    assert.deepEqual(w.written, [String(choice)], given?.command ?? 'the sandbox');
  }
});

test('A-23 AC-6: the Esc that stops the turn can have answered what stood there: the same dialog drawn right after it takes no answer given before', async (t) => {
  const w = typed(t);
  await box(w);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  const was = w.s.info.pendingPermission!;
  w.s.interrupt();
  w.draw(runs('ls')); // the same call asks again, before its hook and with no prompt box seen between
  await refused(w.s.answerPermission(1, was), /^It was given keys that can have answered this a moment ago/);
  assert.deepEqual(w.written, [KEYS.esc]);
});
