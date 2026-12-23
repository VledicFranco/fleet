// The box under a session's terminal, over time: words whose reply was lost are never said to be unsent, and come back only when
// nothing can come of them any more; words that wait behind a question are said to have been taken.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, sleeps, wait, type Drawn } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';

const session = (over: object = {}) => ({ id: 's', name: 'api', role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
const event = (id: number, kind: string, data: object = {}, actor?: string) => ({ id, at: '', kind, sessionId: 's', nodeId: 'n', actor, data }) as unknown as FleetEvent;
const before = event(5, 'session.started');
const fleet = (s = session(), events = [before], online = true) => ({ nodes: [{ id: 'n', name: 'desk', online }], sessions: [s], events });
const view = (s = session(), asks: string | null = null) => createElement(Composer, { s, asks, onGoOn: () => { wentOn++; } });
const type = (p: Drawn, value: string) => p.fire('composer', 'onChange', { target: { value } });
const box = (p: Drawn) => p.props('composer').value;
let wentOn = 0;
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
  assert.match(p.text('composer-error') ?? '', /found no sign that this arrived/);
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

test('the same words sent twice, the second lost while the first still waits for its turn: what is read is the first, and the second is back', async () => {
  const busy = session({ state: 'busy' }), queued = event(6, 'audit.prompt', { text: 'next', accepted: false, queued: true }, 'human');
  for (const [prompt, back] of [['next', 'next'], ['next\nnext', '']]) {
    await socket.opens(fleet(busy));
    hub.set('/api/sessions/s/prompt', () => ({ accepted: false, queued: true }));
    const p = await draw(view(busy));
    await type(p, 'next');
    await p.tap('composer-send');
    await socket.says({ t: 'event', event: queued });
    hub.set('/api/sessions/s/prompt', nobody);
    recorded(queued);
    await type(p, 'next');
    await p.tap('composer-send');
    await wait(2000);
    await socket.says({ t: 'event', event: event(9, 'hook.UserPromptSubmit', { prompt }) });
    await wait(1000);
    assert.equal(p.text('composer-looking') === null, back === '', prompt);
    await socket.says({ t: 'session', session: session({ lastPrompt: prompt }) });
    await wait(40_000);
    assert.deepEqual([box(p), p.text('composer-looking'), localStorage.getItem('fleet.sending')], [back, null, null], prompt);
    await type(p, '');
    await p.close();
  }
});

test('the same words sent twice over a socket that died unnoticed: the record of the first, answered but not yet heard of, is not taken for the second, which never got there', async () => {
  const busy = session({ state: 'busy' });
  for (const [how, words] of [[{ queued: true }, 'and the docs'], [{ refused: 'Keys came into its terminal' }, 'and the tests']] as const) {
    const first = event(6, 'audit.prompt', { text: words, accepted: false, ...how }, 'human');
    await socket.opens(fleet(busy));
    hub.set('/api/sessions/s/prompt', () => { if ('queued' in how) return { accepted: false, queued: true }; throw Object.assign(new Error(how.refused), { body: { refusedEvent: 6 } }); });
    const p = await draw(view(busy));
    await type(p, words);
    await p.tap('composer-send');
    hub.set('/api/sessions/s/prompt', nobody);
    recorded(first);
    await type(p, words);
    await p.tap('composer-send');
    await wait(2000);
    assert.deepEqual([p.text('composer-sent'), p.text('composer-looking') !== null], [null, true], words);
    await wait(40_000);
    assert.deepEqual([box(p), p.text('composer-looking'), p.text('composer-error')], [words, null, 'No answer came back, and Fleet found no sign that this arrived: it is back in the box.'], words);
    await type(p, '');
    await p.close();
  }
});

test('the same words that waited in a Claude Code that is gone do not take the reading of those sent since: read as the hub died, they do not come back', async () => {
  const busy = session({ state: 'busy' }), queued = event(6, 'audit.prompt', { text: 'go on', accepted: false, queued: true }, 'human'), moved = event(7, 'session.started');
  for (const [now, recordedToo] of [[session(), true], [session(), false], [busy, true]] as const) {
    await socket.opens(fleet(busy));
    const p = await draw(view(busy));
    await socket.says({ t: 'event', event: queued });
    await socket.says({ t: 'event', event: moved });
    await socket.says({ t: 'session', session: now });
    await sentAsItDies(p, 'go on');
    const read = recordedToo ? [event(9, 'hook.UserPromptSubmit', { prompt: 'go on' })] : [];
    recorded(queued, moved, ...read);
    await socket.opens(fleet(session({ lastPrompt: 'go on' }), [before, queued, moved]));
    await wait(40_000);
    assert.deepEqual([box(p), p.text('composer-looking'), p.text('composer-error')], ['', null, null], `${now.state}, ${recordedToo}`);
    await p.close();
  }
});

/** The events of a session at work for long, as a slow network brings them: `ms` for each hundred. Says how many were asked for each time. */
function slowly(events: FleetEvent[], ms: number): number[] {
  const asked: number[] = [];
  hub.set('/api/sessions/s/events', async (_, query) => {
    const got = events.slice(-Number(query.get('limit')));
    asked.push(Number(query.get('limit')));
    await new Promise((r) => setTimeout(r, (ms * got.length) / 100));
    return { events: got };
  });
  return asked;
}
const tools = (from: number, n: number) => Array.from({ length: n }, (_, i) => event(from + i, 'hook.PostToolUse', { tool: 'Bash' }));

test('over a slow network what became of a message to a session at work for long is told by its last events, without all of them', async () => {
  const busy = session({ state: 'busy' }), long = tools(1000, 4200), queued = event(5200, 'audit.prompt', { text: 'build it', accepted: false, queued: true }, 'human');
  await socket.opens(fleet(busy, long.slice(-200)));
  const p = await draw(view(busy)), asked = slowly([...long, queued], 200);
  hub.set('/api/sessions/s/prompt', nobody);
  await type(p, 'build it');
  await p.tap('composer-send');
  await wait(3000);
  assert.match(p.text('composer-sent') ?? '', /^Sent\. .*when it is done/);
  assert.deepEqual([p.text('composer-looking'), asked], [null, [400]]);
  await p.close();
});

test('with no record to be had from the hub, what comes over its socket tells that a message was read, where nothing with its words was sent before', async () => {
  const busy = session({ state: 'busy' });
  await socket.opens(fleet(busy));
  const p = await draw(view(busy)), asked = slowly([before], 1e9);
  hub.set('/api/sessions/s/prompt', nobody);
  await type(p, 'build it');
  await p.tap('composer-send');
  await wait(120_000);
  assert.deepEqual([box(p), p.text('composer-looking') !== null, asked.length], ['', true, 4], 'nothing is known, so nothing is said; and it is not asked for without end');
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'build it' }) });
  await wait(500);
  assert.deepEqual([box(p), p.text('composer-looking')], ['', null]);
  await p.close();
});

test('what the page knew as a message went holds once its connection is a new one: read, though the hub\'s events begin after it and no record is to be had', async () => {
  const busy = session({ state: 'busy' });
  await socket.opens(fleet(busy));
  const p = await draw(view(busy));
  slowly([before], 1e9);
  await sentAsItDies(p, 'build it');
  await socket.opens(fleet(busy, [event(6, 'hook.PostToolUse')]));
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'build it' }) });
  await wait(500);
  assert.deepEqual([box(p), p.text('composer-looking')], ['', null]);
  await p.close();
});

test('a message its session has done much since, looked for by a page opened anew: more of its events are read before it is said that nothing tells of it', async () => {
  const read = event(6, 'hook.UserPromptSubmit', { prompt: 'build it' }), long = tools(1000, 900);
  for (const [events, back] of [[[before, read, ...long], ''], [[before, ...long], 'build it']] as const) {
    localStorage.setItem('fleet.sending', JSON.stringify([{ id: back, box: 's', session: 's', text: 'build it', after: 5, at: Date.now() - 60_000 }]));
    await socket.opens(fleet(session(), long.slice(-200)));
    const asked = slowly([...events], 200), p = await draw(view());
    await wait(8000);
    assert.deepEqual([box(p), p.text('composer-looking'), asked], [back, null, [400, 4000]]);
    await type(p, '');
    await p.close();
  }
});

test('more of a session\'s events are asked for only where the last do not tell whose reading it is, for longer each time; a network that never brings them holds nothing up for ever', async () => {
  const busy = session({ state: 'busy' }), read = event(5201, 'hook.UserPromptSubmit', { prompt: 'next' });
  const first = event(999, 'audit.prompt', { text: 'next', accepted: false, queued: true }, 'human'), long = tools(1000, 4200).slice(-3000);
  for (const [events, ms, asks, back] of [
    [[first, ...long, read], 400, 3, 'next'], // 12 s for all of them: the first two tries are too short
    [[before, ...long, read], 400, 3, ''],
    [[first, ...long, read], 2000, 3, ''], // 60 s, so never: it was read, for all that is known
  ] as const) {
    await socket.opens(fleet(busy, long.slice(-200)));
    const p = await draw(view(busy)), asked = slowly([...events], ms);
    hub.set('/api/sessions/s/prompt', nobody);
    await type(p, 'next');
    await p.tap('composer-send');
    await wait(4000);
    assert.deepEqual([box(p), p.text('composer-looking') !== null], ['', true], 'the same words may have been read for others that waited');
    await wait(120_000);
    assert.deepEqual([box(p), p.text('composer-looking'), asked.filter((n) => n > 400).length], [back, null, asks]);
    await type(p, '');
    await p.close();
  }
});

test('typed in, but not taken, is said to be that by a page opened anew too', async () => {
  localStorage.setItem('fleet.sending', JSON.stringify([{ id: '1', box: 's', session: 's', text: '/nothing-takes-this', after: 5, at: Date.now() }]));
  recorded(event(6, 'audit.prompt', { text: '/nothing-takes-this', accepted: false }, 'human'));
  const p = await draw(view());
  await wait(1000);
  assert.match(p.text('composer-sent') ?? '', /nothing says Claude took it/);
  assert.deepEqual([box(p), p.text('composer-looking')], ['', null]);
  await p.close();
});

test('a page that slept in a pocket looks again before it says that a message was not read, and says so only until it learns better', async () => {
  const busy = session({ state: 'busy' });
  await socket.opens(fleet(busy));
  hub.set('/api/sessions/s/prompt', nobody);
  recorded();
  const p = await draw(view(busy));
  await type(p, 'build it');
  await p.tap('composer-send');
  await wait(1000);
  assert.notEqual(p.text('composer-looking'), null);
  recorded(event(6, 'hook.UserPromptSubmit', { prompt: 'build it' }));
  await sleeps(600_000);
  await wait(1000);
  assert.deepEqual([box(p), p.text('composer-looking'), p.text('composer-error')], ['', null, null], 'it was read while the page slept');
  // Given back, and read late: the page slept for longer than it would have looked.
  recorded();
  await type(p, 'and test it');
  await p.tap('composer-send');
  await wait(36_000);
  assert.equal(box(p), 'and test it');
  recorded(event(7, 'hook.UserPromptSubmit', { prompt: 'and test it' }));
  await sleeps(600_000);
  await wait(1000);
  assert.deepEqual([box(p), p.text('composer-error')], ['', null]);
  await p.close();
});

test('that nothing says a message arrived is said of its own words alone: not of others written once those are gone', async () => {
  const p = await draw(view());
  await sentAsItDies(p, 'build it');
  recorded();
  await socket.opens(fleet());
  await wait(3500);
  assert.notEqual(p.text('composer-error'), null);
  await type(p, 'build it now');
  assert.notEqual(p.text('composer-error'), null, 'they still stand there');
  await p.close();
  const again = await draw(view());
  assert.notEqual(again.text('composer-error'), null, 'also after the owner looked at another page');
  await type(again, '');
  await type(again, 'quite another thing');
  assert.equal(again.text('composer-error'), null);
  await type(again, 'build it');
  assert.equal(again.text('composer-error'), null, 'these were never sent');
  await type(again, '');
  await again.close();
});

test('two messages that never arrived are back in the order they were sent; one read after all goes from among them', async () => {
  const p = await draw(view());
  hub.set('/api/sessions/s/prompt', nobody);
  recorded();
  for (const words of ['one', 'two']) {
    await type(p, words);
    await p.tap('composer-send');
    await wait(100);
  }
  assert.match(p.text('composer-looking') ?? '', /these 2 messages arrived:.*«one».*«two»/);
  await type(p, 'three');
  await wait(4000);
  assert.equal(box(p), 'one\ntwo\nthree');
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'two' }) });
  await wait(500);
  assert.equal(box(p), 'one\nthree');
  assert.notEqual(p.text('composer-error'), null, 'nothing says that the first arrived');
  await type(p, '');
  await p.close();
});

test('keys that may be lost are said on the prompt box, with a button that takes no press before the hub is back, nor one meant for what stood there', async () => {
  wentOn = 0;
  const p = await draw(view());
  assert.equal(p.text('keys-lost'), null);
  wsManager.type('s', 'put out');
  await socket.gone();
  assert.match(p.text('keys-lost') ?? '', /may be lost, and none are sent now/);
  await wait(1000);
  await p.tap('keys-go-on');
  await socket.opens(fleet());
  assert.match(p.text('keys-lost') ?? '', /none were sent since: look first/);
  await wait(200);
  await p.tap('keys-go-on');
  assert.equal(wentOn, 0);
  await wait(400);
  await p.tap('keys-go-on');
  assert.equal(wentOn, 1);
  wsManager.goOn('s');
  await wait(10);
  assert.equal(p.text('keys-lost'), null);
  // A session that ended meanwhile takes no more of them.
  wsManager.type('s', 'x');
  await socket.gone();
  assert.notEqual(p.text('keys-lost'), null);
  await p.show(view(session({ state: 'exited' })));
  assert.equal(p.text('keys-lost'), null);
  wsManager.goOn('s');
  await p.close();
});
