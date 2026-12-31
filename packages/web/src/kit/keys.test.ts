// Which keys write something: the others stay shortcuts, or the browser's. Where the letters go is a browser's to show (e2e, keys.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { happens, newPage, put, wait } from '../page.testkit.ts';
import { awaitLine, composes, followWriting, giveBack, herLineOpen, herLineUnder, isWord, keepsKeys, leftIn, lineGoes, lineIsThere, onlyBrought, wordsLost, writeOn, writes } from './keys.ts';

test('a letter, a sign, an accent that waits for its letter and what Option gives on a Mac write; Space, «/», the browser\'s own and what only moves do not', () => {
  const key = (k: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => writes({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...held });
  for (const k of ['n', 'Ñ', '¿', '0', '+', '.', '?', '@', 'Dead']) assert.equal(key(k), true, k);
  assert.equal(key('@', { altKey: true }), true, 'Option and 2');
  for (const k of [' ', '/', 'Enter', 'Escape', 'Tab', 'ArrowUp', 'F6', 'Backspace', 'Shift', 'Process']) assert.equal(key(k), false, k);
  assert.deepEqual([key('c', { ctrlKey: true }), key('k', { metaKey: true }), key('d', { altKey: true })], [false, false, false]);
});

test('a key is the offered word\'s while a keyboard writes that word, and in Safari, which tells of it once the word is in, by its number alone', () => {
  assert.deepEqual([{ isComposing: true, keyCode: 13 }, { isComposing: true, keyCode: 229 }, { isComposing: false, keyCode: 229 }, { isComposing: false, keyCode: 13 }].map(composes), [true, true, true, false]);
});

test('«/» with another tab of her conversation open presses the conversation\'s own, and the line drawn then is hers; it presses nothing where that tab is open already, is out of sight, or is not drawn', () => {
  let open = 'studio', hidden = false, tabs = true, pressed = 0;
  const line = { id: 'her line' }, tab = { getAttribute: () => String(open === 'chat'), click: () => { pressed++; open = 'chat'; } };
  put('getComputedStyle', () => ({ visibility: hidden ? 'hidden' : 'visible' }));
  put('document', { querySelector: (q: string) => (q.includes('lys-tab-chat') ? (tabs ? tab : null) : open === 'chat' ? line : null) });
  assert.deepEqual([herLineUnder(), pressed], [line, 1]);
  assert.deepEqual([herLineUnder(), pressed], [null, 1], 'the conversation is the tab already: the line is found without it');
  open = 'her'; hidden = true;
  assert.deepEqual([herLineUnder(), pressed, open], [null, 1, 'her'], 'under a page that lies over the conversation');
  hidden = false; tabs = false;
  assert.deepEqual([herLineUnder(), pressed], [null, 1], 'no tabs: she is not running');
});

test('whoever waits for her line is told once, as it is first there and takes words, and not at all once they wait no longer', () => {
  let line: { disabled: boolean } | null = null;
  const told: string[] = [];
  put('getComputedStyle', () => ({ visibility: 'visible' }));
  put('document', { querySelector: () => line });
  awaitLine(() => told.push('first'));
  lineIsThere();
  assert.equal(herLineOpen(), null, 'no line to write on while none is drawn');
  line = { disabled: true };
  lineIsThere();
  assert.deepEqual([[...told], herLineOpen()], [[], null], 'not drawn, then drawn and off (a draft waits in it while she wakes): no line to write on yet, so who arrives then waits for it');
  line = { disabled: false };
  assert.equal(herLineOpen(), line, 'it takes words: the line to write on');
  lineIsThere();
  lineIsThere();
  assert.deepEqual([...told], ['first'], 'once');
  awaitLine(() => told.push('second'));
  awaitLine(null);
  lineIsThere();
  assert.deepEqual([...told], ['first'], 'the owner left her address before it came');
});

test('a line the page gives the keys to by itself scrolls nothing for it, and is brought into sight with its buttons by the first letter alone; until then nobody writes there', () => {
  const did: string[] = [];
  const field = () => {
    let typed: (() => void) | null = null;
    return { tagName: 'TEXTAREA', value: '', setSelectionRange: () => undefined, blur: () => undefined, parentElement: { scrollIntoView: () => { did.push('brought'); } },
      focus: (how: { preventScroll: boolean }) => { did.push(how.preventScroll ? 'the keys' : 'the keys, in sight'); },
      addEventListener: (what: string, fn: () => void, how: { once: boolean }) => { assert.deepEqual([what, how.once], ['input', true]); typed = fn; }, letter(v: string) { this.value += v; typed?.(); typed = null; } };
  };
  const line = field(), her = line as unknown as HTMLElement;
  writeOn(her, false, true);
  assert.deepEqual([did, onlyBrought(her)], [['the keys'], true]);
  line.letter('a');
  assert.deepEqual([did, onlyBrought(her)], [['the keys', 'brought'], false], 'written in: they write');
  line.letter('b');
  assert.equal(did.length, 2, 'once');
  line.value = '';
  assert.equal(onlyBrought(her), true);
  assert.equal(giveBack(her), true);
  assert.equal(onlyBrought(her), false, 'given back');
  did.length = 0;
  writeOn(her, true);
  assert.deepEqual([did, onlyBrought(her)], [['the keys, in sight'], false], 'gone to by the owner');
  writeOn(her);
  assert.deepEqual(did, ['the keys, in sight', 'the keys, in sight'], 'a letter on its way there');
});

/** The least of an element the rule looks at: its name, what it stands in, and its mark. */
class El {
  hidden = false; disabled = false; isConnected = true; isContentEditable = false; in: El[] = [];
  constructor(readonly tagName: string, readonly parentElement: El | null = null, public mark = '', readonly dataset: Record<string, string> = {}) { parentElement?.in.push(this); }
  matches(what: string): boolean {
    const [names, types] = what.split(':is(');
    return what === `[${this.mark}]` || (names.toUpperCase().split(', ').includes(this.tagName) && (!types || (this.mark !== '' && types.includes(`[${this.mark}]`))));
  }
  closest(what: string): El | null { return this.matches(what) ? this : this.parentElement?.closest(what) ?? null; }
  contains(e: El | null): boolean { return e !== null && (e === this || this.contains(e.parentElement)); }
  querySelectorAll(what: string): El[] { return this.in.flatMap((e) => [...(e.matches(what) ? [e] : []), ...e.querySelectorAll(what)]); }
}
/** A page of these, followed as the app does. */
function follows(body: El) {
  const page: { body: El; activeElement: El | null } = { body, activeElement: body };
  put('document', page);
  /** Where the focus is after a press on `on`: a browser tells of it only where it is not on nothing. */
  const press = async (on: El, focus: El = body) => { page.activeElement = focus; await happens('pointerdown', { target: on }); if (focus !== body) await happens('focusin', { target: focus }); await happens('click', { target: on }); };
  /** Written in, as a letter there says. */
  const writesIn = async (field: El) => { await press(field, field); await happens('keydown', { target: field, key: 'a' }); };
  return { page, press, writesIn, ends: followWriting() };
}

test('a press anywhere in a box that says it is there for its field leads the words to it, written in before or not, also where the browser puts the focus on what the box stands in; a press or a focus elsewhere does not', async () => {
  const body = new El('BODY'), panel = new El('DIV', body), chat = new El('DIV', panel), foot = new El('DIV', panel, 'data-writes'), key = new El('BUTTON', foot), box = new El('DIV', foot);
  const words = new El('TEXTAREA', box), send = new El('BUTTON', box), terminal = new El('DIV', panel), typed = new El('TEXTAREA', new El('DIV', terminal));
  new El('INPUT', box, 'type="file"'); // the picker's own, which nobody writes in
  const { page, press, ends } = follows(body);
  for (const [name, on] of Object.entries({ send, 'a key of the terminal': key, 'the box itself': box })) for (const focus of [body, panel, on]) {
    await press(chat);
    assert.equal(leftIn(), undefined, 'pressed elsewhere: a letter is a shortcut');
    await press(on, focus);
    assert.equal(leftIn(), words, `${name}, the focus on ${focus.tagName}`);
  }
  await press(chat, panel);
  assert.equal(leftIn(), undefined, 'the same focus, after a press elsewhere');
  // By keyboard there is no press, only its click.
  page.activeElement = send;
  await happens('click', { target: send });
  assert.equal(leftIn(), words);
  page.activeElement = null;
  assert.equal(leftIn(), words, 'a browser may say that nothing has the focus so too');
  // A press that moves no focus: it stays in the conversation, until that is gone to again.
  await press(chat, chat);
  await happens('pointerdown', { target: send });
  assert.equal(leftIn(), words, 'the focus stayed where it was');
  await happens('focusin', { target: chat });
  assert.equal(leftIn(), undefined, 'and now it was gone to');
  // Who presses a button there with the keys in the words keeps them, and nobody else keeps them where they are.
  const stays = (at: El | null) => { let kept = false; page.activeElement = at; keepsKeys({ currentTarget: send as unknown as Element, preventDefault: () => { kept = true; } }); return kept; };
  assert.deepEqual([words, typed, chat, send, body, null].map(stays), [true, false, false, false, false, false]);
  // Out of the terminal by F6: what it stands in has the focus then too, and nothing of it was pressed.
  page.activeElement = typed;
  await happens('focusin', { target: typed });
  page.activeElement = terminal;
  await happens('focusin', { target: terminal });
  assert.equal(leftIn(), undefined);
  ends();
});

test('who types in the terminal goes on there after a press on one of its keys, wherever the browser puts the focus; who was in the prompt box, or in neither, goes on in the prompt box', async () => {
  const body = new El('BODY'), panel = new El('DIV', body), foot = new El('DIV', panel, 'data-writes'), bar = new El('DIV', foot, 'data-keys-of', { keysOf: '[the terminal]' }), key = new El('BUTTON', bar), words = new El('TEXTAREA', foot), send = new El('BUTTON', foot);
  const typed = new El('TEXTAREA', new El('DIV', panel), 'the terminal'), hers = new El('TEXTAREA', new El('DIV', body));
  const { press, writesIn, ends } = follows(body);
  for (const focus of [body, panel, key]) {
    await writesIn(typed);
    await press(key, focus);
    await press(key, focus);
    assert.equal(leftIn(), typed, `twice, the focus on ${focus.tagName}`);
    await press(send, focus === key ? send : focus);
    assert.equal(leftIn(), words, 'then «Send»');
    await press(key, focus);
    assert.equal(leftIn(), words, 'they are in the prompt box by now');
    await writesIn(hers);
    await press(key, focus);
    assert.equal(leftIn(), words, 'who wrote to Lysica was not in the terminal');
  }
  await writesIn(typed);
  await press(key);
  await press(panel);
  assert.equal(leftIn(), undefined);
  ends();
});

test('in a form of several fields a press on anything leads the words to the one written in last, and before that to none, though never to a shortcut; on a switch they go nowhere', async () => {
  const body = new El('BODY'), panel = new El('DIV', body), form = new El('FORM', panel, 'data-writes'), name = new El('INPUT', new El('DIV', form)), purpose = new El('INPUT', new El('DIV', form)), save = new El('BUTTON', form), risk = new El('INPUT', form, 'type="checkbox"');
  const { page, press, writesIn, ends } = follows(body);
  for (const focus of [body, panel, save]) {
    await press(panel);
    assert.equal(leftIn(), undefined);
    await press(save, focus);
    assert.equal(leftIn(), null, 'which was meant, nobody knows');
    await writesIn(name);
    await writesIn(purpose);
    await press(save, focus);
    assert.equal(leftIn(), purpose);
  }
  page.activeElement = risk;
  await press(risk, risk);
  assert.equal(leftIn(), undefined, 'the page has a rule of its own for a switch');
  await press(save);
  assert.equal(leftIn(), purpose);
  await happens('keydown', { target: body, key: 'Escape' });
  assert.equal(leftIn(), undefined);
  ends();
  // Sent by its button, and gone, with nothing written in it.
  const empty = new El('FORM', panel, 'data-writes'), connect = new El('BUTTON', empty), again = follows(body);
  new El('INPUT', empty); new El('INPUT', empty);
  await again.press(connect);
  assert.equal(leftIn(), null);
  empty.isConnected = false;
  assert.equal(leftIn(), undefined, 'a form that is gone and that nobody wrote in is owed no letter');
  again.ends();
});

test('a press on the tab of her conversation leads the words to her line, which may be drawn only since then; where there is none a letter is a shortcut, and after a press elsewhere', async () => {
  const body = new El('BODY'), pane = new El('DIV', body), tab = new El('BUTTON', pane, 'data-testid="lys-tab-chat"'), line = new El('TEXTAREA', pane), { page, press, ends } = follows(body);
  let drawn: El | null = null;
  put('getComputedStyle', () => ({ visibility: 'visible' }));
  Object.assign(page, { querySelector: () => drawn });
  for (const focus of [body, tab]) {
    drawn = null;
    await press(tab, focus);
    assert.equal(leftIn(), undefined, 'she asks something, and her line gave way');
    drawn = line;
    assert.equal(leftIn(), line);
    await press(pane);
    assert.equal(leftIn(), undefined);
  }
  ends();
});

test('a field that is off while it works keeps the words from being shortcuts; one that is off for good, whose place says no more that it is written in, does not', async () => {
  const body = new El('BODY'), foot = new El('DIV', body, 'data-writes'), box = new El('DIV', foot), words = new El('TEXTAREA', box), send = new El('BUTTON', box);
  const { page, press, writesIn, ends } = follows(body);
  await writesIn(words);
  words.disabled = true;
  await press(send);
  assert.equal(leftIn(), words);
  foot.mark = '';
  assert.equal(leftIn(), null, 'the session ended in the middle of a word: the rest of it goes nowhere');
  page.activeElement = words;
  await happens('keydown', { target: words, key: 'n' });
  page.activeElement = body;
  assert.equal(leftIn(), null, 'also where the focus stays there for some letters yet');
  await press(send);
  assert.equal(leftIn(), undefined, 'who presses there has seen that');
  ends();
});

test('the rest of a sentence is no shortcut where its field went in the middle of it: for 10 s, and as long after each letter; one that was done with leaves the keys to the page at once', async () => {
  newPage();
  const letter = (body: El) => happens('keydown', { target: body, key: 'n' }), slash = () => isWord({ key: '/', ctrlKey: false, metaKey: false, altKey: false }, leftIn());
  /** A page with a field in a marked place, written in; and then without it. */
  const written = async (name = 'DIV', mark = 'data-writes') => {
    const body = new El('BODY'), place = new El(name, body, mark), words = new El('TEXTAREA', new El('DIV', place)), send = new El('BUTTON', place), page = follows(body);
    await page.writesIn(words);
    return { ...page, body, place, words, send, goes: () => { words.isConnected = false; page.page.activeElement = body; } };
  };
  const foot = await written();
  await foot.press(foot.send);
  foot.goes();
  assert.deepEqual([leftIn(), wordsLost()], [null, true], 'an empty box goes with its session, right after a message was sent from it');
  await wait(9000);
  await letter(foot.body);
  await wait(9000);
  assert.equal(leftIn(), null, '10 s after each letter');
  assert.equal(slash(), true, 'a «/» in it leads nowhere either');
  await wait(1500);
  assert.deepEqual([leftIn(), wordsLost(), slash()], [undefined, false, false]);
  await letter(foot.body);
  assert.equal(leftIn(), undefined, 'and so is every one after it');
  foot.ends();
  // It is said as it goes, however long ago the last letter was.
  const long = await written();
  await wait(60_000);
  long.goes();
  lineGoes();
  assert.equal(leftIn(), null);
  await happens('keydown', { target: long.body, key: 'Escape' });
  assert.deepEqual([leftIn(), wordsLost()], [undefined, false], 'given up');
  long.ends();
  // A form that goes by itself, and one that goes since it was sent, or by its «Cancel».
  for (const [done, is] of [[async () => undefined, null], [(f: Awaited<ReturnType<typeof written>>) => happens('submit', { target: f.place }), undefined], [(f: Awaited<ReturnType<typeof written>>) => f.press(f.send), undefined]] as const) {
    const form = await written('FORM');
    await done(form);
    assert.equal(leftIn(), form.words);
    form.goes();
    assert.deepEqual([leftIn(), wordsLost()], [is, is === null]);
    form.ends();
  }
  const dialog = await written('DIV', '');
  dialog.goes();
  assert.equal(leftIn(), undefined, 'a dialog is closed by who is in it');
  dialog.ends();
});

test('every field that words are written in stands in a place that leads them to it, or in a dialog, over which no key is a shortcut', () => {
  const src = path.join(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');
  /** Fields that other files draw in theirs. */
  const DRAWN_IN: Record<string, string[]> = { 'session/Composer.tsx': ['session/SessionView.tsx'], 'plugins/PlaceFields.tsx': ['plugins/Form.tsx', 'plugins/BrowserAccount.tsx'], 'new-session/VaultFields.tsx': ['new-session/NewSession.tsx'] };
  const has = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && /<textarea|<input(?![^>]*type="(?:checkbox|file)")/.test(read(f)));
  assert.ok(has.includes('lysica/Composer.tsx') && has.includes('browser/BrowserView.tsx'), has.join(' '));
  assert.deepEqual(has.flatMap((f) => DRAWN_IN[f] ?? [f]).filter((f) => !/ data-writes[ =>]/.test(read(f)) && !read(f).includes('<Modal ')), []);
});
