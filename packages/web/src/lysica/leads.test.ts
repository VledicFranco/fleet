// The way from her line alone into the conversation (UX.md rule 10; A-25, ADR-041): what the owner presses over the line is what it opens at, also with an older reply unread, and that
// one stays unread; and what stands over the line again as the conversation folds to it. Which replies stand there or are marked: over.test.ts, said.test.ts; where the conversation opens and stays as nothing was pressed: unread.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { TASKS_NOTE } from '@fleet/protocol/browser';
import { answered, cut, happens, hub, scrolls, seen as looked, wait, type Drawn } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { fleet, fresh, her, open, OUTSIDE, press, says, stop, takes } from './pane.testkit.ts';

const AT = '2026-01-01T00:00:00Z', NOTE = `${TASKS_NOTE.begins}\n- task 4: solved, 1 try\n${TASKS_NOTE.ends}`;
const seen = { is: (id: number) => localStorage.setItem('fleet.lysica.seen', String(id)), now: () => Number(localStorage.getItem('fleet.lysica.seen')) };
const took = (id: number, prompt: string, sentBy: string) => ({ id, at: AT, kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt, sentBy } });
interface Tree { nodeName: string; attributes: Record<string, string>; textContent: string; offsetTop: number; clientHeight: number; scrollHeight: number; all(): Tree[] }
/** The first button of the row, which leads to the conversation: two of these rows can stand there, with buttons of one title. */
const presses = async (p: Drawn, row: string) => { await wait(500); await act(async () => {
  const button = (p.node(row) as Tree).all().find((n) => n.nodeName === 'BUTTON')!;
  (Object.entries(button).find(([k]) => k.startsWith('__reactProps$'))![1] as unknown as { onClick(): void }).onClick();
}); };
const show = (p: Drawn, props: object) => p.show(createElement(LysicaView, props));
/** Where the conversation went last, as the reply that is at its top; or its end. */
const at = (p: Drawn) => {
  const b = p.node('lys-thread') as Tree, top = scrolls.findLast((x) => x.what === 'lys-thread')?.top;
  if (top === b.scrollHeight - b.clientHeight) return 'its end';
  return b.all().find((n) => n.attributes['data-testid'] === 'lys-her' && n.offsetTop - b.offsetTop - 14 === top)?.textContent ?? top;
};
const LONG = 'The login page is done: it sends the password again, and tells who has none that they have none.', LONG_TOO = 'The shop is green: all of its tests passed, and here is what each of them looked at, one by one.';
/** On a phone: over her line a sentence on ended work that is cut there, and the mark of an answer nobody asked for after it; under these the conversation, not drawn. */
const phone = async (events: object[] = [took(40, NOTE, 'system'), stop(41, LONG), took(44, OUTSIDE, 'system'), stop(45, 'A build failed.'), took(46, OUTSIDE, 'system'), stop(47, 'And one more.')], ended = 41) => {
  const last = events.at(-1) as { id: number; data: { lastMessage?: string } };
  hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: last.id, at: AT, text: last.data.lastMessage }, endedWork: [{ id: ended, at: AT, text: LONG, tasks: [4] }] }));
  hub.set('/api/sessions/l/events', () => ({ events }));
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  cut.add(LONG).add(LONG_TOO);
  seen.is(39);
  location.hash = '#/';
  const p = await open({ alone: true });
  await wait(50);
  return p;
};
/** The page is at her address, and the conversation drawn in a view as high as two of its lines. */
const opens = async (p: Drawn) => {
  await p.lay('lys-thread', { clientHeight: 80, scrollTo(this: { scrollTop: number; attributes: Record<string, string> }, o: { top: number }) { this.scrollTop = o.top; scrolls.push({ what: 'lys-thread', top: o.top }); } } as never, false);
  await show(p, { alone: false });
  await p.fire('lys-thread', 'onScroll');
  await wait(50);
};

beforeEach(fresh);

test('A-25 AC-6: over her line her words on ended work leave the mark of a newer answer its row: three lines in all, and seven once it is closed', async () => {
  const p = await phone();
  assert.deepEqual([p.text('lys-said'), p.props('lys-said').style, p.text('lys-unread'), seen.now()], [LONG, { '--lines': 3 }, 'New from Lysica', 39]);
  await press(p, 'lys-unread-close');
  assert.deepEqual([p.text('lys-said'), p.props('lys-said').style, p.text('lys-unread'), seen.now()], [LONG, { '--lines': 7 }, null, 39], 'and what was cut before it stays unread on every device');
  await press(p, 'lys-said-close');
  assert.deepEqual([p.text('lys-said'), seen.now()], [null, 47]);
  await p.close();
});

test('A-25 AC-6: the mark leads to the answer it tells of, with an older sentence on ended work unread above, which «New» leads to; her words over the line lead to these', async () => {
  const p = await phone();
  await presses(p, 'lys-unread');
  assert.equal(location.hash, '#/lysica');
  await opens(p);
  assert.match(String(at(p)), /^And one more\./);
  assert.deepEqual([p.text('lys-new') !== null, seen.now()], [true, 39], 'the older one is not seen by it');
  await show(p, { alone: true });
  assert.deepEqual([p.text('lys-said'), p.text('lys-unread')], [LONG, null], 'over her line again it stands, and the mark went with the press');
  await presses(p, 'lys-said');
  await opens(p);
  assert.match(String(at(p)), /^The login page is done/);
  await p.close();
});

test('her words over the line lead past a question of hers that stands over the conversation, where both scroll as one page (pane.css), and so does the line between the two that is pressed for them (app/Chat.tsx); who opens it with nothing pressed is at the question', async () => {
  const unasked = [took(44, OUTSIDE, 'system'), stop(45, 'A build failed.')];
  for (const pressed of ['her words', 'the line', 'the line for a mark', '']) {
    fresh();
    const p = await (pressed.endsWith('mark') ? phone(unasked, 0) : phone()), leads: { current: (() => void) | null } = { current: null }, page = p.node('lysica-view') as unknown as { scrollTop: number };
    await p.lay('lysica-view', { clientHeight: 500, scrollHeight: 960, scrollTop: 0 } as never, false);
    await show(p, { alone: true, leads });
    if (pressed === 'her words') await presses(p, 'lys-said'); else if (pressed) leads.current!();
    await opens(p);
    await show(p, { alone: false, leads });
    assert.equal(leads.current, null, 'open, nothing of hers stands over the line');
    if (pressed) assert.match(String(at(p)), pressed.endsWith('mark') ? /^A build failed/ : /^The login page is done/, pressed);
    assert.equal(page.scrollTop, pressed ? 460 : 0, pressed ? 'at its end, where the conversation is' : 'at its beginning, where the question is');
    await p.close();
  }
});

test('words of the owner\'s that she read inside a note of Fleet\'s are at the end of the conversation, where they are sent as theirs: the row that says so over her line leads there, also with a reply unread', async () => {
  const p = await phone();
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  await takes(50, `${OUTSIDE}\ngo on`, 'system');
  await says({ t: 'event', event: stop(51, 'Noted.') });
  await takes(52, NOTE, 'system');
  await says({ t: 'event', event: stop(53, 'The shop is done too.') });
  await takes(54, OUTSIDE, 'system');
  await says({ t: 'event', event: stop(55, 'Noted again.') });
  await wait(50);
  assert.match(p.text('lys-said') ?? '', /The shop is done too\.$/);
  assert.match(p.text('lys-read-as-fleets-line') ?? '', /./);
  await p.tap('lys-read-as-fleets-line');
  await opens(p);
  await wait(1000);
  assert.deepEqual([at(p), p.text('lys-new') !== null], ['its end', true]);
  await p.close();
});

test('A-25 AC-6: a long answer the owner was at in the open conversation is not laid over their line, or marked there, as that folds to it, read to its end or not, and stays unread; her words on ended work are', async () => {
  const work = (id: number) => [took(id - 1, NOTE, 'system'), stop(id, LONG)], asked = (id: number) => [took(id - 1, 'is it green?', 'human'), stop(id, LONG_TOO)], other = [took(44, OUTSIDE, 'system'), stop(45, LONG_TOO)];
  // Her words on ended work first, whole in the view the conversation opens with, and after her answer, under that view; and an answer nobody asked for.
  for (const [events, ended, over, row, left] of [[[...work(41), ...asked(45)], 41, `${LONG}${LONG_TOO}`, null, null], [[...asked(41), ...work(45)], 45, `${LONG_TOO}${LONG}`, null, LONG], [[...work(41), ...other], 41, LONG, 'New from Lysica', null]] as const) {
    fresh();
    const p = await phone([...events], ended);
    assert.deepEqual([p.text('lys-said'), p.text('lys-unread')], [over, row]);
    // It opens and folds by itself, as a question over it comes and goes: nobody was at it.
    await opens(p);
    await show(p, { alone: true });
    await wait(50);
    assert.deepEqual([p.text('lys-said'), p.text('lys-unread')], [over, row]);
    await opens(p);
    await happens('pointerdown');
    await show(p, { alone: true });
    await wait(50);
    assert.deepEqual([p.text('lys-said'), p.text('lys-unread'), seen.now() < 45], [left, null, true]);
    await p.close();
  }
});

test('A-25 AC-8: a conversation that opens by itself, as a question over it goes, is no sign that anybody is at the page; the press that opens it is', async () => {
  const events = [took(38, 'is it green?', 'human'), took(40, NOTE, 'system'), stop(41, LONG), took(44, OUTSIDE, 'system'), stop(45, 'A build failed.')];
  const p = await phone(events);
  await p.lay('lys-thread', { clientHeight: 400 }, false);
  await show(p, { alone: false });
  await p.lay('lys-thread', { clientHeight: 400 });
  await wait(1000);
  assert.deepEqual([p.text('lys-said'), p.text('lys-unread'), seen.now()], [null, null, 39]);
  await p.close();
  fresh();
  const q = await phone(events);
  await happens('pointerdown');
  await presses(q, 'lys-said');
  await q.lay('lys-thread', { clientHeight: 400 }, false);
  await show(q, { alone: false });
  await q.lay('lys-thread', { clientHeight: 400 });
  await wait(1000);
  assert.equal(seen.now(), 45);
  await q.close();
});

test('A-25 AC-6: who read further up in the open conversation has their place again where a question folded it while the phone was locked: what was unread before is no news as it is looked at again', async () => {
  const events = [...[31, 32, 33, 34].flatMap((id) => [took(2 * id, 'and then?', 'human'), stop(2 * id + 1, `So much of it, part ${id}.`)]), took(90, 'all of it, please', 'human'), stop(91, LONG_TOO)];
  for (const answers of ['before the hub has said what is unread', 'after it']) {
    fresh();
    const p = await phone(events, 30);
    await opens(p);
    assert.match(String(at(p)), /^The shop is green/, 'it opens at the long one');
    await p.fire('lys-thread', 'onWheel');
    await p.lay('lys-thread', { scrollTop: 60 }, false);
    await p.fire('lys-thread', 'onScroll');
    await wait(1000);
    let tells = () => undefined as void;
    hub.set('/api/state', () => new Promise((yes) => { tells = () => yes({ values: { 'lysica.seen': 39 } }); }));
    await looked(false);
    await show(p, { alone: true });
    await p.lay('lys-thread', { scrollTop: 0 }, false);
    await looked(true);
    if (answers === 'after it') { tells(); await answered(); }
    await opens(p);
    tells();
    await answered();
    await wait(1000);
    assert.deepEqual([(p.node('lys-thread') as unknown as { scrollTop: number }).scrollTop, p.text('lys-new') !== null, seen.now()], [60, true, 39], `the question is answered ${answers}`);
    await p.close();
  }
});

test('A-25 AC-6: the conversation opens at what stood over the line, whole there and so seen by now, and once it was in sight that is no matter any more: folded and drawn again it is where the reader left it', async () => {
  const short = 'The login page is done.', events = [took(36, 'is it green?', 'human'), stop(37, 'All green.'), took(40, NOTE, 'system'), stop(41, short), took(44, OUTSIDE, 'system'), stop(45, 'A build failed.'), took(46, OUTSIDE, 'system'), stop(47, 'And one more.')];
  for (const by of ['the line between the two', 'its words']) {
    fresh();
    hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: 47, at: AT, text: 'And one more.' }, endedWork: [{ id: 41, at: AT, text: short, tasks: [4] }] }));
    hub.set('/api/sessions/l/events', () => ({ events }));
    seen.is(39);
    location.hash = '#/';
    const p = await open({ alone: true });
    await wait(50);
    assert.deepEqual([p.text('lys-said'), seen.now()], [short, 41]);
    if (by === 'its words') await presses(p, 'lys-said');
    await opens(p);
    assert.match(String(at(p)), /^The login page is done/, by);
    await p.fire('lys-thread', 'onWheel');
    await p.lay('lys-thread', { scrollTop: 5 }, false);
    await p.fire('lys-thread', 'onScroll');
    await wait(1000);
    await show(p, { alone: true });
    await p.lay('lys-thread', { scrollTop: 0 }, false);
    await opens(p);
    assert.equal((p.node('lys-thread') as unknown as { scrollTop: number }).scrollTop, 5, by);
    await p.close();
  }
});

test('A-25 AC-6, AC-8: opened at a sentence that was whole over the line, by the line between the two or by its words, the conversation stays there as her history comes and with it that her newest answer is unread too', async () => {
  /** Which reply of hers the conversation is at: the last that begins no further down than one gone to does. */
  const reads = (p: Drawn) => { const b = p.node('lys-thread') as Tree & { scrollTop: number }; return b.all().findLast((n) => n.attributes['data-testid'] === 'lys-her' && n.offsetTop - b.offsetTop - 14 <= b.scrollTop)?.textContent; };
  const short = 'The login page is done.', newest = [took(90, 'and the shop?', 'human'), stop(91, LONG_TOO)];
  for (const by of ['the line between the two', 'its words']) {
    fresh();
    hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id: 91, at: AT, text: LONG_TOO }, endedWork: [{ id: 41, at: AT, text: short, tasks: [4] }] }));
    let come = () => undefined as void;
    hub.set('/api/sessions/l/events', () => new Promise((yes) => { come = () => yes({ events: [took(36, 'is it green?', 'human'), stop(37, 'All green.'), took(40, NOTE, 'system'), stop(41, short), ...[51, 53, 55, 57].flatMap((id) => [took(id - 1, 'and then?', 'human'), stop(id, `So much of it, part ${id}.`)]), ...newest] }); }));
    cut.add(LONG_TOO);
    seen.is(39);
    location.hash = '#/';
    const p = await open({ alone: true });
    await fleet(newest);
    await wait(50);
    assert.deepEqual([p.text('lys-said'), seen.now()], [short, 41], 'what asked for her newest answer is not known yet');
    if (by === 'its words') await presses(p, 'lys-said');
    await opens(p);
    assert.match(String(reads(p)), /^The login page is done/, by);
    come();
    await answered();
    await wait(1000);
    assert.match(String(reads(p)), /^The login page is done/, `${by}: her history is there`);
    assert.deepEqual([p.text('lys-new') !== null, seen.now()], [true, 41], by);
    await p.close();
  }
});

test('what comes to stand over her line, or grows there, takes no tap that was on its way to what stood in its place: neither × nor the words, for half a second', async () => {
  const words = [{ id: 60, at: AT, text: 'The login page is done.', tasks: [4] }, { id: 70, at: AT, text: 'The shop is done too.', tasks: [5] }];
  const holds = (n: number) => hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: words[n - 1], endedWork: words.slice(0, n) }));
  holds(1);
  seen.is(39);
  location.hash = '#/';
  const p = await open({ alone: true });
  await wait(50);
  const taps = async () => { await p.tap('lys-said-close'); await p.tap('Open the conversation'); };
  await taps();
  assert.deepEqual([p.text('lys-said'), location.hash, p.props('lys-said-close')['aria-disabled']], ['The login page is done.', '#/', true]);
  await wait(500);
  assert.equal(p.props('lys-said-close')['aria-disabled'], undefined);
  holds(2);
  await takes(69, NOTE, 'system');
  await says({ t: 'event', event: stop(70, 'The shop is done too.') });
  await wait(50);
  await taps();
  assert.deepEqual([p.text('lys-said'), location.hash], ['The login page is done.The shop is done too.', '#/'], 'one more stands there now');
  await press(p, 'lys-said-close');
  assert.equal(p.text('lys-said'), null);
  await p.close();
});
