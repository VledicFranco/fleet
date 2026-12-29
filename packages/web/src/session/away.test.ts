// Who looked away while Claude wrote, and comes back (UX.md, «What comes never takes away what is being read»): behind the session's browser, in another tab or app, with the phone locked, or with the
// link to the hub cut. One rule for all of these: at the foot they come back to the first line of an answer that was finished meanwhile, and further up they are where they read, with «New».
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { FleetEvent, Words } from '@fleet/protocol';
import { sendPrompt, wsManager } from '../data/index.ts';
import { answered, draw, hub, hubSocket, newPage, seen, wait, type Drawn } from '../page.testkit.ts';
import { Chat, useTalk } from './Chat.tsx';
import { box, event, goes, laid, minute, scrolled, scrolls, stands, words, writing } from './chat.testkit.ts';
import { fleet, session } from './lost.testkit.ts';

let socket: ReturnType<typeof hubSocket>, log: FleetEvent[];
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); });
afterEach(() => wsManager.stop());

/** Another page, in the same test. */
const renew = () => { wsManager.stop(); newPage(); socket = hubSocket(); wsManager.start(); };

const BUSY = session({ state: 'busy' });
/** The conversation as its page has it, with its browser over it or not. */
const Page = ({ covered }: { covered: boolean }) => createElement(Chat, { s: BUSY, online: true, talk: useTalk(BUSY, true), drawn: !covered, onAsked: () => undefined });
const page = (covered = false) => createElement(Page, { covered });
const pong = () => socket.says({ t: 'pong' });

const FIRST = [event(1, 'hook.UserPromptSubmit', { prompt: 'go' }), event(2, 'hook.Stop', { lastMessage: writing('the last one', 12) }), event(3, 'hook.UserPromptSubmit', { prompt: 'on' })];
const says = (m: Words, from = 0) => socket.says({ t: 'words', said: [{ sessionId: 's', said: [{ ...m, from, text: m.text.slice(from) }] }] });
/** The hub has it, and tells the page where that can hear. */
const happened = async (e: FleetEvent, tell = true) => { log.push(e); if (tell) await socket.says({ t: 'event', event: e }); };
const ends = (id: number, words: string, m = 'm', at = 20) => event(id, 'hook.Stop', { lastMessage: words, said: { id: m, at: minute(at) } });
const BEGUN = writing('it begins', 6), DONE = writing('it begins', 24), MORE = writing('it begins', 36);

async function open(first = FIRST, high = 100): Promise<Drawn> {
  log = [...first];
  hub.set('/api/sessions/s/events', () => ({ events: [...log] }));
  await socket.opens(fleet(BUSY, []));
  await pong();
  const p = await draw(page());
  await answered();
  await p.lay('chat', scrolls(high));
  await wait(1000);
  return p;
}
const end = (p: Drawn) => box(p).scrollHeight - box(p).clientHeight;
/** A row of steps between two answers, closed as it is first, and a press that opens it, without a finger as a screen reader's is. */
const ROW = [event(1, 'hook.UserPromptSubmit', { prompt: 'go' }), event(2, 'hook.MessageDisplay', { id: 'a', at: minute(2), text: writing('I look', 3) }), event(3, 'hook.PreToolUse', { tool: 'Read', input: 'a' }), event(4, 'hook.Stop', { lastMessage: 'the last one' })];
const row = (p: Drawn) => p.down('chat-steps') - p.down('chat') - box(p).scrollTop;
const opens = async (p: Drawn) => { await p.fire('chat', 'onClick', { target: (p.node('chat-steps') as { children: unknown[] }).children[0] }); await p.lay('chat-steps', { clientHeight: 400 }); };
/** At its end, with that row in sight. */
const withRow = async (): Promise<Drawn> => { const p = await open(ROW, 300); await p.lay('chat-steps', { clientHeight: 20 }); await goes(p, end(p)); return p; };
/** They are at its first line: it stands at the top of the view, under the line that says when. */
const atFirst = (p: Drawn, words: string) => { const y = stands(p, words); return y >= 0 && y < 60; };

/** Each way to look away, and to come back. */
const WAYS: Record<string, { hears: boolean; leaves(p: Drawn): Promise<void>; returns(p: Drawn): Promise<void> }> = {
  'behind its browser': { hears: true, leaves: async (p) => { await p.show(page(true)); await p.lay('chat', { scrollTop: 0 } as never, false); /* as a box that is not drawn */ }, returns: (p) => p.show(page(false)) },
  'in another app': { hears: true, leaves: () => seen(false), returns: async () => { await seen(true); await pong(); } },
  'with the link cut': { hears: false, leaves: () => socket.gone(), returns: async () => { await wait(1100); await socket.opens(fleet(BUSY, [])); await pong(); await answered(); } },
  'on a locked phone, whose link dies': { hears: false, leaves: async () => { await seen(false); await socket.gone(); }, returns: async () => { await wait(1100); await seen(true); await socket.opens(fleet(BUSY, [])); await pong(); await answered(); } },
};

test('at the foot: an answer that was finished meanwhile is read from its first line, whether they had seen it begin or not, and nothing is new; one that is still written is at its end, and followed', async () => {
  for (const [way, { hears, leaves, returns }] of Object.entries(WAYS)) for (const begun of [false, true]) {
    const p = await open(), what = `${way}, ${begun ? 'begun before' : 'begun meanwhile'}`;
    await goes(p, end(p));
    if (begun) { await says(words('m', 20, BEGUN)); await laid(p); await scrolled(p); assert.equal(box(p).scrollTop, end(p), what); }
    await leaves(p);
    if (hears) { await says(words('m', 20, BEGUN)); await says(words('m', 20, DONE), BEGUN.length); await laid(p); }
    await happened(ends(40, DONE), hears);
    await laid(p);
    await returns(p);
    assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null], what);
    await p.close();

    if (!hears) { renew(); continue; }
    const q = await open();
    await goes(q, end(q));
    if (begun) { await says(words('m', 20, BEGUN)); await laid(q); await scrolled(q); }
    await leaves(q);
    await says(words('m', 20, DONE));
    await laid(q);
    await returns(q);
    assert.deepEqual([box(q).scrollTop, q.text('chat-new')], [end(q), null], `${what}, still written`);
    const more = writing('it begins', 30);
    await says(words('m', 20, more), DONE.length);
    await laid(q);
    assert.equal(box(q).scrollTop, end(q), `${what}, followed`);
    await q.close();
    renew();
  }
});

test('further up: they are where they read, also with more above it by then, and «New» leads to the first line of what they never saw, or to the end of what they had begun to read', async () => {
  for (const [way, { hears, leaves, returns }] of Object.entries(WAYS)) for (const begun of [false, true]) for (const above of [false, true]) {
    const p = await open(), what = `${way}, ${begun ? 'begun before' : 'begun meanwhile'}${above ? ', more above' : ''}`, line = begun ? 'it begins' : 'the last one';
    if (begun) { await says(words('m', 20, DONE)); await laid(p); }
    await goes(p, box(p).scrollTop + stands(p, line) + 60);
    await leaves(p);
    if (hears && !begun) await says(words('m', 20, DONE));
    // A sentence from before all they read comes only now.
    if (above) await happened(event(1.5, 'hook.MessageDisplay', { id: 'early', at: minute(1.5), text: 'I look.' }), hears);
    await happened(ends(40, begun ? MORE : DONE), hears);
    await laid(p);
    await returns(p);
    assert.deepEqual([stands(p, line), p.text('chat-new') !== null], [-60, true], what);
    if (!above) { await p.tap('chat-new'); await scrolled(p); assert.deepEqual([begun ? box(p).scrollTop === end(p) : atFirst(p, 'it begins'), p.text('chat-new')], [true, null], what); }
    await p.close();
    renew();
  }
});

test('a short last answer the page took them to, by «New» or as it came, is its end: they come back to the first line of what was finished meanwhile, or to the end of what is still written, and follow it', async () => {
  for (const [way, { hears, leaves, returns }] of Object.entries(WAYS)) for (const from of ['further up', 'the foot']) for (const over of hears ? [true, false] : [true]) {
    const p = await open(FIRST, 300), what = `${way}, from ${from}, ${over ? 'finished' : 'still written'}`;
    await goes(p, from === 'the foot' ? end(p) : 40);
    await happened(event(4, 'hook.Stop', { lastMessage: 'a short one' }));
    await laid(p);
    if (from !== 'the foot') await p.tap('chat-new');
    await scrolled(p);
    await wait(1000);
    assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [end(p), null], what);
    await leaves(p);
    await happened(event(5, 'hook.UserPromptSubmit', { prompt: 'and on' }), hears);
    if (hears) { await says(words('m', 20, DONE)); await laid(p); }
    if (over) await happened(ends(40, DONE), hears);
    await laid(p);
    await returns(p);
    assert.deepEqual([over ? atFirst(p, 'it begins') : box(p).scrollTop === end(p), p.text('chat-new')], [true, null], what);
    if (!over) { await says(words('m', 20, MORE), DONE.length); await laid(p); assert.equal(box(p).scrollTop, end(p), `${what}, followed`); }
    await p.close();
    renew();
  }
});

test('two answers were finished meanwhile: they come back to the first, and «New» leads to the other', async () => {
  for (const [way, { hears, leaves, returns }] of Object.entries(WAYS)) {
    const p = await open();
    await goes(p, end(p));
    await leaves(p);
    for (const e of [ends(40, DONE), event(41, 'hook.UserPromptSubmit', { prompt: 'and on' }), event(50, 'hook.Stop', { lastMessage: writing('the next', 24) })]) await happened(e, hears);
    await returns(p);
    assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new') !== null], [true, true], way);
    await p.tap('chat-new');
    assert.ok(atFirst(p, 'the next'), way);
    await p.close();
    renew();
  }
});

test('nothing was said yet as they looked away: they come back to the first line of the first answer that was finished meanwhile, whatever was asked or answered after it, with «New» to the next', async () => {
  const ONE = [event(39, 'hook.UserPromptSubmit', { prompt: 'go' }), ends(40, DONE)], ON = event(41, 'hook.UserPromptSubmit', { prompt: 'and on' }), TWO = [...ONE, ON, event(50, 'hook.Stop', { lastMessage: writing('the next', 24) })];
  for (const [way, { hears, leaves, returns }] of Object.entries(WAYS)) for (const [came, next] of [[ONE, false], [[...ONE, ON], false], [TWO, true], [[...TWO, event(51, 'hook.UserPromptSubmit', { prompt: 'more' })], true]] as const) {
    const p = await open([]), what = `${way}, ${came.length}`;
    await leaves(p);
    for (const e of came) await happened(e, hears);
    await returns(p);
    assert.ok(atFirst(p, 'it begins'), what);
    if (next) { await p.tap('chat-new'); assert.ok(atFirst(p, 'the next'), what); }
    await p.close();
    renew();
  }
});

test('a link that is cut takes nobody\'s page away: what they go to meanwhile, or «New» takes them to, is where they are once it is back, and a row they open they read on', async () => {
  const { leaves, returns } = WAYS['with the link cut'];
  // From the foot up, and from further up to the foot.
  for (const [from, to, is] of [['end', 40, 40], [40, 'end', 'first']] as const) {
    const p = await open(), at = (x: number | string) => (x === 'end' ? end(p) : Number(x));
    await goes(p, at(from));
    await leaves(p);
    await goes(p, at(to));
    await happened(ends(40, DONE), false);
    await returns(p);
    if (is === 'first') assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null]); else assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [is, true]);
    await p.close();
    renew();
  }
  const n = await open();
  await goes(n, 40);
  await happened(ends(40, DONE));
  await leaves(n);
  await n.tap('chat-new');
  await scrolled(n);
  await returns(n);
  assert.deepEqual([atFirst(n, 'it begins'), n.text('chat-new')], [true, null]);
  await n.close();
  renew();
  const q = await open();
  await goes(q, end(q));
  await leaves(q);
  const top = box(q).scrollTop;
  await q.fire('chat', 'onClick', { target: { closest: () => ({}) } });
  await happened(ends(40, DONE), false);
  await returns(q);
  assert.deepEqual([box(q).scrollTop, q.text('chat-new') !== null], [top, true]);
  await q.close();
});

test('the link is cut, and they go elsewhere and open the browser over it: uncovered once all is here, they are where they had gone', async () => {
  const cut = WAYS['with the link cut'], p = await open();
  await goes(p, end(p));
  await cut.leaves(p);
  await goes(p, 40);
  await p.show(page(true));
  // (Not drawn, a box says 0.)
  await p.lay('chat', { scrollTop: 0 } as never, false);
  await happened(event(30, 'hook.PreToolUse', { tool: 'Read', input: 'a' }), false);
  await happened(ends(40, DONE), false);
  await cut.returns(p);
  await p.show(page(false));
  assert.deepEqual([box(p).scrollTop, p.text('chat-new') !== null], [40, true]);
  await p.close();
});

test('the link is cut, and what they write, or what says that it is cut, takes room from the conversation: who is at its end, or a little over it, still is, also where that room is given back only as the link is', async () => {
  const cut = WAYS['with the link cut'];
  for (const over of [0, 60]) for (const told of [true, false]) {
    const p = await open(), top = end(p) - over;
    await goes(p, top);
    await cut.leaves(p);
    await p.lay('chat', { clientHeight: 60 });
    assert.equal(box(p).scrollTop, end(p) - over);
    await p.lay('chat', { clientHeight: 100 }, told);
    await cut.returns(p);
    await laid(p);
    assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [top, null], `${over}, ${told}`);
    await p.close();
    renew();
  }
});

test('what they send behind the browser, or while what came as the link was cut is still asked for, takes them to the end; the answer to it is what they come back to', async () => {
  for (const cut of [false, true]) for (const answers of [false, true]) {
    const p = await open(), what = `${cut ? 'as the link is back' : 'behind its browser'}, ${answers ? 'answered' : 'not yet'}`;
    let comes = (): void => undefined, taken = comes;
    await goes(p, 40);
    if (cut) {
      await socket.gone();
      hub.set('/api/sessions/s/events', () => new Promise((done) => { comes = () => done({ events: [...log] }); }));
      await wait(1100);
      await socket.opens(fleet(BUSY, []));
      await pong();
    } else await p.show(page(true));
    hub.set('/api/sessions/s/prompt', (body) => new Promise((done) => { taken = () => done({ accepted: true, mark: body.mark }); }));
    await act(async () => { void sendPrompt('s', 's', 'go on').catch(() => undefined); });
    if (cut) assert.equal(box(p).scrollTop, end(p), `${what}, at once`);
    await act(async () => taken());
    await happened(event(30, 'hook.UserPromptSubmit', { prompt: writing('go on', 12) }));
    if (answers) await happened(ends(40, DONE, 'm', 35));
    if (cut) { await act(async () => comes()); await answered(); } else await p.show(page(false));
    assert.deepEqual([answers ? atFirst(p, 'it begins') : box(p).scrollTop === end(p), p.text('chat-new')], [true, null], what);
    await p.close();
    renew();
  }
});

test('a page that was opened out of sight is read from the newest answer that is there as it is first looked at', async () => {
  log = [...FIRST];
  hub.set('/api/sessions/s/events', () => ({ events: [...log] }));
  await seen(false);
  await socket.opens(fleet(BUSY, []));
  await pong();
  const p = await draw(page());
  await answered();
  await p.lay('chat', scrolls(100));
  await happened(ends(40, DONE));
  await seen(true);
  await pong();
  assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null]);
  await p.close();
});

test('its browser is taken away while the link is cut: they see at once what there is, and what comes with the link is for when that is back', async () => {
  const cut = WAYS['with the link cut'], p = await open();
  await goes(p, end(p));
  await p.show(page(true));
  await happened(ends(40, DONE));
  await cut.leaves(p);
  await p.show(page(false));
  assert.ok(atFirst(p, 'it begins'));
  await goes(p, end(p));
  await happened(event(50, 'hook.UserPromptSubmit', { prompt: 'and on' }), false);
  await happened(event(60, 'hook.Stop', { lastMessage: writing('the next', 24) }), false);
  await cut.returns(p);
  assert.deepEqual([atFirst(p, 'the next'), p.text('chat-new')], [true, null]);
  await p.close();
});

test('more is written, and before the page has drawn what that made of «New» the line has another number: the page still stands, with «New»', async () => {
  const p = await open();
  await goes(p, 0);
  await says(words('m', 20, BEGUN));
  await laid(p);
  assert.notEqual(p.text('chat-new'), null, 'it leads to it');
  await says(words('m', 20, DONE), BEGUN.length);
  // (After an event of any session React works out what a growth told only as it draws again, and the next event can come before that.)
  await happened({ ...event(30, 'session.state', {}), sessionId: 'another' });
  await act(async () => { await laid(p); await happened(event(31, 'hook.PreToolUse', { tool: 'Read', input: 'a' }, 10)); });
  assert.deepEqual([p.text('chat') !== null, box(p).scrollTop, p.text('chat-new') !== null], [true, 0, true]);
  await p.close();
});

test('a row they open while the link is cut, or before the hub was heard again, stays under their finger as all is back, whether anything came or not', async () => {
  const cut = WAYS['with the link cut'], locked = WAYS['on a locked phone, whose link dies'];
  for (const [what, leaves, returns] of [['cut', cut.leaves, cut.returns], ['unlocked', async (p: Drawn) => { await locked.leaves(p); await seen(true); }, cut.returns]] as const) for (const came of [false, true]) {
    const p = await withRow();
    await leaves(p);
    const y = row(p);
    assert.ok(y > 0 && y < 300, 'the row is in sight');
    await opens(p);
    assert.equal(row(p), y);
    if (came) await happened(ends(40, DONE), false);
    await returns(p);
    assert.deepEqual([row(p), p.text('chat-new') !== null], [y, came], `${what}, ${came ? 'more came' : 'nothing came'}`);
    await p.close();
    renew();
  }
});

test('a scroll the browser tells of that is none of theirs, once they touched the conversation before all is here again, takes nobody from its end: they are at the first line of what was finished meanwhile', async () => {
  // As the hub is heard again an answer is drawn, and only then what else came; the page puts the scroll back there, or a line comes in above, and the browser tells of that a frame later.
  for (const early of [false, true]) {
    const p = await open(), above = event(1.5, 'hook.MessageDisplay', { id: 'early', at: minute(1.5), text: 'I look.' });
    await goes(p, end(p));
    await WAYS['with the link cut'].leaves(p);
    await p.fire('chat', 'onPointerDown');
    await p.fire('chat', 'onClick', { target: box(p).all().find((n) => n.textContent === 'line 11') });
    await happened(ends(40, DONE), false);
    if (early) await happened(above, false);
    let comes = (): void => undefined;
    hub.set('/api/sessions/s/events', () => new Promise((done) => { comes = () => done({ events: [...log] }); }));
    await wait(1100);
    await socket.opens(fleet(BUSY, early ? [above, ends(40, DONE)] : [ends(40, DONE)]));
    await pong();
    assert.ok(stands(p, 'it begins') > 0, 'it is drawn');
    await scrolled(p);
    await act(async () => comes());
    await answered();
    assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null], early ? 'more above' : 'below alone');
    await p.close();
    renew();
  }
});

test('a glance away in which nothing came moves nobody, also who stands a little over the end; what comes after it is followed', async () => {
  for (const [way, { leaves, returns }] of Object.entries(WAYS)) for (const over of [0, 60]) {
    const p = await open(FIRST, 300), top = end(p) - over;
    await goes(p, top);
    await leaves(p);
    await returns(p);
    assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [top, null], `${way}, ${over} over the end`);
    await says(words('m', 20, 'I look.'));
    await laid(p);
    assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [end(p), null], `${way}, ${over} over the end, followed`);
    await p.close();
    renew();
  }
});

test('the link is cut, and they open a row and go on to a little over the end: back with nothing new, they are there', async () => {
  const cut = WAYS['with the link cut'], p = await withRow();
  await cut.leaves(p);
  await opens(p);
  const top = end(p) - 60;
  await goes(p, top);
  await cut.returns(p);
  assert.deepEqual([box(p).scrollTop, p.text('chat-new')], [top, null]);
  await p.close();
});

test('the link is cut, and they open a row, go on to the end and close it, which takes the view along: they are at the end, and come back to the first line of what was finished meanwhile', async () => {
  const cut = WAYS['with the link cut'], p = await withRow();
  await cut.leaves(p);
  await opens(p);
  await goes(p, end(p));
  await p.fire('chat', 'onClick', { target: (p.node('chat-steps') as { children: unknown[] }).children[0] });
  await p.lay('chat-steps', { clientHeight: 20 });
  await scrolled(p);
  assert.equal(box(p).scrollTop, end(p));
  await happened(ends(40, DONE), false);
  await cut.returns(p);
  assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null]);
  await p.close();
});

test('its browser is taken away while the link is cut, over an answer they saw begin: once that is there as the link is back, they are at its first line', async () => {
  const cut = WAYS['with the link cut'], p = await open();
  await goes(p, end(p));
  await says(words('m', 20, BEGUN));
  await laid(p);
  await scrolled(p);
  await cut.leaves(p);
  for (const covered of [true, false]) await p.show(page(covered));
  assert.equal(box(p).scrollTop, end(p));
  await happened(ends(40, DONE), false);
  await cut.returns(p);
  assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null]);
  await p.close();
});

test('a page that slept hears what was held for it only once it is seen again: they are at the first line of the answer that was finished meanwhile', async () => {
  const p = await open();
  await goes(p, end(p));
  await says(words('m', 20, BEGUN));
  await laid(p);
  await scrolled(p);
  await seen(false);
  await seen(true);
  await says(words('m', 20, DONE), BEGUN.length);
  await laid(p);
  await happened(ends(40, DONE));
  await pong();
  assert.deepEqual([atFirst(p, 'it begins'), p.text('chat-new')], [true, null]);
  await p.close();
});
