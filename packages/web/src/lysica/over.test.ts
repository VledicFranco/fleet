// What she said of work that ended stands over her line until the owner has seen it, on whichever device (A-25, ADR-041): each of it, whatever she answered since, and once; and which of
// her replies a page takes for seen: those whose words were in sight to their end. Her other answers there: said.test.ts; where the open conversation stands: reading.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { RESTART_NOTE, TASKS_NOTE } from '@fleet/protocol/browser';
import { answered, calls, cut, happens, hub, refusal, seen as looked, wait, type Drawn } from '../page.testkit.ts';
import { PROMPT_CAP, threadFrom } from './chat.ts';
import { LysicaView } from './LysicaView.tsx';
import { askedToRead, inView, roomOver, seenUpTo, toItsEnd, withSaid, workToSee } from './over.ts';
import { fleet, fresh, her, open, OUTSIDE, press, says, stop, takes } from './pane.testkit.ts';

const AT = '2026-01-01T00:00:00Z', NOTE = `${TASKS_NOTE.begins}\n- task 4: solved, 1 try\n${TASKS_NOTE.ends}`;
const seen = { is: (id: number) => localStorage.setItem('fleet.lysica.seen', String(id)), now: () => Number(localStorage.getItem('fleet.lysica.seen')) };
const took = (id: number, prompt: string, sentBy: string) => ({ id, at: AT, kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt, sentBy } });
/** What she said of ended work, as the hub gives it. */
const said = (id: number, text: string) => ({ id, at: AT, text, tasks: [id] });
const status = (last: [number, string] | null, work: object[]) => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: last && { id: last[0], at: AT, text: last[1] }, endedWork: work });
/** The hub: her newest reply, what the owner has yet to see of ended work, and her log. */
const holds = (last: [number, string] | null, work: object[], events: object[] = []) => {
  hub.set('/api/lysica', () => status(last, work));
  hub.set('/api/sessions/l/events', () => ({ events }));
};
/** Her conversation is so high, and scrolled so far. */
const lies = (p: Drawn, scrollTop = 0, clientHeight = 400) => p.lay('lys-thread', { clientHeight, scrollHeight: 4000, scrollTop });
const over = (p: Drawn) => p.text('lys-said');

beforeEach(fresh);

test('A-25: what of ended work is still to be seen, which answer is still to be read, what stands beside what, how many lines each has, and how far seen goes', () => {
  const items = threadFrom([took(10, 'is it green?', 'human'), stop(11, 'All green.'), took(20, NOTE, 'system'), stop(21, 'The login page is done.'), stop(22, 'And one more thing.'), took(30, OUTSIDE, 'system'), stop(31, 'A build failed.')] as never);
  const ids = (...a: Parameters<typeof workToSee>) => workToSee(...a).map((r) => r.id), before = { endedWork: [said(5, 'In the session before.')] };
  assert.deepEqual([ids(items, before, 20, 0), ids(items, before, 31, 0), ids(items, before, 20, 5), ids(items, before, 0, 0)], [[5, 21], [5], [21], [21]], 'up to where the hub has said it, only that: the rest is her first words after each note');
  assert.deepEqual(ids(items, {}, null, 0), [21], 'a hub of an older release says nothing of it');
  const goesOn = threadFrom([took(20, NOTE, 'system'), took(25, `${RESTART_NOTE.begins} go on.\n${RESTART_NOTE.ends}`, 'system'), stop(26, 'The login page is done.')] as never);
  assert.deepEqual(ids(goesOn, null, 0, 0), [26], 'also where a restart of her computer came between');
  const long = took(40, `${TASKS_NOTE.begins}\n${'- task 4: solved, 1 try\n'.repeat(PROMPT_CAP)}`.slice(0, PROMPT_CAP), 'system');
  assert.deepEqual(ids(threadFrom([long, stop(41, 'Twenty ended.')] as never), null, 0, 0), [41], 'and after a note too long to be kept whole');
  const newest = { id: 31, at: AT, text: 'A build failed.' }, work = new Set([21]);
  assert.deepEqual([askedToRead(items, newest, work, 0)?.id, askedToRead(items, newest, work, 22), askedToRead(items, newest, work, 11)?.id], [22, null, 22], 'not what nobody asked for, nor what is of ended work');
  const spoke = threadFrom([took(10, 'is it green?', 'human'), stop(11, 'All green.'), took(12, 'thanks', 'human')] as never);
  assert.deepEqual([askedToRead(spoke, null, work, 0)?.id, askedToRead(spoke, { id: 11, at: AT, text: 'All green.' }, work, 0)?.id, askedToRead(spoke, null, work, 11)], [11, 11, null], 'what the owner said since is no sign that they saw it');
  const one = (id: number, ofWork: boolean) => ({ id, at: 0, text: String(id), work: ofWork });
  assert.deepEqual([[one(1, true), one(2, false)], one(3, false)].flat().reduce<ReturnType<typeof withSaid>>((all, x) => withSaid(all, x), []).map((x) => x.id), [1, 3], 'an answer takes the place of the one before it alone');
  assert.deepEqual(withSaid([one(4, false)], one(3, true)).map((x) => x.id), [3, 4], 'the oldest first');
  assert.deepEqual([1, 2, 3, 4, 7, 8].map((n) => Object.values(roomOver(n, false))), [[1, 7], [2, 3], [3, 2], [4, 1], [7, 1], [6, 1]], 'seven lines in all');
  assert.deepEqual([1, 2, 3, 5].map((n) => Object.values(roomOver(n, true))), [[1, 3], [2, 1], [3, 1], [2, 1]], 'three in a low window');
  const sight = (...some: number[]) => (id: number) => some.includes(id), of = (...some: number[]) => new Set(some);
  assert.deepEqual([seenUpTo([5, 21, 31], of(5, 21), sight(5, 21, 31)), seenUpTo([5, 21, 31], of(5, 21), sight(5, 31)), seenUpTo([5, 21, 31], of(5, 21), sight(31)), seenUpTo([5, 21, 31], of(5, 21), sight(5, 21))], [31, 5, 0, 21]);
  assert.equal(seenUpTo([5, 21, 31], of(5, 21), sight(5, 21, 31), 25), 21, 'no further than the hub has said what of ended work there is');
});

test('A-25 AC-8: something is in sight as soon as half a line of it is, and its words to their end only where that end is', () => {
  const box = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, height, bottom: top + height }) }) as unknown as Element, view = [box(100, 300), box(0, 390)];
  const all = [box(100, 20), box(0, 390), box(375, 40), box(70, 35), box(382, 90), box(0, 0), box(200, 0)];
  assert.deepEqual(all.map((e) => inView(e, view)), [true, true, true, false, false, false, false], 'nothing the stylesheet does not draw');
  assert.deepEqual(all.map((e) => toItsEnd(e, view)), [true, true, false, false, false, false, false]);
});

test('A-25 AC-6: as Fleet is opened on a phone her unread sentence about ended work stands over her line, two of them each on its own, the oldest first, with one × for both; and once', async () => {
  holds([60, 'The login page is done.'], [said(60, 'The **login page** is done.')]);
  seen.is(40);
  location.hash = '#/';
  const p = await open({ alone: true });
  await wait(50);
  assert.deepEqual([over(p), p.props('lys-said').className, seen.now()], ['The login page is done.', 'lys-said', 60], 'it needs nothing of her conversation');
  await press(p, 'Open the conversation');
  assert.equal(location.hash, '#/lysica');
  await p.close();

  fresh();
  holds([70, 'The tests of the shop did not pass.'], [said(60, 'The login page is done.'), said(70, 'The tests of the shop did not pass: I look into it.')]);
  seen.is(40);
  const q = await open({ alone: true });
  await wait(50);
  assert.deepEqual([over(q), q.props('lys-said').className, seen.now()], ['The login page is done.The tests of the shop did not pass: I look into it.', 'lys-said several', 70]);
  await press(q, 'lys-said-close');
  assert.equal(over(q), null);
  await wait(3000);
  assert.equal(over(q), null, 'closed, neither comes back while the hub still gives it');
  await q.close();
});

test('A-25 AC-6: what the owner asked for and her words on ended work stand there together, and words of theirs begun after both answer both', async () => {
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  holds([60, 'The login page is done.'], [said(60, 'The login page is done.')], [took(38, 'is it green?', 'human'), stop(40, 'All green.'), took(59, NOTE, 'system'), stop(60, 'The login page is done.')]);
  seen.is(39);
  const p = await open({ alone: true });
  await wait(50);
  assert.deepEqual([over(p), seen.now()], ['All green.The login page is done.', 60]);
  // Her next answer takes the place of her last, and not of that.
  await takes(61, 'and the docs?', 'human');
  await says({ t: 'event', event: stop(62, 'The docs are stale.') });
  assert.equal(over(p), 'The login page is done.The docs are stale.');
  await wait(600);
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  await wait(50);
  assert.equal(over(p), null);
  await p.close();
});

test('A-25 AC-6: an answer that no page showed is there to be read also while she is at the owner\'s next order, which waited behind it, and after her answer to a note on outside events', async () => {
  const log = [took(38, 'is it green?', 'human'), stop(40, 'All green.'), took(41, OUTSIDE, 'system'), stop(42, 'Noted.'), took(43, 'and the docs?', 'human')];
  for (const events of [[...log.slice(0, 2), log[4]], log]) {
    fresh();
    const last = events.at(-2)!;
    holds([last.id, String((last.data as { lastMessage?: string }).lastMessage)], [], events);
    seen.is(30);
    const p = await open({ alone: true });
    await wait(50);
    assert.equal(over(p), 'All green.');
    await p.close();
  }
});

test('A-25 AC-6: a hub that restarts knows of her again only once her computer is back: until then nothing comes over the line of her open conversation, and after 20 s she is away', async () => {
  holds([60, 'The login page is done.'], [said(60, 'The login page is done.')], [took(59, NOTE, 'system'), stop(60, 'The login page is done.')]);
  seen.is(40);
  const p = await open({ alone: false });
  await lies(p);
  await wait(50);
  const greets = (online: boolean) => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online }], accounts: [], sessions: [her], events: [], suggestions: [], hub: null });
  await greets(false);
  await wait(19_000);
  assert.deepEqual([over(p), p.text('lys-thread')], [null, null]);
  await greets(true);
  await wait(1000);
  assert.deepEqual([over(p), p.text('lys-her')?.includes('The login page is done.')], [null, true]);
  await greets(false);
  await wait(21_000);
  assert.equal(over(p), 'The login page is done.');
  await p.close();
});

test('A-25 AC-6: of more than there is room for the rest is counted, is not taken for seen, and comes as these are closed', async () => {
  const all = [51, 52, 53, 54, 55, 56, 57, 58];
  holds([58, 'n58'], all.map((id) => said(id, `n${id}.`)));
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  // Two counts, of which the stylesheet draws one: under a question that needs the room two of these stand there (pane.css).
  assert.deepEqual([over(p), p.text('lys-said-more'), p.text('lys-said-few'), seen.now()], ['n51.n52.n53.n54.n55.n56.and 2 moreand 6 more', 'and 2 more', 'and 6 more', 56]);
  await press(p, 'lys-said-close');
  assert.deepEqual([over(p), seen.now()], ['n57.n58.', 58]);
  await p.close();
});

test('A-25 AC-6: where the strip is one line high only what is in sight there is seen, closed and answered, and the next comes after it', async () => {
  holds([60, 'The login page is done.'], [said(60, 'The login page is done.')]);
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  await p.lay('lys-said', { clientHeight: 20 });
  holds([70, 'The shop is done too.'], [said(70, 'The shop is done too.')]);
  await takes(69, NOTE, 'system');
  await says({ t: 'event', event: stop(70, 'The shop is done too.') });
  await wait(50);
  assert.deepEqual([over(p), seen.now()], ['The login page is done.The shop is done too.', 60]);
  await press(p, 'lys-said-close');
  assert.deepEqual([over(p), seen.now()], ['The shop is done too.', 70]);
  // Words begun after both are an answer to the one that was in sight.
  holds([80, 'The docs are done.'], [said(80, 'The docs are done.')]);
  hub.set('/api/sessions/l/prompt', () => ({ accepted: true }));
  await takes(79, NOTE, 'system');
  await says({ t: 'event', event: stop(80, 'The docs are done.') });
  await wait(600);
  assert.deepEqual([over(p), seen.now()], ['The shop is done too.The docs are done.', 70]);
  await p.fire('lys-input', 'onChange', { target: { value: 'go on' } });
  await p.tap('lys-send');
  await wait(50);
  assert.deepEqual([over(p), seen.now()], ['The docs are done.', 80]);
  await p.close();

  // On another tab of the open pane, and while she sleeps, it scrolls: what was scrolled to counts with the × at the latest.
  fresh();
  hub.set('/api/lysica', () => ({ ...status(null, [said(30, 'The login page is done.'), said(31, 'The shop is done too.')]), session: null, retired: ['l'], keeper: { state: 'asleep' } }));
  seen.is(20);
  const q = await open({ alone: false });
  await wait(4100);
  await q.lay('lys-said', { clientHeight: 20 });
  assert.equal(seen.now(), 20, 'nobody was at the page');
  // While she sleeps the pane scrolls as one, and they go with it: before what brings her back, and out of sight once that is scrolled past.
  const pane = (q.node('lys-said') as { parentElement: { children: Array<{ attributes: Record<string, string> }> } }).parentElement;
  assert.deepEqual(pane.children.slice(0, 2).map((e) => e.attributes['data-testid']), ['lys-said', 'lys-waking']);
  Object.assign(pane, { clientHeight: 100, scrollHeight: 1000, scrollTop: 500 });
  await happens('pointerdown');
  await wait(1000);
  assert.equal(seen.now(), 20, 'what is scrolled out of the pane is not in sight');
  Object.assign(pane, { scrollTop: 0 });
  await wait(1000);
  assert.deepEqual([over(q), seen.now()], ['The login page is done.The shop is done too.', 30]);
  await q.lay('lys-said', { scrollTop: 20 });
  await press(q, 'lys-said-close');
  assert.deepEqual([over(q), seen.now()], [null, 31]);
  await q.close();
});

test('A-25 AC-6: words cut over her line count as seen on no device until the owner closes them, answers or opens the conversation at them; × closes what stands there, whole or not', async () => {
  const long = 'The login page is done: it sends the password again, and tells who has none that they have none.';
  holds([70, 'The shop is done too.'], [said(60, long), said(70, 'The shop is done too.')]);
  cut.add(long);
  seen.is(40);
  const p = await open({ alone: true });
  await wait(1000);
  await happens('pointerdown');
  assert.deepEqual([over(p), p.props('lys-said').style, seen.now()], [`${long}The shop is done too.`, { '--lines': 3 }, 40], 'nor is it passed by for the one after it');
  await press(p, 'Open the conversation');
  await p.show(createElement(LysicaView, { alone: false }));
  await lies(p);
  await wait(1000);
  assert.deepEqual([over(p), seen.now()], [null, 70], 'whole in the conversation, both are');
  await p.close();

  fresh();
  holds([60, long], [said(60, long)]);
  cut.add(long);
  seen.is(40);
  const q = await open({ alone: true });
  await wait(1000);
  // As in a window as low as a phone on its side while words of the owner's stand in her line: 30 px of it.
  await q.lay('lys-said', { clientHeight: 12 });
  assert.equal(seen.now(), 40);
  await press(q, 'lys-said-close');
  assert.deepEqual([over(q), seen.now()], [null, 60]);
  await q.close();
});

test('A-25 AC-6: in the open conversation nothing stands over the line: what is unread stands in it, of an earlier session too, and stays there; on another tab and while she sleeps it does', async () => {
  holds([60, 'The login page is done.'], [said(30, 'Said by the Lysica before.'), said(60, 'The login page is done.')], [took(59, NOTE, 'system'), stop(60, 'The login page is done.')]);
  seen.is(20);
  const p = await open({ alone: false });
  await wait(50);
  assert.equal(over(p), null);
  assert.match(p.text('lys-her') ?? '', /^Said by the Lysica before\./);
  // The answers she waits for leave the conversation no room at all: nothing comes for that, and nothing goes.
  await lies(p, 0, 0);
  await wait(1000);
  assert.equal(over(p), null);
  await lies(p);
  await wait(1000);
  assert.deepEqual([over(p), seen.now()], [null, 20], 'nobody was at the page');
  await happens('wheel');
  assert.equal(seen.now(), 60);
  holds([60, 'The login page is done.'], []);
  await takes(68, NOTE, 'system');
  const asked = calls.filter((c) => c.path === '/api/lysica').length;
  await says({ t: 'event', event: { id: 69, at: AT, kind: 'task.told', sessionId: 'l', data: { tasks: [5] } } });
  await answered();
  await wait(1000);
  assert.equal(calls.filter((c) => c.path === '/api/lysica').length, asked + 1);
  assert.match(p.text('lys-thread') ?? '', /Said by the Lysica before\./, 'the hub gives it no more, and it goes from under nobody');
  // Another of her tabs has nothing of the conversation in sight.
  await p.tap('lys-tab-stickers');
  await says({ t: 'event', event: stop(70, 'The shop is done too.') });
  await wait(1000);
  assert.equal(over(p), 'The shop is done too.');
  await p.tap('lys-tab-chat');
  await wait(1000);
  assert.equal(over(p), null);
  await p.close();

  fresh();
  hub.set('/api/lysica', () => ({ ...status(null, [said(30, 'The login page is done.')]), session: null, retired: ['l'], keeper: { state: 'asleep' } }));
  seen.is(20);
  const q = await open({ alone: true });
  await wait(4100);
  assert.deepEqual([over(q), seen.now()], ['The login page is done.', 30]);
  await q.close();
});

test('A-25 AC-7: her answer to a note on outside events takes it away neither as it comes nor as Fleet is opened after it', async () => {
  holds(null, []);
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  await takes(59, NOTE, 'system');
  await says({ t: 'event', event: stop(60, 'The login page is done.') });
  await takes(64, OUTSIDE, 'system');
  await says({ t: 'event', event: stop(65, 'A build failed; I noted it.') });
  await wait(50);
  assert.equal(over(p), 'The login page is done.');
  await p.close();

  fresh();
  holds([65, 'A build failed; I noted it.'], [said(60, 'The login page is done.')], [took(59, NOTE, 'system'), stop(60, 'The login page is done.'), took(64, OUTSIDE, 'system'), stop(65, 'A build failed; I noted it.')]);
  seen.is(40);
  const q = await open({ alone: true });
  await wait(50);
  assert.deepEqual([over(q), seen.now()], ['The login page is done.', 60]);
  await q.close();
});

test('A-25 AC-8: in the open conversation a reply counts as seen only once its words are in sight there to their end, whatever the owner presses meanwhile', async () => {
  holds([60, 'Two workers.'], [], [took(59, 'how many?', 'human'), stop(60, 'Two workers.')]);
  seen.is(40);
  const p = await open({ alone: false });
  await wait(50);
  await lies(p, 1000);
  await wait(1000);
  await happens('keydown', { key: 'a' });
  assert.equal(seen.now(), 40, 'the reader is further down');
  await lies(p, 0, 15);
  await wait(1000);
  assert.equal(seen.now(), 40, 'it begins there, and goes on under the view');
  await lies(p, 0);
  await wait(1000);
  assert.equal(seen.now(), 60);
  await p.close();

  // A page of another session, or a dialog, lies over it: what is typed there is no word on this.
  for (const over of [{ covered: true }, { behind: true }]) {
    fresh();
    holds([60, 'Two workers.'], [], [took(59, 'how many?', 'human'), stop(60, 'Two workers.')]);
    seen.is(40);
    const q = await open({ alone: false, ...over });
    await lies(q);
    await wait(1000);
    await happens('keydown', { key: 'a' });
    assert.equal(seen.now(), 40);
    await q.show(createElement(LysicaView, { alone: false }));
    await happens('keydown', { key: 'Escape' });
    assert.equal(seen.now(), 60);
    await q.close();
  }
});

test('A-25 AC-8: a page that comes back asks what another device showed meanwhile, before it lays anything over the line or takes it for seen', async () => {
  holds([60, 'The login page is done.'], [said(60, 'The login page is done.')]);
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  await looked(false);
  holds([65, 'A build failed; I noted it.'], []);
  await takes(64, OUTSIDE, 'system');
  await says({ t: 'event', event: stop(65, 'A build failed; I noted it.') });
  await wait(50);
  assert.equal(seen.now(), 60);
  await takes(69, NOTE, 'system');
  await says({ t: 'event', event: stop(70, 'The shop is done.') });
  await takes(71, 'and the docs?', 'human');
  await says({ t: 'event', event: stop(72, 'The docs are stale.') });
  assert.deepEqual([over(p), seen.now()], ['The login page is done.', 60], 'what came while nobody looked waits');
  // The desk showed 70, not 72.
  let tells = () => undefined as void;
  hub.set('/api/state', () => new Promise((yes) => { tells = () => yes({ values: { 'lysica.seen': 70 } }); }));
  holds([72, 'The docs are stale.'], []);
  await looked(true);
  await answered();
  assert.deepEqual([over(p), seen.now()], ['The login page is done.', 60], 'nor before the hub has answered');
  tells();
  await answered();
  assert.deepEqual([over(p), seen.now()], ['The login page is done.The docs are stale.', 72]);
  await p.close();

  // No answer of the hub's: it is asked again.
  fresh();
  holds([60, 'The login page is done.'], [said(60, 'The login page is done.')]);
  seen.is(40);
  await looked(false);
  const q = await open({ alone: true });
  hub.set('/api/state', () => { throw new TypeError('Failed to fetch'); });
  await looked(true);
  await answered();
  assert.deepEqual([over(q), seen.now()], [null, 40]);
  hub.set('/api/state', () => ({ values: { 'lysica.seen': 40 } }));
  await wait(5000);
  await answered();
  assert.deepEqual([over(q), seen.now()], ['The login page is done.', 60]);
  await q.close();
});

test('A-25 AC-8: nothing counts as seen before the hub has said what of ended work is still to be seen, nor while a page or a dialog lies over her line', async () => {
  // Two answers came at once: the newest is to a note on outside events, and the hub's word on the one before it is on its way.
  let answer = (_: object) => undefined as void;
  const log = [took(38, OUTSIDE, 'system'), stop(60, 'Noted.')];
  hub.set('/api/sessions/l/events', () => ({ events: log }));
  hub.set('/api/lysica', () => new Promise((yes) => { answer = yes; }));
  seen.is(20);
  const p = await open({ alone: true });
  await wait(50);
  assert.equal(seen.now(), 20);
  answer({ session: her, retired: [], keeper: { state: 'awake' }, lastReply: { id: 60, at: AT, text: 'Noted.' }, endedWork: [said(30, 'Said by the Lysica before.')] });
  await wait(50);
  assert.deepEqual([over(p), seen.now()], ['Said by the Lysica before.', 30]);
  await p.close();

  for (const lies of [{ covered: true }, { behind: true }]) {
    fresh();
    holds([60, 'The login page is done.'], [said(60, 'The login page is done.')]);
    seen.is(40);
    const q = await open({ alone: true, ...lies });
    await wait(50);
    assert.deepEqual([over(q), seen.now()], [null, 40], 'something lies over it');
    await q.show(createElement(LysicaView, { alone: true }));
    assert.equal(over(q), 'The login page is done.');
    await q.close();
  }
});

test('A-25 AC-8: a newer sentence takes no older one along that the hub has yet to tell of: her conversation is here first, the hub fails once, or a connection that is back brings only the newer', async () => {
  const older = said(55, 'The login page is done.'), newer = said(60, 'The shop is done too.'), log = [took(59, NOTE, 'system'), stop(60, newer.text)];
  // Her conversation is here, and what she said before it the hub tells only as it is asked again.
  holds([60, newer.text], [older, newer], log);
  let fails = 1;
  hub.set('/api/lysica', () => { if (fails-- > 0) throw refusal('busy', 500); return status([60, newer.text], [older, newer]); });
  seen.is(40);
  const p = await open({ alone: true });
  await wait(1000);
  assert.deepEqual([over(p), seen.now()], [newer.text, 40], 'it is shown, and stays unseen');
  await wait(5000);
  await answered();
  assert.deepEqual([over(p), seen.now()], [`${older.text}${newer.text}`, 60]);
  await p.close();

  // The greeting of a connection that is back holds the newer one alone, and the hub has not said the rest.
  fresh();
  holds([40, 'All green.'], [], [took(38, 'is it green?', 'human'), stop(40, 'All green.')]);
  seen.is(40);
  const q = await open({ alone: true });
  await wait(1000);
  let tells = () => undefined as void;
  hub.set('/api/lysica', () => new Promise((yes) => { tells = () => yes(status([60, newer.text], [older, newer])); }));
  await fleet(log);
  await wait(1000);
  assert.deepEqual([over(q), seen.now()], [newer.text, 40]);
  tells();
  await answered();
  assert.deepEqual([over(q), seen.now()], [`${older.text}${newer.text}`, 60]);
  await q.close();
});

test('A-25 AC-8: what another device showed is not shown again by a page that opened before the hub could say so, nor by one whose own word on it is an older one', async () => {
  const log = [took(59, NOTE, 'system'), stop(60, 'The login page is done.')];
  // The hub's word on what was seen comes too late for the page's first drawing; that it holds nothing unseen does not.
  holds([60, 'The login page is done.'], [], log);
  hub.set('/api/state', () => { throw new TypeError('Failed to fetch'); });
  seen.is(40);
  const p = await open({ alone: true });
  await wait(1000);
  assert.deepEqual([over(p), seen.now()], [null, 40]);
  hub.set('/api/state', () => ({ values: { 'lysica.seen': 60 } }));
  await wait(5000);
  await answered();
  assert.deepEqual([over(p), seen.now()], [null, 60]);
  await p.close();

  // This browser never got its own, older one to the hub: the hub's is the later.
  fresh();
  holds([60, 'The login page is done.'], [], log);
  hub.set('/api/state', () => ({ values: { 'lysica.seen': 60 } }));
  seen.is(40);
  localStorage.setItem('fleet.unsent', '["lysica.seen"]');
  const q = await open({ alone: true });
  await wait(1000);
  assert.deepEqual([over(q), seen.now(), calls.filter((c) => c.path.startsWith('/api/state/')).length], [null, 60, 0]);
  await q.close();
});
