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

test('the same words that waited once are the first to be read only for as long as they can still wait: not in a new Claude Code, nor once its session had nothing to do', () => {
  const at = (id: number, kind: string, data: object, s: number) => ({ ...event(id, kind, data), at: new Date(s * 1000).toISOString() });
  const queued = event(5, 'audit.prompt', { text: 'go on', accepted: false, queued: true }, 'human'), busy = { text: 'go on', after: 10, again: false, rested: false };
  const was = { accepted: true }, s = { id: 's', state: 'idle', lastPrompt: 'go on' } as unknown as SessionInfo;
  for (const [what, between] of [
    ['moved to another account', [event(7, 'session.started')]],
    ['ended, and its next start is not told', [event(7, 'session.exited')]],
    ['at rest for a while', [at(6, 'session.state', { from: 'busy', to: 'idle' }, 0), at(7, 'session.state', { from: 'idle', to: 'busy' }, 60), read(8, 'other')]],
  ] as const) {
    assert.deepEqual(becameOf(busy, [queued, ...between, read(12, 'go on')]), was, what);
    assert.deepEqual(becameOf(busy, [queued, ...between], s), { accepted: true, unrecorded: true }, `${what}, and the record of its reading died with the hub`);
  }
  assert.deepEqual(becameOf(busy, [queued, event(11, 'session.started'), read(12, 'go on')]), was, 'the new one began as this was on its way');
  // Nothing waits in a session that had nothing to do as they went, whatever its records leave open: recalled by a key, read as the hub died.
  assert.deepEqual([becameOf({ ...busy, rested: true }, [queued, read(12, 'go on')]), becameOf({ ...busy, rested: true }, [queued], s)], [was, { accepted: true, unrecorded: true }]);
  // Claude Code may take what waits one after another: a turn of other words alone does not say that these wait no more.
  for (const between of [
    [at(6, 'session.state', { from: 'busy', to: 'idle' }, 0), at(7, 'session.state', { from: 'idle', to: 'busy' }, 1), read(8, 'other')],
    [event(7, 'hook.SessionStart', { source: 'compact' })],
  ]) assert.equal(becameOf(busy, [queued, ...between, read(12, 'go on')]), null);
});

test('what it took last tells of the second of two alike when the record there is is of the first', () => {
  const x = { text: 'next', after: 10, again: false, rested: false }, queued = event(9, 'audit.prompt', { text: 'next', accepted: false, queued: true }, 'human');
  const s = (lastPrompt: string) => ({ id: 's', state: 'idle', lastPrompt }) as unknown as SessionInfo;
  assert.equal(becameOf(x, [queued, read(12, 'next')], s('next')), null, 'one reading, told twice');
  assert.deepEqual(becameOf(x, [queued, read(12, 'next')], s('and this\nnext')), { accepted: true, unrecorded: true });
});

test('while not all of its session\'s events are there, only what they can tell is told', () => {
  const x = { text: 'next', after: 10, again: false, rested: false }, was = { accepted: true };
  const mine = event(11, 'audit.prompt', { text: 'next', accepted: false, queued: true }, 'human');
  const queue = { since: true, queue: false }, since = { since: false, queue: true };
  assert.deepEqual([becameOf(x, [read(12, 'next')], undefined, queue), becameOf(x, [mine, read(12, 'next')], undefined, queue)], [null, { accepted: false, queued: true }], 'the same words may have waited since before the first of these');
  assert.deepEqual([becameOf(x, [event(9, 'session.started'), read(12, 'next')], undefined, queue), becameOf({ ...x, rested: true }, [read(12, 'next')], undefined, queue)], [was, was], 'they did not');
  assert.deepEqual([becameOf({ ...x, ahead: { unwritten: 0, unread: 0, queued: 0 } }, [read(12, 'next')], undefined, queue), becameOf({ ...x, ahead: { unwritten: 0, unread: 0, queued: 1 } }, [read(12, 'next')], undefined, queue)], [was, null], 'the page knew as they went');
  assert.deepEqual([becameOf(x, [mine], undefined, since), becameOf(x, [mine, read(12, 'next')], undefined, since)], [null, was], 'the first record of these need not be the first there is');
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
