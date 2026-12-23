// What the hub's records say became of a message whose reply was lost, and when nothing can come of it any more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { becameOf, isOver, reads } from './sent.ts';
import type { StoreState } from './ws.ts';

const event = (id: number, kind: string, data: object = {}, actor?: string) => ({ id, at: '', kind, sessionId: 's', nodeId: 'n', actor, data }) as unknown as FleetEvent;
const read = (id: number, prompt: string) => event(id, 'hook.UserPromptSubmit', { prompt });

test('a prompt holds a message when its words are whole lines of it: alone, among others that waited, in a paste\'s marks, or cut at the end', () => {
  const long = 'word '.repeat(600), paste = Array.from({ length: 20_000 }, (_, i) => `line ${i}`).join('\n');
  const at = performance.now();
  assert.deepEqual([reads(`first\n${paste}\nlast`, paste), reads(paste, `${paste}\nand more`)], [true, false]);
  assert.ok(performance.now() - at < 1000, 'a long paste is looked at again and again while it is looked for');
  for (const [prompt, text, holds] of [
    ['build it', ' build  it\n', true],
    ['first this\nbuild it\nand that', 'build it', true],
    ['first\none\ntwo\nlast', 'one\n\ntwo', true],
    ['<pasted_content id="ab12">\none\ntwo\n</pasted_content id="ab12">', 'one\ntwo', true],
    [`first\n${long}`.slice(0, 2000), long, true],
    ['do not build it', 'build it', false],
    ['build it now', 'build it', false],
    ['build', 'build it', false],
    [long.slice(0, 500), long, false],
    ['', 'build it', false],
    ['build it', '  ', false],
  ] as const) assert.equal(reads(prompt, text), holds, `${prompt.slice(0, 40)} / ${text.slice(0, 20)}`);
});

test('its records say what became of it: read, typed or waiting, refused; one from before it, of another sender or of other words is not it', () => {
  const x = { text: 'yes', after: 10, again: false, rested: true };
  assert.deepEqual(becameOf(x, [read(9, 'yes'), read(11, 'yes, and more')]), null);
  assert.deepEqual(becameOf(x, [read(11, 'yes')]), { accepted: true });
  assert.deepEqual(becameOf(x, [event(11, 'audit.prompt', { text: 'yes', accepted: false, queued: true }, 'human')]), { accepted: false, queued: true });
  assert.deepEqual(becameOf(x, [event(11, 'audit.prompt', { text: 'yes', accepted: true }, 'supervisor'), event(12, 'audit.prompt', { text: 'no', accepted: true }, 'human')]), null);
  assert.deepEqual(becameOf(x, [event(11, 'audit.prompt', { text: 'yes', refused: 'it has a menu open' }, 'human')]), { refused: 'it has a menu open', record: 11 });
  assert.deepEqual(becameOf(x, [event(11, 'audit.prompt', { login: true }, 'human')]), { accepted: true }, 'a code\'s words are written nowhere (P-3)');
  const long = 'x'.repeat(2500);
  assert.deepEqual(becameOf({ ...x, text: long }, [event(11, 'audit.prompt', { text: long.slice(0, 2000), accepted: true }, 'human')]), { accepted: true });
});

test('the record died with the hub: what the session took last says it was read; the same words again only once a turn has run since', () => {
  const x = { text: 'yes', after: 10, again: false, rested: true }, stop = event(12, 'hook.Stop'), read = { accepted: true, unrecorded: true };
  const s = (lastPrompt: string, state = 'idle') => ({ id: 's', state, lastPrompt }) as unknown as SessionInfo;
  assert.deepEqual([becameOf(x, [], s('first\nyes')), becameOf(x, [], s('no')), becameOf(x, [], s('yes, and more'))], [read, null, null]);
  const again = { ...x, again: true };
  assert.deepEqual([becameOf(again, [], s('yes')), becameOf(again, [stop], s('yes')), becameOf(again, [], s('yes', 'busy'))], [null, read, read]);
  assert.equal(becameOf({ ...again, rested: false }, [stop], s('yes')), null, 'the turn that ended may be the one before');
  assert.deepEqual(becameOf(x, [event(11, 'audit.prompt', { text: 'yes', refused: 'it has a menu open' }, 'human')], s('yes')), { refused: 'it has a menu open', record: 11 });
});

test('the same words sent several times: each read, and each record, is of one of them, the first of the first', () => {
  const sent = (id: number, over: object = { accepted: false, queued: true }) => event(id, 'audit.prompt', { text: 'next', ...over }, 'human');
  const x = { text: 'next', after: 10, again: false, rested: false }, was = { accepted: true };
  assert.deepEqual(becameOf(x, [sent(9), read(12, 'next')]), null, 'the first waited for its turn: that is what was read');
  assert.deepEqual(becameOf(x, [sent(9), read(12, 'next\nnext')]), was);
  assert.deepEqual(becameOf(x, [sent(9), read(12, 'next'), read(14, 'next')]), was);
  assert.deepEqual(becameOf(x, [sent(8), read(9, 'first\nnext'), read(12, 'next')]), was, 'the first was read before this one went');
  assert.deepEqual(becameOf(x, [sent(9), sent(11)]), { accepted: false, queued: true }, 'what is written down later is of this one');
  // The first is on its way too as the second goes: its record comes later than the second went, read or not by then.
  assert.deepEqual(becameOf({ ...x, ahead: { unwritten: 1, unread: 1 } }, [sent(11), read(12, 'next')]), null);
  assert.deepEqual(becameOf({ ...x, ahead: { unwritten: 1, unread: 0 } }, [sent(11, { accepted: true })]), null);
  assert.deepEqual(becameOf({ ...x, ahead: { unwritten: 1, unread: 1 } }, [sent(11), sent(12, { accepted: true })]), was);
  assert.deepEqual(becameOf({ ...x, ahead: { unwritten: 1, unread: 1 } }, [sent(11, { refused: 'it has a menu open' }), read(12, 'next')]), was, 'the first was refused: nothing of it is read');
  const s = { id: 's', state: 'idle', lastPrompt: 'next' } as unknown as SessionInfo;
  assert.deepEqual(becameOf(x, [sent(9)], s), null, 'nor does what it took last say of which it was');
});

test('nothing can come of it any more: its session ended, or has had nothing to do; one that works waits, unless the hub that was given it would have written it down', () => {
  const x = { session: 's', after: 10 };
  const st = (state: string | null, online = true, events: FleetEvent[] = [event(8, 'x'), event(9, 'x')]) =>
    ({ nodes: [{ id: 'n', online }], sessions: state ? [{ id: 's', nodeId: 'n', state }] : [], events }) as unknown as StoreState;
  assert.equal(isOver(x, st('exited'), 0, 0, 0), true);
  assert.deepEqual([isOver(x, st(null), 60_000, 5000, 0), isOver(x, st(null), 60_000, 10_000, 0)], [false, true], 'its computer may be slow to come back');
  assert.deepEqual([isOver(x, st('idle'), 3000, 1000, 1000), isOver(x, st('idle'), 2000, 2000, 2000), isOver(x, st('idle'), 3000, 2000, 2000)], [false, false, true]);
  assert.deepEqual([isOver(x, st('busy'), 34_000, 34_000, 0), isOver(x, st('busy'), 35_000, 35_000, 0)], [false, true]);
  assert.equal(isOver(x, st('busy'), 90_000, 5000, 0), false, 'a page that slept may not know yet that its connection is dead');
  assert.equal(isOver(x, st('busy', false), 90_000, 90_000, 0), false);
  assert.equal(isOver(x, st('busy', true, [event(9, 'x'), event(12, 'node.connected')]), 90_000, 90_000, 0), false, 'the hub was another by then: nobody wrote it down');
  assert.equal(isOver(x, st('busy', true, [event(40, 'x')]), 90_000, 90_000, 0), false, 'what the page holds begins later: not known');
});
