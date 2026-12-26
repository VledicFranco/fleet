// A session's page as it opens: the conversation or the terminal, and what the conversation says of itself while it loads, where it did not load, where there is none, and where only
// the terminal can answer. What stands where, on a phone and a wide screen: packages/e2e/tests/session-chat.spec.ts.
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { answered, calls, draw, hub, hubSocket, newPage, wait } from '../page.testkit.ts';
import { event, fleet, session } from './lost.testkit.ts';

// The terminal needs a browser: here its place says that it stands there.
registerHooks({ load: (url, context, next) => (url.endsWith('/session/Terminal.tsx') ? { format: 'module', source: "import { createElement } from 'react'; export const TerminalPane = () => createElement('div', { 'data-testid': 'terminal' }, 'the terminal');", shortCircuit: true } : next(url, context)) });
const { SessionView } = await import('./SessionView.tsx');

let socket: ReturnType<typeof hubSocket>;
beforeEach(async () => { newPage(); socket = hubSocket(); await wait(10); wsManager.start(); });
afterEach(() => wsManager.stop());

const PATH = '/api/sessions/s/events';
const TALK = [event(1, 'hook.UserPromptSubmit', { prompt: 'add <b>a page</b>', sentBy: null }), event(2, 'hook.PreToolUse', { tool: 'Read', input: '/w/calendar.ts' }), event(3, 'hook.PostToolUse', { tool: 'Read' }),
  event(4, 'hook.PreToolUse', { tool: 'Bash', input: 'npm test' }), event(5, 'hook.PostToolUseFailure', { tool: 'Bash' }), event(6, 'hook.Stop', { lastMessage: '**Added.** <img src=x onerror=alert(1)>' })];
const open = async (s: SessionInfo, log: FleetEvent[] | Error = TALK, live: FleetEvent[] = []) => {
  hub.set(PATH, () => { if (log instanceof Error) throw log; return { events: log }; });
  await socket.opens(fleet(s, live));
  const p = await draw(createElement(SessionView, { id: 's' }));
  await answered();
  return p;
};
const shown = (p: Awaited<ReturnType<typeof open>>) => (p.text('chat') !== null ? 'chat' : p.text('terminal') !== null ? 'terminal' : 'neither');

test('a worker opens on its conversation: the prompt, which nobody is said to have sent, its steps folded with the failure on the fold, and the answer as words, with no HTML of its own', async () => {
  const p = await open(session({ lastPrompt: 'add <b>a page</b>', lastMessage: '**Added.** <img src=x onerror=alert(1)>' }), TALK, TALK.slice(3));
  assert.equal(shown(p), 'chat');
  assert.match(p.text('chat-told')!, /^add <b>a page<\/b>$/);
  assert.match(p.text('chat-steps')!, /^2 steps · 1 failedRead a file calendar\.tsRan a command npm test · failed$/);
  assert.match(p.text('chat-answer')!, /^Added\. <img src=x onerror=alert\(1\)>$/);
  assert.equal(p.text('chat')!.match(/Added\./g)!.length, 1, 'what comes twice stands once');
  assert.equal(p.text('session-last-message'), null, 'the card beside it would repeat the answer');
  assert.deepEqual([p.text('key-enter'), p.text('composer') !== null], [null, true]);
  await p.close();
});

test('the switch: the terminal and back, one prompt box for both; the page they open next opens on what they chose last', async () => {
  let p = await open(session({ lastMessage: 'Added.' }));
  await p.fire('composer', 'onChange', { target: { value: 'and a test' } });
  assert.deepEqual([p.props('view-chat')['aria-pressed'], p.props('view-terminal')['aria-pressed']], [true, false]);
  await p.tap('view-terminal');
  assert.deepEqual([shown(p), p.props('composer').value, p.text('session-last-message'), p.text('key-enter') !== null], ['terminal', 'and a test', 'Added.', true]);
  await p.close();
  p = await draw(createElement(SessionView, { id: 's' }));
  assert.equal(shown(p), 'terminal');
  await p.tap('view-chat');
  await answered();
  assert.deepEqual([shown(p), p.props('composer').value], ['chat', 'and a test']);
  assert.match(p.text('chat-answer')!, /Added/, 'asked for anew');
  await p.close();
});

test('the terminal is what opens for a login and for Lysica\'s own session, with no switch, and for a worker that asks what only it can answer; that is not kept as their choice', async () => {
  for (const [over, has] of [[{ role: 'login' }, false], [{ role: 'supervisor' }, false], [{ state: 'gate', gate: 'other' }, true], [{ state: 'gate', gate: 'trust', otherFolder: '/x' }, true]] as const) {
    const p = await open(session(over));
    assert.deepEqual([shown(p), p.text('view-chat') !== null], ['terminal', has], JSON.stringify(over));
    await p.close();
  }
  const p = await open(session({ state: 'gate', gate: 'trust' }));
  assert.equal(shown(p), 'chat', 'the question about its own folder is answered above');
  assert.equal(p.text('chat-now'), 'It waits for your answer, above. Show it');
  await p.close();
});

test('once the page is open it never changes by itself: a question for the terminal is said in the chat, with a button that takes no press meant for what stood there', async () => {
  const p = await open(session({ state: 'busy' }));
  assert.equal(p.text('chat-now'), 'Claude is working…');
  await socket.says({ t: 'session', session: session({ state: 'gate', gate: 'other' }) });
  assert.deepEqual([shown(p), p.text('chat-asks') !== null], ['chat', true]);
  await p.tap('chat-open-terminal');
  assert.equal(shown(p), 'chat', 'it came this moment');
  await wait(1100);
  await p.tap('chat-open-terminal');
  assert.equal(shown(p), 'terminal');
  await socket.says({ t: 'session', session: session() });
  assert.equal(shown(p), 'terminal', 'answered, it stays');
  assert.equal(localStorage.getItem('fleet.session.view'), '"chat"', 'no choice for the next page');
  await p.close();
});

test('it says that it loads, that it did not and tries again, that nothing was said, and that the session ended', async () => {
  hub.set(PATH, () => new Promise(() => undefined));
  await socket.opens(fleet(session({ lastMessage: 'Added.' }), []));
  let p = await draw(createElement(SessionView, { id: 's' }));
  assert.equal(p.text('chat-empty'), 'Loading the conversation…');
  assert.equal(p.text('session-last-message'), null);
  await wait(15_100);
  await answered();
  assert.match(p.text('chat-failed')!, /^The conversation did not load\. Try again$/);
  assert.equal(p.text('session-last-message'), 'Added.', 'what the page has of it all the same');
  hub.set(PATH, () => ({ events: TALK }));
  await p.tap('chat-retry');
  await answered();
  assert.deepEqual([p.text('chat-failed'), p.text('chat-answer') !== null, p.text('session-last-message')], [null, true, null]);
  await p.close();
  for (const [state, says, end] of [['idle', 'Nothing has been said yet.', null], ['exited', 'Nothing was said in this session.', 'This session has ended.']] as const) {
    p = await open(session({ state }), []);
    assert.deepEqual([p.text('chat-empty'), p.text('chat-now')], [says, end]);
    await p.close();
  }
});

test('what is cut says so, and the newest is whole; a prompt whose words were not kept, and that there is more before the first of 400 events, are said', async () => {
  const long = `${'word '.repeat(1000)}the end`;
  const p = await open(session({ lastMessage: long }), [event(1, 'hook.UserPromptSubmit', {}), event(2, 'hook.Stop', { lastMessage: long.slice(0, 4000) })]);
  assert.match(p.text('chat-told')!, /Its words are not kept\.$/);
  assert.match(p.text('chat-answer')!, /the end$/);
  assert.deepEqual([p.text('chat-cut'), p.text('chat-more')], [null, null]);
  await p.close();
  const q = await open(session(), [...Array.from({ length: 399 }, (_, i) => event(i + 1, 'hook.PostToolUse', { tool: 'Read' })), event(400, 'hook.Stop', { lastMessage: long.slice(0, 4000) })]);
  assert.match(q.text('chat-cut')!, /Fleet keeps the first 4,000 characters of an answer/);
  assert.notEqual(q.text('chat-more'), null);
  assert.equal(q.text('chat-steps'), null, 'an end whose beginning is not there is no step');
  await q.close();
});

test('a time stands where it is another than the one over it, and an error is its own words, or says that it was one', async () => {
  const at = (id: number, kind: string, data: object, minute: number) => ({ ...event(id, kind, data), at: new Date(2026, 0, 5, 9, minute).toISOString() });
  for (const [message, says] of [['Usage limit reached', 'Usage limit reached'], ['', 'The turn stopped with an error.']]) {
    const p = await open(session(), [at(1, 'hook.UserPromptSubmit', { prompt: 'go' }, 1), at(2, 'hook.StopFailure', { message }, 1), at(3, 'hook.UserPromptSubmit', { prompt: 'on' }, 1), at(4, 'hook.Stop', { lastMessage: 'Done.' }, 7)]);
    assert.equal(p.text('chat-error'), says);
    assert.equal(p.text('chat')!.match(/9:01/g)!.length, 1);
    assert.match(p.text('chat-answer')!, /9:07.*Done\.$/);
    await p.close();
  }
});

test('its computer goes offline and comes back while the page is open: the conversation stands, and nothing reads as going on now', async () => {
  const s = session({ state: 'busy' }), p = await open(s), at = (online: boolean) => ({ ...fleet(s, []), nodes: [{ id: 'n', name: 'desk', online }] });
  for (const online of [false, true]) {
    await socket.opens(at(online));
    await answered();
    assert.deepEqual([p.text('chat-now'), /Added/.test(p.text('chat-answer') ?? '')], [online ? 'Claude is working…' : null, true]);
  }
  await p.close();
});

test('the hub is out of reach: nothing reads as going on now', async () => {
  const p = await open(session({ state: 'busy' }), [...TALK, event(7, 'hook.PreToolUse', { tool: 'Bash', input: 'npm run build' })]);
  assert.equal(p.text('chat-now'), 'Running a command…');
  await socket.gone();
  await wait(5000);
  assert.equal(p.text('chat-now'), null);
  assert.equal(calls.filter((c) => c.path === PATH).length, 1);
  await p.close();
});
