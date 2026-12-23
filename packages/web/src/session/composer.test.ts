// The box under a session's terminal, over time: words whose reply was lost are never said to be unsent, and come back only when
// nothing can come of them any more; words that wait behind a question are said to have been taken; those that a move to another account
// cut are back. On the page of Lysica's own session, what is written there is written to her.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

const session = (over: object = {}) => ({ id: 's', name: 'api', role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
const event = (id: number, kind: string, data: object = {}, actor?: string) => ({ id, at: '', kind, sessionId: 's', nodeId: 'n', actor, data }) as unknown as FleetEvent;
const before = event(5, 'session.started');
const fleet = (s = session(), events = [before], online = true) => ({ nodes: [{ id: 'n', name: 'desk', online }], sessions: [s], events });
const view = (s = session(), asks: string | null = null) => createElement(Composer, { s, asks });
const type = (p: Drawn, value: string) => p.fire('composer', 'onChange', { target: { value } });
const box = (p: Drawn) => p.props('composer').value;
const nobody = () => { throw new TypeError('Failed to fetch'); };
/** What the hub's database has of the session once it is back. */
const recorded = (...events: FleetEvent[]) => hub.set('/api/sessions/s/events', () => ({ events: [before, ...events] }));
let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens(fleet()); });
afterEach(() => wsManager.stop());

/** The hub dies in the moment of the tap, and stays away for as long as anything here waited before it gave up. */
async function sentAsItDies(p: Drawn, words: string): Promise<void> {
  hub.set('/api/sessions/s/prompt', nobody);
  await type(p, words);
  await p.tap('composer-send');
  await socket.gone();
  await wait(4000);
}

test('a message that was read although its reply was lost stays sent: nothing comes back into the box, and nothing says that it failed', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  assert.deepEqual([box(p), p.text('composer-error')], ['', null], 'not known yet, so not said');
  assert.match(p.text('composer-looking') ?? '', /looks whether this arrived.*build it/);
  recorded(event(6, 'hook.UserPromptSubmit', { prompt: 'build it' }));
  await socket.opens(fleet());
  await wait(1000);
  assert.deepEqual([box(p), p.text('composer-looking'), p.text('composer-error'), localStorage.getItem('fleet.sending')], ['', null, null, null]);
  await wait(60_000);
  assert.deepEqual([box(p), calls.filter((c) => c.path.endsWith('/prompt')).length], ['', 1], 'and it was not sent again');
  await p.close();
});

test('a message whose record died with the hub was read all the same: its session says what it took last', async () => {
  for (const before of ['something else', 'build it']) {
    await socket.opens(fleet(session({ lastPrompt: before })));
    const p = await draw(view());
    await sentAsItDies(p, 'build it');
    recorded(event(7, 'hook.Stop', { lastMessage: 'Built.' }));
    await socket.opens(fleet(session({ lastPrompt: 'build it' })));
    await wait(10_000);
    assert.deepEqual([box(p), p.text('composer-looking'), p.text('composer-error')], ['', null, null], before);
    await p.close();
  }
  await socket.opens(fleet(session({ lastPrompt: 'build it' })));
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  recorded();
  await socket.opens(fleet(session({ lastPrompt: 'build it' })));
  await wait(3000);
  assert.equal(box(p), 'build it', 'it took these words before, and has done nothing since');
  await type(p, '');
  await p.close();
});

test('a message that never arrived is back once, before what was written since, and is said to be only that', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  await type(p, 'and test it');
  recorded();
  await socket.opens(fleet());
  await wait(1000);
  assert.equal(box(p), 'and test it', 'the hub is just back: its computer may still say that it was read');
  await wait(2000);
  assert.deepEqual([box(p), p.text('composer-looking')], ['build it\nand test it', null]);
  assert.match(p.text('composer-error') ?? '', /nothing says this arrived/);
  await wait(60_000);
  assert.equal(box(p), 'build it\nand test it');
  await type(p, '');
  assert.equal(p.text('composer-error'), null, 'said for as long as they stand there');
  await p.close();
});

test('while the session works on, or its computer is away, a message whose reply was lost waits; read after its turn, it is not given back', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  recorded(event(6, 'node.connected'));
  await socket.opens(fleet(session(), [before], false));
  await wait(60_000);
  assert.deepEqual([box(p), p.text('composer-looking') !== null], ['', true], 'its computer is not back');
  await socket.opens(fleet(session({ state: 'busy' }), [before, event(6, 'node.connected')]));
  await wait(60_000);
  assert.deepEqual([box(p), p.text('composer-looking') !== null], ['', true], 'it may stand in Claude Code\'s queue');
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'first this\nbuild it' }) });
  await wait(1000);
  assert.deepEqual([box(p), p.text('composer-looking')], ['', null]);
  await p.close();
});

test('a computer that says late that it was read: the words go from the box again before they are sent twice', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  recorded();
  await socket.opens(fleet());
  await wait(3000);
  await type(p, 'build it\nand test it');
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'build it' }) });
  await wait(500);
  assert.deepEqual([box(p), p.text('composer-error')], ['and test it', null]);
  await p.close();
});

test('what the hub refused comes back at once with its words, also when its reply was lost and only its records say so', async () => {
  const p = await draw(view());
  hub.set('/api/sessions/s/prompt', () => { throw new Error('It asks for a permission: answer that first'); });
  await type(p, 'build it');
  await p.tap('composer-send');
  await wait(10);
  assert.deepEqual([box(p), p.text('composer-error')], ['build it', 'It asks for a permission: answer that first']);
  await sentAsItDies(p, 'build it');
  recorded(event(6, 'audit.prompt', { text: 'build it', refused: 'It asks whether to trust its folder: answer that first' }, 'human'));
  await socket.opens(fleet());
  await wait(1000);
  assert.deepEqual([box(p), p.text('composer-error')], ['build it', 'It asks whether to trust its folder: answer that first']);
  await p.close();
});

test('a page opened anew takes up what the one before it sent and never heard of', async () => {
  const kept = { id: '1', box: 's', session: 's', text: 'build it', after: 5, at: Date.now() };
  for (const read of [true, false]) {
    localStorage.setItem('fleet.sending', JSON.stringify([{ ...kept, id: String(read), at: Date.now() }]));
    recorded(...(read ? [event(6, 'hook.UserPromptSubmit', { prompt: 'build it' })] : []));
    const p = await draw(view());
    assert.match(p.text('composer-looking') ?? '', /build it/);
    await wait(5000);
    assert.deepEqual([box(p), p.text('composer-looking') !== null], ['', !read], 'that page may be another tab, which still waits for its reply');
    await wait(35_000);
    assert.deepEqual([box(p), p.text('composer-looking'), localStorage.getItem('fleet.sending')], [read ? '' : 'build it', null, null]);
    await type(p, '');
    await p.close();
  }
});

test('nothing is sent while the hub is out of reach, and what was written stays; a login\'s code is never written down', async () => {
  const p = await draw(view());
  await type(p, 'build it');
  await socket.gone();
  await wait(1600);
  assert.equal(p.props('composer-send').disabled, true);
  assert.match(p.text('composer-waits') ?? '', /out of reach\. What you wrote stays here/);
  await p.close();
  const login = session({ role: 'login', state: 'gate', gate: 'login' });
  await socket.opens(fleet(login));
  let seen: string | null = 'not asked';
  hub.set('/api/sessions/s/prompt', () => { seen = localStorage.getItem('fleet.sending'); return { accepted: false }; });
  const q = await draw(view(login));
  await type(q, 'the-code');
  await q.tap('composer-send');
  assert.deepEqual([seen, box(q)], [null, '']);
  await q.close();
});

test('a message that waits behind a question is said to have been taken, and when it is read', async () => {
  hub.set('/api/sessions/s/prompt', () => ({ accepted: false, queued: true }));
  const busy = session({ state: 'busy' }), asking = session({ state: 'awaiting-permission' });
  const p = await draw(view(busy));
  await type(p, 'build it');
  await p.tap('composer-send');
  assert.match(p.text('composer-sent') ?? '', /^Sent\. .*when it is done/);
  await p.show(view(asking, 'It asks for a permission: answer that first'));
  assert.match(p.text('composer-sent') ?? '', /^Sent\. .*once you have answered/);
  assert.equal(p.text('composer-waits'), null, 'one line, not two that seem to differ');
  await type(p, 'and test it');
  assert.match(p.text('composer-waits') ?? '', /answer that first\. What you wrote stays here/);
  assert.notEqual(p.text('composer-sent'), null);
  await p.show(view(session({ lastPrompt: 'build it' })));
  assert.equal(p.text('composer-sent'), null, 'read: nothing is left to say');
  await p.close();
});

test('E-12 AC-3: the box on her own session\'s page tells the hub that the owner writes to her; one on a worker\'s does not', async () => {
  for (const [s, told] of [[session(), 0], [session({ id: 'l', name: 'Lysica', role: 'supervisor' }), 1]] as const) {
    const p = await draw(view(s));
    await type(p, 'look at the shop');
    assert.equal(calls.filter((c) => c.path === '/api/lysica/writing').length, told, s.name);
    await p.close();
  }
});

test('words that a move to another account took away with its claude are back in the box, before what was written meanwhile, and stay there though that claude had taken them', async () => {
  const s = session(), took = session({ lastPrompt: 'do the thing' });
  let answer = (_: object) => {};
  hub.set('/api/sessions/s/prompt', () => new Promise((is) => { answer = is; }));
  const p = await draw(view(s));
  const send = async (words: string) => { await type(p, words); await p.tap('composer-send'); };
  await send('do the thing');
  assert.equal(box(p), '');
  await type(p, 'and then this');
  answer({ accepted: false, cut: true });
  await wait(50);
  await p.show(view(took)); // that it took them can be heard after the answer, or before it
  assert.equal(box(p), 'do the thing\nand then this');
  assert.match(p.text('composer-sent')!, /moving to another account.*back in the box: send it again once it has moved/);
  await p.tap('composer-send');
  answer({ accepted: true });
  await wait(50);
  assert.deepEqual([box(p), p.text('composer-sent')], ['', null], 'sent again, and in');
  await send('do the thing');
  answer({ accepted: false, cut: true });
  await wait(50);
  assert.deepEqual([box(p), p.text('composer-sent') !== null], ['do the thing', true], 'taken before the answer');
  await type(p, '');
  assert.equal(p.text('composer-sent'), null, 'the owner wants it no more: nothing is left to say');
  // Any other that is not confirmed may still be read: it does not come back, to be sent twice, and nothing is left to say once it was.
  for (const [how, said] of [[{ queued: true }, /reads it when it is done/], [{}, /nothing says Claude took it/]] as const) {
    await p.show(view(s));
    await send('do the thing');
    answer({ accepted: false, ...how });
    await wait(50);
    assert.equal(box(p), '');
    assert.match(p.text('composer-sent')!, said);
    await p.show(view(took));
    assert.equal(p.text('composer-sent'), null);
  }
  // A login's code is no prompt: it is not kept.
  await p.show(view({ ...s, state: 'gate', gate: 'login' }));
  await send('the code');
  answer({ accepted: false, cut: true });
  await wait(50);
  assert.deepEqual([box(p), p.text('composer-sent')], ['', null]);
  await p.close();
});
