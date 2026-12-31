// Which keys write something: the others stay shortcuts, or the browser's. Where the letters go is a browser's to show (e2e, keys.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { changed, happens, newPage, put, sleeps, wait } from '../page.testkit.ts';
import { awaitLine, composes, followWriting, giveBack, herLineOpen, herLineUnder, isWord, keepsKeys, leftIn, lineIsThere, onlyBrought, writeOn, writes } from './keys.ts';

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
  hidden = false; disabled = false; value = ''; isContentEditable = false; in: El[] = [];
  private there = true;
  constructor(readonly tagName: string, readonly parentElement: El | null = null, public mark = '', readonly dataset: Record<string, string> = {}) { parentElement?.in.push(this); }
  get isConnected(): boolean { return this.there && (this.parentElement?.isConnected ?? true); }
  set isConnected(is: boolean) { this.there = is; }
  matches(what: string): boolean {
    const [names, types] = what.split(':is(');
    return what === `[${this.mark}]` || (what !== '' && what === this.mark) || (names.toUpperCase().split(', ').includes(this.tagName) && (!types || (this.mark !== '' && types.includes(`[${this.mark}]`))));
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
  await press(send, panel);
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
  newPage();
  await sleeps(60_000);
  const body = new El('BODY'), pane = new El('DIV', body), tab = new El('BUTTON', pane, 'data-testid="lys-tab-chat"'), line = new El('TEXTAREA', pane), { page, press, ends } = follows(body);
  let drawn: El | null = null;
  put('getComputedStyle', () => ({ visibility: 'visible' }));
  Object.assign(page, { querySelector: () => drawn });
  for (const focus of [body, tab]) {
    drawn = null;
    await press(tab, focus);
    assert.equal(leftIn(), undefined, 'she asks something, and her line gave way');
    assert.equal(await (async () => { await press(tab, focus); drawn = line; changed(); return leftIn(); })(), line, 'drawn since');
    line.hidden = true; drawn = null; changed();
    assert.equal(leftIn(), null, 'she asks before the first letter');
    line.hidden = false; drawn = line; changed();
    await press(pane);
    await press(tab, focus);
    assert.equal(leftIn(), line, 'there already');
    line.disabled = true;
    await press(tab, focus);
    assert.equal(leftIn(), null, 'off, with a draft in it');
    await sleeps(5000);
    changed();
    await sleeps(5001);
    assert.equal(leftIn(), undefined, '10 s after the press, whatever else changes on the page');
    line.disabled = false; changed();
    await press(pane);
    assert.equal(leftIn(), undefined);
  }
  ends();
});

/** What becomes of the next key: it is written in the field (or in the one drawn in its place), it goes nowhere and is no shortcut, or it is the page's: a shortcut, «/» to her line, a held Space to talk. */
type Goes = 'field' | 'nowhere' | 'page';
const ACTS = ['a letter', 'Send by mouse', 'Send by key', 'a press beside', 'a press elsewhere', 'nothing for 12 s'] as const;
/**
 * The rule, case by case: where words were written, how that field went, and what its owner did last before it went; f: the field, n: nowhere, p: the page, -: cannot be. By the columns of `ACTS`.
 * Nowhere is for 10 s, from the last thing done there, or from when the field went where it held words or stays on the page: so the last column is of who thought a sentence over for longer than that.
 * Under a field that only works (off, and its place still says that it is written in) it is for as long as that takes.
 */
const TABLE: ReadonlyArray<readonly [where: keyof typeof WHERE, how: keyof typeof HOW, goes: string]> = [
  // Nothing went: the words go on where they were.
  ['prompt box', 'stays', 'ffffpf'], ['her line', 'stays', 'ffffpf'], ['form', 'stays', 'ffffpf'], ['«Paint»', 'stays', 'ffffpf'],
  ['form nobody wrote in', 'stays', '-n-npp'],
  ['«Paint»', 'off, and on again', 'ffffpf'], ['her line', 'hidden, and back', 'ffffpf'],
  // A session that ends: its box is off with what it holds, and goes where it holds nothing; or all of it is taken away.
  ['prompt box', 'off for good, with words in it', 'nnnnpn'],
  ['prompt box', 'taken away, empty', 'nnnnpp'],
  ['prompt box', 'taken away, with words in it', 'nnnnpn'],
  ['prompt box', 'drawn anew, empty', 'nnnnpp'],
  // She asks (hidden, or off with a draft), or stops, and is started again.
  ['her line', 'hidden', 'nnnnpn'],
  ['her line', 'off for good, with words in it', 'nnnnpn'],
  ['her line', 'taken away, empty', 'nnnnpp'],
  ['her line', 'taken away, with words in it', 'nnnnpn'],
  ['her line', 'drawn anew, empty', 'ffffpf'],
  // It works, and is on again afterwards.
  ['«Paint»', 'off, with words in it', 'nnnnpn'],
  ['form', 'off, with words in it', 'nnnnpn'],
  // Sent, or by a button of its own, a form went because its owner was done with it. By itself (its plugin is away) it did not.
  ['form', 'taken away, with words in it', 'nppnpn'],
  ['form nobody wrote in', 'taken away, empty', '-p-ppp'],
  // What a terminal is told is no sentence, and a dialog is closed by who is in it.
  ['terminal, a key under it', 'its keys go', '---pp-'],
  ['dialog', 'taken away, with words in it', 'pppppp'],
];
const place = (tag: string, mark: string, fields = 1) => (body: El) => {
  const panel = new El('DIV', body), all = new El(tag, panel, mark), inner = new El('DIV', all), field = new El('TEXTAREA', inner);
  for (let i = 1; i < fields; i++) new El('INPUT', new El('DIV', all));
  return { panel, all, field, send: new El('BUTTON', all), beside: new El('H2', all), elsewhere: new El('DIV', panel) };
};
type Place = ReturnType<ReturnType<typeof place>>;
const WHERE = {
  'prompt box': place('DIV', 'data-writes'), 'her line': (body: El) => { const p = place('DIV', 'data-writes')(body); p.field.mark = 'data-testid="lys-input"'; return p; },
  '«Paint»': place('DIV', 'data-writes'), form: place('FORM', 'data-writes', 3), 'form nobody wrote in': place('FORM', 'data-writes', 3), dialog: place('DIV', ''),
  'terminal, a key under it': (body: El) => {
    const p = place('DIV', '')(body), foot = new El('DIV', p.panel, 'data-writes'), bar = new El('DIV', foot, 'data-keys-of', { keysOf: '.xterm-helper-textarea' });
    p.field.mark = '.xterm-helper-textarea'; new El('TEXTAREA', foot);
    return { ...p, all: bar, send: new El('BUTTON', bar), beside: new El('BUTTON', bar) };
  },
};
const HOW = {
  stays: () => undefined,
  'off, with words in it': (p: Place) => { p.field.value = 'look at'; p.field.disabled = true; },
  'off for good, with words in it': (p: Place) => { p.field.value = 'look at'; p.field.disabled = true; p.all.mark = ''; },
  hidden: (p: Place) => { p.field.hidden = true; },
  'off, and on again': (p: Place) => { p.field.disabled = true; changed(); p.field.disabled = false; },
  'hidden, and back': (p: Place) => { p.field.hidden = true; changed(); p.field.hidden = false; },
  'taken away, empty': (p: Place) => { p.all.isConnected = false; },
  'taken away, with words in it': (p: Place) => { p.field.value = 'look at'; p.all.isConnected = false; },
  'drawn anew, empty': (p: Place) => { p.all.isConnected = false; const all = new El('DIV', p.panel, 'data-writes'); again = new El('TEXTAREA', all, p.field.mark); },
  'its keys go': (p: Place) => { p.all.isConnected = false; },
};
let again: El | null = null;
const plain = { ctrlKey: false, metaKey: false, altKey: false };

test('where the next key goes, by the place words were written in, how its field went, what its owner did last, and where the browser has the focus then: for the rest of a sentence nowhere, for 10 s or while its field works, and the page\'s at once after a press or Esc', async () => {
  let cells = 0;
  const wrong: string[] = [];
  for (const [where, how, goes] of TABLE) for (const [i, act] of ACTS.entries()) for (const focus of ['on nothing', 'on the panel', 'in the field'] as const) {
    const want = ({ f: 'field', n: 'nowhere', p: 'page' } as Record<string, Goes>)[goes[i]], mouse = act === 'Send by mouse' || act.startsWith('a press'), name = [where, how, act, `the focus ${focus}`].join('; ');
    // Only a press moves the focus to what a field stands in; and none stays in a field that is taken away.
    if (!want || (focus === 'on the panel' && !mouse) || (focus === 'in the field' && (act === 'a press elsewhere' || where === 'form nobody wrote in' || /away|anew|keys/.test(how)))) continue;
    /** From the start to when the field is gone. */
    const begun = async () => {
      newPage();
      await sleeps(60_000);
      again = null;
      const body = new El('BODY'), p = WHERE[where](body), it = follows(body), { page, press, writesIn } = it, on = { 'on nothing': body, 'on the panel': p.panel, 'in the field': p.field }[focus];
      put('getComputedStyle', () => ({ visibility: 'visible' }));
      Object.assign(page, { querySelector: (q: string) => (q.includes('lys-input') ? [again, where === 'her line' ? p.field : null].find((e) => e?.isConnected && !e.hidden) ?? null : null) });
      if (where !== 'form nobody wrote in') await writesIn(p.field);
      if (act === 'nothing for 12 s') await sleeps(12_000);
      else if (act === 'Send by key') { await happens('keydown', { target: p.field, key: 'Enter' }); if (p.all.tagName === 'FORM') await happens('submit', { target: p.all }); }
      else if (mouse) await press({ 'Send by mouse': p.send, 'a press beside': p.beside, 'a press elsewhere': p.elsewhere }[act as 'Send by mouse'], on);
      await sleeps(400);
      HOW[how](p);
      changed();
      page.activeElement = mouse || (focus === 'in the field' && p.field.isConnected) ? page.activeElement : body;
      if (page.activeElement && !page.activeElement.isConnected) page.activeElement = body;
      changed(); // and something else of the page, which is nothing new
      const field = again ?? p.field;
      /** A key as the browser tells it, and then as the page asks where it goes (app/App.tsx; a Space: lysica/Composer.tsx). */
      const key = async (k: string, repeat = false): Promise<Goes> => {
        await happens('keydown', { target: page.activeElement, key: k, repeat, ...plain });
        const left = leftIn() as unknown as El | null | undefined, word = k === ' ' ? left === null : isWord({ key: k, ...plain }, left as unknown as HTMLElement);
        if (word && left) { if (left !== field) wrong.push(`${name}: another field`); return 'field'; }
        return word && left === null ? 'nowhere' : 'page';
      };
      return { ...it, p, key };
    };
    const at = async (what: string, wanted: Goes, then: (g: Awaited<ReturnType<typeof begun>>) => Promise<Goes>) => { const g = await begun(), is = await then(g); if (is !== wanted) wrong.push(`${name}; ${what}: ${is}, not ${wanted}`); g.ends(); };
    cells++;
    await at('a letter', want, (g) => g.key('n'));
    // Into a field that takes words a «/» goes too, but at her line, where it leads by itself; a Space there is held to talk.
    await at('«/»', want === 'field' && where === 'her line' ? 'page' : want, (g) => g.key('/'));
    await at('Space', want === 'field' ? 'page' : want, (g) => g.key(' '));
    // In a field that takes words Esc is that field's; in one that takes none, where a browser may leave the focus, it is the page's.
    await at('Esc, then a letter', 'page', async (g) => { if (want === 'field') g.page.activeElement = g.page.body; await g.key('Escape'); return g.key('n'); });
    await at('a press elsewhere, then a letter', 'page', async (g) => { await g.press(g.p.elsewhere); return g.key('n'); });
    if (want !== 'nowhere') continue;
    await at('a sentence of 20 s, and one more letter 9 s after it', 'nowhere', async (g) => { for (let s = 0; s < 20; s++) { await sleeps(1000); if (await g.key('no / '[s % 5]) !== 'nowhere') return 'page'; } await sleeps(9000); return g.key('n'); });
    await at('a word that begins within the 10 s and goes on after them', 'nowhere', async (g) => { await sleeps(9400); if (await g.key('a') !== 'nowhere') return 'page'; await sleeps(1200); return g.key('n'); });
    if (how === 'off, with words in it') {
      const works = async (g: Awaited<ReturnType<typeof begun>>) => { for (let s = 0; s < 60; s += 12) { await sleeps(12_000); changed(); if (await g.key('n') !== 'nowhere') return false; } return true; };
      await at('single letters over a minute of work', 'nowhere', async (g) => (await works(g) ? g.key('/') : 'page'));
      await at('a minute of work, a press beside it, and a letter 12 s later', 'nowhere', async (g) => { await works(g); await g.press(where === 'form' ? g.p.beside : g.p.send); await sleeps(12_000); return g.key('n'); });
      await at('a minute of work, and a letter once it is on again', 'field', async (g) => { await works(g); g.page.activeElement = g.page.body; g.p.field.disabled = false; changed(); return g.key('n'); });
      await at('a minute of work, Esc, and a letter once it is on again', 'page', async (g) => { await works(g); await g.key('Escape'); const then = await g.key('n'); g.page.activeElement = g.page.body; g.p.field.disabled = false; changed(); return then === 'page' ? g.key('n') : then; });
      await at('a minute of work, and a press elsewhere', 'page', async (g) => { await works(g); await g.press(g.p.elsewhere); return g.key('n'); });
      continue;
    }
    if (how === 'hidden' || how === 'off for good, with words in it') await at('a press beside where it was, then a letter', 'page', async (g) => { await g.press(g.p.beside); return g.key('n'); });
    await at('one letter after 9 s', 'nowhere', async (g) => { await sleeps(9000); return g.key('n'); });
    await at('one letter after 10 s, while the page goes on changing', 'page', async (g) => { for (let s = 0; s < 10; s++) { await sleeps(1000); changed(); } return g.key('n'); });
    await at('one held down, then another', 'page', async (g) => { await sleeps(7500); for (let i = 0; i < 30; i++) { if (await g.key('n', i > 0) !== 'nowhere') return 'field'; await sleeps(50); } await sleeps(1000); return g.key('n'); });
    if (how === 'hidden' || how === 'off for good, with words in it') await at('one after 10 s, and one once the field is back', 'page', async (g) => { await sleeps(10_001); await g.key('n'); g.page.activeElement = g.page.body; g.p.field.hidden = g.p.field.disabled = false; changed(); return g.key('n'); });
    await at('single letters, none of which begins the time anew', 'page', async (g) => { for (let s = 3; s < 10; s += 3) { await sleeps(3000); if (await g.key('n') !== 'nowhere') return 'field'; } await sleeps(2100); return g.key('n'); });
    await at('10 s after that sentence', 'page', async (g) => { for (let s = 0; s < 12; s++) { await sleeps(1000); await g.key('a'); } await sleeps(10_001); await g.key('n'); return g.key('n'); });
  }
  assert.deepEqual(wrong, []);
  assert.equal(cells, 244, 'each cell of the table, by each focus that a browser can leave it with');
});

test('who wrote in one field that went, and then in another, which goes too, or whose field came back and goes again: 10 s each time', async () => {
  newPage();
  await sleeps(60_000);
  const body = new El('BODY'), [one, two] = [0, 1].map(() => new El('TEXTAREA', new El('DIV', body, 'data-writes'))), { page, press, writesIn, ends } = follows(body);
  await writesIn(one);
  one.hidden = true; changed();
  await writesIn(two);
  await sleeps(12_000);
  two.hidden = true; changed();
  page.activeElement = body;
  assert.equal(leftIn(), null, 'thought over for 12 s');
  two.hidden = false; changed();
  await sleeps(12_000);
  two.hidden = true; changed();
  assert.equal(leftIn(), null, 'once more');
  await press(two);
  assert.equal(leftIn(), undefined, 'a press ends it');
  two.hidden = false; changed();
  for (const what of ['focusin', 'keydown']) await happens(what, { target: two, key: 'a' }); // gone to without a press, as by «/»
  await sleeps(12_000);
  two.hidden = true; changed();
  page.activeElement = body;
  assert.equal(leftIn(), null, 'written in again since');
  ends();
});

test('every field that words are written in stands in a place that leads them to it, or in a dialog, over which no key is a shortcut', () => {
  const src = path.join(import.meta.dirname, '..'), read = (file: string) => fs.readFileSync(path.join(src, file), 'utf8');
  /** Fields that other files draw in theirs. */
  const DRAWN_IN: Record<string, string[]> = { 'session/Composer.tsx': ['session/SessionView.tsx'], 'plugins/PlaceFields.tsx': ['plugins/Form.tsx', 'plugins/BrowserAccount.tsx'], 'new-session/VaultFields.tsx': ['new-session/NewSession.tsx'] };
  const has = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && /<textarea|<input(?![^>]*type="(?:checkbox|file)")/.test(read(f)));
  assert.ok(has.includes('lysica/Composer.tsx') && has.includes('browser/BrowserView.tsx'), has.join(' '));
  assert.deepEqual(has.flatMap((f) => DRAWN_IN[f] ?? [f]).filter((f) => !/ data-writes[ =>]/.test(read(f)) && !read(f).includes('<Modal ')), []);
});
