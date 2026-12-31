// Which keys write something: the others stay shortcuts, or the browser's. Where the letters go is a browser's to show (e2e, keys.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { happens, put } from '../page.testkit.ts';
import { awaitLine, composes, followWriting, giveBack, herLineOpen, herLineUnder, leftIn, lineIsThere, onlyBrought, writeOn, writes } from './keys.ts';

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

test('a press anywhere in a box that says it is there for its field leads the words to it, written in before or not, also where the browser puts the focus on what the box stands in; a press or a focus elsewhere does not', async () => {
  /** The least of an element the rule looks at: its name, what it stands in, and the mark. */
  class El {
    hidden = false; isConnected = true; isContentEditable = false; in: El[] = [];
    constructor(readonly tagName: string, readonly parentElement: El | null = null, private readonly mark = '') { parentElement?.in.push(this); }
    matches(what: string) { return what === `[${this.mark}]` || what.toUpperCase().split(', ').includes(this.tagName); }
    closest(what: string): El | null { return this.matches(what) ? this : this.parentElement?.closest(what) ?? null; }
    contains(e: El | null): boolean { return e !== null && (e === this || this.contains(e.parentElement)); }
    querySelector(what: string): El | null { for (const e of this.in) { const is = e.matches(what) ? e : e.querySelector(what); if (is) return is; } return null; }
  }
  const body = new El('BODY'), panel = new El('DIV', body), chat = new El('DIV', panel), foot = new El('DIV', panel, 'data-writes'), key = new El('BUTTON', foot), box = new El('DIV', foot);
  const words = new El('TEXTAREA', box), send = new El('BUTTON', box), terminal = new El('DIV', panel), typed = new El('TEXTAREA', new El('DIV', terminal));
  const page = { body, activeElement: body };
  put('document', page);
  const ends = followWriting();
  /** Where the focus is after a press on `on`: a browser tells of it only where it is not on nothing. */
  const press = async (on: El, focus: El = body) => { page.activeElement = focus; await happens('pointerdown', { target: on }); if (focus !== body) await happens('focusin', { target: focus }); await happens('click', { target: on }); };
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
  // Out of the terminal by F6: what it stands in has the focus then too, and nothing of it was pressed.
  page.activeElement = typed;
  await happens('focusin', { target: typed });
  page.activeElement = terminal;
  await happens('focusin', { target: terminal });
  assert.equal(leftIn(), undefined);
  ends();
});
