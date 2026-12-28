// As a part of what Claude writes is done, its line stays the one that is read: the very same thing on the page. A new one in its place throws whoever reads there up in WebKit, the engine
// of every iPhone (it lays a container of its own out empty first, and cuts the scroll to that height), and what was marked in it, or moved sideways, is lost in every engine. Our browser
// tests run in Chromium alone, which shows none of the first: so what causes it is held here. And who hears the page is told each part once, whole, when it is done.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, Words } from '@fleet/protocol';
import { draw, newPage, wait, type Drawn } from '../page.testkit.ts';
import { event, minute, of, words } from './chat.testkit.ts';
import { turnsFrom, withWhole } from './turns.ts';

beforeEach(() => newPage());

const ASKED = event(1, 'hook.UserPromptSubmit', { prompt: 'go' }), TEXT = 'It **looks**.\n\nThen it says why.\n\n';
const talk = (events: FleetEvent[], said: Words[] = [], lastMessage: string | null = null, load: 'loaded' | 'loading' = 'loaded') => of(withWhole(turnsFrom([ASKED, ...events], '', said), { lastMessage }, said), true, load);
const stop = (text: string, id = 'm') => event(40, 'hook.Stop', { lastMessage: text, said: { id, at: minute(20) } });
const kept = (text: string, more: object = {}) => event(30, 'hook.MessageDisplay', { id: 'm', at: minute(20), text, ...more });

/** The words' own element and each part in it. */
const drawn = (p: Drawn, line: 'chat-says' | 'chat-answer') => { const rich = (p.node(line) as { querySelector(what: string): { children: unknown[] } }).querySelector('.rich'); return [rich, ...rich.children]; };
const heard = (p: Drawn) => [p.text('chat-heard'), p.props('chat-heard')['aria-live']];

test('what is read stays the very same on the page as it is done: as the answer, as a sentence before a step, where it was stopped, and once that is filed', async () => {
  const live = words('m', 20, TEXT), step = event(21, 'hook.PreToolUse', { tool: 'Read', input: 'a' });
  for (const [how, line, then] of [
    ['the answer', 'chat-answer', [talk([stop(TEXT.trim())], [live]), talk([stop(TEXT.trim())], [live], TEXT.trim())]],
    ['a step follows', 'chat-says', [talk([step], [live]), talk([step, kept(TEXT)])]],
    ['stopped, and filed at the next prompt', 'chat-says', [talk([], [{ ...live, stopped: true }]), talk([kept(TEXT, { stopped: true }), event(31, 'hook.UserPromptSubmit', { prompt: 'on' })])]],
  ] as const) {
    const p = await draw(talk([], [live])), was = drawn(p, 'chat-says');
    assert.equal(was.length, 3);
    for (const [i, view] of then.entries()) {
      await p.show(view);
      const is = drawn(p, line);
      assert.deepEqual(was.map((x, k) => x === is[k]), [true, true, true], `${how}, ${i}`);
    }
    await p.close();
  }
});

test('who hears the page is told nothing while it is written, and each part once, whole, when it is done, with what is missing of it; not again as more is known of it, but for what is longer then', async () => {
  const live = words('m', 20, TEXT), p = await draw(talk([], [live]));
  assert.deepEqual([heard(p), p.props('chat-says')['aria-live']], [['', 'polite'], 'off']);
  await p.show(talk([stop(TEXT.trim())], [live]));
  assert.deepEqual([heard(p)[0], p.props('chat-answer')['aria-live']], ['It looks.\nThen it says why.', 'off'], 'its line says nothing by itself');
  await p.show(talk([stop(TEXT.trim())], [live], TEXT.trim()));
  assert.equal(heard(p)[0], 'It looks.\nThen it says why.');
  await wait(10_000);
  assert.equal(heard(p)[0], '', 'and it does not stand there a second time for who reads on');
  await p.close();

  // Longer than what is shown live: the rest of it, as that is here.
  const half = 'x '.repeat(8000), all = `${half}and the end`, q = await draw(talk([], [words('m', 20, half, { cut: true })]));
  await q.show(talk([stop(all.slice(0, 4000))], [words('m', 20, half, { cut: true })]));
  assert.match(q.text('chat-heard')!, /^x x .* x\n… it goes on\. Fleet keeps the first 16,000 characters of an answer\.$/s);
  await wait(10_000);
  await q.show(talk([stop(all.slice(0, 4000))], [words('m', 20, half, { cut: true })], all));
  assert.equal(q.text('chat-heard'), 'and the end');
  await wait(10_000);
  // The next prompt: of the older answer the page has the beginning again, which is no news.
  await q.show(talk([stop(all.slice(0, 4000)), event(41, 'hook.UserPromptSubmit', { prompt: 'on' }), event(42, 'hook.Stop', { lastMessage: 'Yes.' })], [], 'Yes.'));
  assert.deepEqual([q.text('chat-heard'), q.props('chat-answer')['aria-live']], ['', 'off']);
  await q.close();

  // Stopped, it may go on after all: then the rest is told.
  const s = await draw(talk([], [words('m', 20, 'Half')]));
  await s.show(talk([], [words('m', 20, 'Half', { stopped: true })]));
  assert.equal(s.text('chat-heard'), 'Half\nIt may have been cut short here.');
  await wait(10_000);
  await s.show(talk([], [words('m', 20, 'Half and on.')]));
  await s.show(talk([stop('Half and on.')], [words('m', 20, 'Half and on.')]));
  assert.equal(s.text('chat-heard'), 'and on.');
  await s.close();
});

test('what the page never saw being written comes as a new line, which says itself; and nothing is told while the conversation loads', async () => {
  const p = await draw(talk([]));
  await p.show(talk([stop('Done.')]));
  assert.deepEqual([heard(p)[0], p.props('chat-answer')['aria-live']], ['', undefined]);
  await p.close();
  const q = await draw(talk([], [words('m', 20, TEXT)], null, 'loading'));
  assert.equal(heard(q)[1], 'off');
  await q.close();
});
