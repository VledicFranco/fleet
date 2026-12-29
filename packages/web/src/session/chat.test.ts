// A session's page as it opens: the conversation or the terminal, and what the conversation says of itself while it loads, where it did not load, where there is none, and where only
// the terminal can answer. What stands where, on a phone and a wide screen: packages/e2e/tests/session-chat.spec.ts; the switch: view-switch.spec.ts.
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { encodeViewFrame } from '@fleet/protocol/browser';
import { ui, views as pictures, wsManager } from '../data/index.ts';
import { answered, calls, draw, happens, hub, hubSocket, newPage, wait } from '../page.testkit.ts';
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

test('once the page is open it never changes by itself: a question for the terminal is said over the chat, with a button that takes no press meant for what stood there', async () => {
  const p = await open(session({ state: 'busy' }));
  assert.equal(p.text('chat-now'), 'Claude is working…');
  await socket.says({ t: 'session', session: session({ state: 'gate', gate: 'other' }) });
  assert.deepEqual([shown(p), p.text('gate-terminal') !== null], ['chat', true]);
  await p.tap('gate-terminal');
  assert.equal(shown(p), 'chat', 'it came this moment');
  await wait(1100);
  await p.tap('gate-terminal');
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

const CHOOSES = { state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary: '{"questions":[]}', at: '2026-01-01T00:00:00Z' } }, WRITES = { state: 'awaiting-permission', pendingPermission: { tool: 'Write', summary: 'a.txt', at: '2026-01-01T00:00:00Z' } };
test('a question with answers of its own is one for the terminal, though it comes as a permission: that is what opens, or the chat leads there; any other permission is answered above', async () => {
  let p = await open(session(CHOOSES));
  assert.deepEqual([shown(p), p.text('view-chat') !== null], ['terminal', true]);
  await p.tap('view-chat');
  await answered();
  assert.deepEqual([p.text('gate-terminal'), p.text('chat-now')], [null, 'It waits for your answer, above. Show it'], 'the question above says it');
  assert.match(p.text('permission-panel')!, /^ ?Claude asks you to choose/);
  await p.close();
  p = await open(session({ state: 'busy' }));
  await socket.says({ t: 'session', session: session(CHOOSES) });
  assert.deepEqual([shown(p), p.text('permission-panel') !== null], ['chat', true], 'it came later');
  await wait(1100);
  await p.tap('perm-terminal');
  assert.equal(shown(p), 'terminal');
  await p.close();
  p = await open(session(WRITES));
  assert.deepEqual([shown(p), p.text('gate-terminal'), p.text('chat-now')], ['chat', null, 'It waits for your answer, above. Show it']);
  await p.close();
});

test('a question that was dismissed is said to be that, on the closed row and on its step, never «not allowed»; a call that got a no is', async () => {
  const q = { tool: 'AskUserQuestion', input: '{questions}' }, run = { tool: 'Bash', input: 'rm x' };
  let n = 0;
  const ev = (kind: string, data: object) => event(++n, kind, data), no = (tool: string, summary: string) => ev('audit.answer', { choice: 3, permission: { tool, summary } });
  const p = await open(session({ state: 'idle' }), [ev('hook.PreToolUse', q), ev('hook.PermissionRequest', q), no(q.tool, q.input), ev('hook.PreToolUse', run), ev('hook.PermissionRequest', run), no(run.tool, run.input), ev('hook.PreToolUse', q)]);
  const text = p.text('chat-steps')!;
  assert.match(text, /^3 steps · 1 not allowed · 1 dismissed/);
  assert.match(text, /Asking you to choose · dismissed/);
  assert.match(text, /rm x · not allowed/);
  assert.match(text, /Asking you to choose · nothing says that it ended/);
  await p.close();
});

test('on a turn longer than what the page has of it, the card beside the conversation says what the session was told', async () => {
  const steps = Array.from({ length: 400 }, (_, i) => event(i + 2, i % 2 ? 'hook.PostToolUse' : 'hook.PreToolUse', { tool: 'Read', input: `/w/${i}.ts` }));
  const p = await open(session({ state: 'busy', lastPrompt: 'read all of it' }), steps);
  assert.deepEqual([p.text('chat-told'), p.text('session-last-prompt')], [null, 'Last prompt: read all of it']);
  await p.close();
  const q = await open(session({ lastPrompt: 'add <b>a page</b>', lastMessage: 'Added.' }));
  assert.equal(q.text('session-last-prompt'), null, 'the conversation has it');
  await q.close();
});

test('what came while the page is open stays in the conversation once the fleet\'s newest events are others', async () => {
  const p = await open(session());
  await socket.says({ t: 'event', event: event(7, 'hook.UserPromptSubmit', { prompt: 'and the prices' }) });
  assert.match(p.text('chat')!, /and the prices/);
  await socket.opens({ ...fleet(session(), []), events: Array.from({ length: 500 }, (_, i) => ({ ...event(i + 8, 'session.state'), sessionId: 'another' })) });
  await answered();
  assert.match(p.text('chat')!, /and the prices/);
  await p.close();
});

test('the closed row and the last line say of a step only what is known of it', async () => {
  const pre = (id: number, input: string) => event(id, 'hook.PreToolUse', { tool: 'Bash', input }), post = (id: number) => event(id, 'hook.PostToolUse', { tool: 'Bash' });
  const says = async (log: FleetEvent[]) => { const p = await open(session({ state: 'busy' }), log), out = [p.text('chat-steps'), p.text('chat-now')]; await p.close(); return out; };
  const lost = [pre(1, 'a'), pre(2, 'b'), post(3)];
  assert.deepEqual(await says(lost), ['2 stepsRunning a command a · may have endedRunning a command b · may have endedNothing says which of these ended: Ran a command.', 'Claude is working…']);
  assert.equal((await says([...lost, pre(4, 'c')]))[1], 'Running a command…');
  assert.equal((await says([...lost, pre(4, 'c'), post(5)]))[1], 'Claude is working…');
  assert.deepEqual(await says([event(1, 'hook.PreToolUse', { tool: 'Read', input: '/w/a.ts' }), event(2, 'hook.PostToolUseFailure', { tool: 'Bash' }), event(3, 'hook.PostToolUse', { tool: 'Read' })]),
    ['1 step · 1 from before failedRead a file a.tsA step from before these failed: Ran a command.', 'Claude is working…']);
  assert.equal((await says([event(2, 'hook.PostToolUseFailure', { tool: 'Bash' })]))[0], '1 from before failedA step from before this failed: Ran a command.');
  const ask = (id: number) => event(id, 'hook.PermissionRequest', { tool: 'Bash', input: 'a' });
  assert.match((await says([pre(1, 'a'), pre(2, 'a'), ask(3), ask(4), event(5, 'audit.answer', { choice: 3, permission: { tool: 'Bash', summary: 'a' } })]))[0]!, /^2 steps · 1 not allowed.*One of these was not allowed: Ran a command\. Which one, nothing says\.$/);
});

test('that keys may be lost is said in the conversation too, whose button goes to the terminal to look; it is over once they went on there or left the page', async () => {
  const lose = async () => { const p = await open(session()); await p.tap('view-terminal'); await socket.gone(); assert.equal(wsManager.type('s', 'x'), false); await wait(1000); await socket.opens(fleet(session())); await answered(); return p; };
  const p = await lose();
  await p.tap('view-chat');
  await answered();
  assert.deepEqual([shown(p), p.text('keys-lost') !== null], ['chat', true]);
  await wait(1100);
  await p.tap('keys-go-on');
  assert.deepEqual([shown(p), p.text('keys-lost') !== null], ['terminal', true], 'not looked at yet');
  await p.close();
  assert.equal(wsManager.getState().keysLost, null);
});

test('what was said before is not read out while it loads, and what comes after it is', async () => {
  let arrive!: (v: unknown) => void;
  hub.set(PATH, () => new Promise((r) => { arrive = r; }));
  await socket.opens(fleet(session(), []));
  const p = await draw(createElement(SessionView, { id: 's' }));
  assert.equal(p.props('chat')['aria-live'], 'off');
  arrive({ events: TALK });
  await answered();
  assert.deepEqual([p.props('chat')['aria-live'], p.text('chat-answer') !== null], [undefined, true]);
  await p.close();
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

const WEB = { browser: { profile: null }, browsing: { site: 'example.com', held: false } };
/** The page's one switch: its views in their order, the one that stands in brackets. */
const views = (p: Awaited<ReturnType<typeof open>>) => ['chat', 'terminal', 'browser'].filter((v) => p.text(`view-${v}`) !== null).map((v) => (p.props(`view-${v}`)['aria-pressed'] ? `[${p.text(`view-${v}`)}]` : p.text(`view-${v}`))).join(' | ');
const watched = (p: Awaited<ReturnType<typeof open>>) => p.text('browser-view') !== null;
/** Whether the stylesheet draws the browser's button: only where there is room for one view (browser/browser.css). */
const room = (p: Awaited<ReturnType<typeof open>>, one: boolean) => p.lay('view-browser', { clientHeight: one ? 36 : 0 });

test('where the page has room for one view its switch has the browser too: each brings what it names, «Open the terminal» as well, and the browser is never the view the next page opens on', async () => {
  let p = await open(session({ ...WEB, state: 'busy' }));
  await room(p, true);
  assert.deepEqual([views(p), watched(p)], ['[Chat] | Terminal | Browser', false]);
  await p.tap('view-browser');
  assert.deepEqual([views(p), watched(p)], ['Chat | Terminal | [Browser]', true]);
  await p.tap('view-terminal');
  assert.deepEqual([views(p), watched(p), shown(p)], ['Chat | [Terminal] | Browser', false, 'terminal']);
  await p.tap('view-browser');
  await p.tap('view-chat');
  assert.deepEqual([views(p), watched(p), shown(p)], ['[Chat] | Terminal | Browser', false, 'chat']);
  await p.tap('view-browser');
  assert.equal(localStorage.getItem('fleet.session.view'), '"chat"', 'what the next page opens on');
  await socket.says({ t: 'session', session: session({ ...WEB, state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary: 'Which login?', at: '2026-01-01T00:00:01Z' } }) });
  assert.equal(views(p), 'Chat | Terminal | [Browser]', 'a question moves nothing under a finger');
  await wait(1100);
  await p.tap('perm-terminal');
  assert.deepEqual([views(p), watched(p), shown(p)], ['Chat | [Terminal] | Browser', false, 'terminal']);
  // An offer of Claude Code's own as well, while the browser stands over the terminal.
  await p.tap('view-browser');
  await socket.says({ t: 'session', session: session({ ...WEB, state: 'gate', gate: 'other' }) });
  assert.match(p.text('gate-banner')!, /Only its terminal can answer that/);
  await wait(1100);
  await p.tap('gate-terminal');
  assert.deepEqual([views(p), watched(p)], ['Chat | [Terminal] | Browser', false]);
  assert.equal(p.text('gate-terminal'), null, 'it stands under it now');
  await p.close();
  p = await open(session());
  assert.equal(views(p), '[Chat] | Terminal', 'a session without a browser has no word for one');
  await p.close();
});

test('the view under the browser is there again as the browser closes by itself or the window grows wider; one that closes beside it stays and says why', async () => {
  const p = await open(session({ ...WEB }));
  await room(p, true);
  await p.tap('view-terminal');
  await p.tap('view-browser');
  await socket.says({ t: 'session', session: session({ browser: WEB.browser }) });
  assert.deepEqual([views(p), watched(p), shown(p)], ['Chat | [Terminal]', false, 'terminal']);
  await socket.says({ t: 'session', session: session({ ...WEB }) });
  await room(p, true);
  assert.deepEqual([views(p), watched(p)], ['Chat | Terminal | [Browser]', true], 'back at once: it was out of reach for a moment');
  for (const later of [() => happens('pointerdown'), () => wait(11_000)]) {
    await socket.says({ t: 'session', session: session({ browser: WEB.browser }) });
    await later();
    await socket.says({ t: 'session', session: session({ ...WEB }) });
    assert.deepEqual([views(p), watched(p)], ['Chat | [Terminal] | Browser', false], 'one that opens again once the owner is at something else, or later, is offered, and moves nothing');
    await room(p, true);
    await p.tap('view-browser');
  }
  await p.tap('view-terminal');
  await room(p, true);
  await p.tap('view-browser');
  await room(p, false);
  assert.deepEqual([views(p), watched(p)], ['Chat | [Terminal] | Browser', true], 'both are in sight now');
  await p.tap('view-chat');
  assert.deepEqual([shown(p), watched(p)], ['chat', true]);
  await socket.says({ t: 'session', session: session({ browser: WEB.browser }) });
  assert.equal(watched(p), true);
  await p.close();
  await answered();
});

test('the owner stops a session on its page while its browser stands there: the view under it is there at once, and no toast tells them what they did', async () => {
  const p = await open(session({ ...WEB }));
  hub.set('/api/sessions/s', () => ({}));
  await room(p, true);
  await p.tap('view-browser');
  await p.tap('kill-session');
  await answered();
  assert.deepEqual([views(p), watched(p)], ['[Chat] | Terminal | Browser', false]);
  await socket.says({ t: 'session', session: session({ browser: WEB.browser }) });
  await socket.says({ t: 'session', session: session({ browser: WEB.browser, state: 'exited' }) });
  assert.deepEqual([calls.at(-1)?.path, ui.get().toasts], ['/api/sessions/s', []]);
  await p.close();
});

test('a page without a chat: its terminal alone has no switch, and its terminal and its browser have one', async () => {
  const p = await open(session({ role: 'supervisor' }));
  assert.equal(p.text('view-switch'), null);
  await socket.says({ t: 'session', session: session({ ...WEB, role: 'supervisor' }) });
  await room(p, true);
  assert.equal(views(p), '[Terminal] | Browser');
  await p.tap('view-browser');
  assert.deepEqual([views(p), watched(p)], ['Terminal | [Browser]', true]);
  await p.tap('view-terminal');
  assert.deepEqual([views(p), watched(p)], ['[Terminal] | Browser', false]);
  await p.close();
  await answered();
});

test('what Claude writes is there as it comes, and is not read out until it is done; as the answer it stands once, in the same place on the page', async () => {
  const at = (ms: number) => new Date(ms).toISOString(), ev = (id: number, ms: number, kind: string, data: object = {}) => ({ ...event(id, kind, data), at: at(ms) });
  const says = (id: string, ms: number, from: number, text: string, more: object = {}) => socket.says({ t: 'words', said: [{ sessionId: 's', said: [{ id, at: at(ms), from, text, ...more }] }] });
  const p = await open(session({ state: 'busy' }), [ev(1, 1000, 'hook.UserPromptSubmit', { prompt: 'go' })]);
  await says('a', 2000, 0, 'I **look** <img src=x>');
  assert.equal(p.text('chat-says'), 'I look <img src=x>', 'its Markdown is drawn, and a tag is only its letters');
  assert.deepEqual([p.props('chat-says')['aria-live'], p.props('chat-says')['data-live']], ['off', true]);
  await socket.says({ t: 'event', event: ev(2, 2000, 'hook.PreToolUse', { tool: 'Read', input: 'a.ts' }) });
  await socket.says({ t: 'event', event: ev(3, 2001, 'hook.MessageDisplay', { id: 'a', at: at(2000), text: 'I **look** <img src=x>' }) });
  assert.deepEqual([p.text('chat-heard'), p.props('chat-says')['data-live'], p.text('chat')!.match(/I look/g)!.length], ['I look <img src=x>', undefined, 1], 'done, it is told to who hears the page (written.test.ts)');
  await says('b', 4000, 0, 'Do');
  await says('b', 4000, 2, 'ne.');
  assert.match(p.text('chat')!, /goI look <img src=x>1 step.*Done\./);
  await socket.says({ t: 'event', event: ev(4, 5000, 'hook.Stop', { lastMessage: 'Done.', said: { id: 'b', at: at(4000) } }) });
  await socket.says({ t: 'session', session: session({ lastMessage: 'Done.' }) });
  assert.deepEqual([p.text('chat-answer'), p.text('chat')!.match(/Done\./g)!.length], ['Done.', 1]);
  assert.equal(p.text('chat')!.match(/I look/g)!.length, 1, 'what was said on the way stays');
  await p.close();
});

test('a turn that what works in the background began is a quiet row that says who sent it and opens to its words as text, not a prompt at the right; the card beside the conversation does not say it again', async () => {
  const p = await open(session({ lastPrompt: 'x', lastMessage: 'Good.' }), [event(1, 'hook.UserPromptSubmit', { prompt: '<agent-message from="a1">\n**Done** <img src=x>\n</agent-message>', reported: 'agent' }), event(2, 'hook.Stop', { lastMessage: 'Good.' })]);
  assert.deepEqual([p.text('chat-told'), p.text('chat-report'), p.text('chat-answer')!.endsWith('Good.')], [null, 'A background agent reported back · from a1**Done** <img src=x>', true]);
  assert.equal(p.text('session-last-prompt'), null, 'the conversation has what was said last');
  await p.close();
});

test('words that were stopped half-way, which no event tells, say that they may have been cut short, and are not said as being written', async () => {
  const says = (from: number, text: string, more: object = {}) => socket.says({ t: 'words', said: [{ sessionId: 's', said: [{ id: 'a', at: new Date(2000).toISOString(), from, text, ...more }] }] });
  const p = await open(session({ state: 'busy' }), [event(1, 'hook.UserPromptSubmit', { prompt: 'go' })]), drawn = () => [p.text('chat-stopped'), p.props('chat-says')['data-live'], p.text('chat-heard')];
  await says(0, 'Half');
  assert.deepEqual(drawn(), [null, true, '']);
  await says(4, '', { stopped: true });
  assert.deepEqual(drawn(), ['It may have been cut short here.', undefined, 'Half\nIt may have been cut short here.']);
  await says(4, ' and on.');
  assert.deepEqual(drawn().slice(0, 2), [null, true]);
  await p.close();
});

test('what is missing of the words between two steps is said beside them', async () => {
  const said = (id: number, more: object) => event(id, 'hook.MessageDisplay', { id: `m${id}`, at: '', text: 'Words.', ...more });
  for (const [more, mark, says] of [[{ cut: true }, 'chat-cut', /first 4,000 characters/], [{ lost: true }, 'chat-lost', /did not reach Fleet/], [{ stopped: true }, 'chat-stopped', /cut short/], [{ last: true }, 'chat-last', /keeps no more/]] as const) {
    const p = await open(session(), [event(1, 'hook.UserPromptSubmit', { prompt: 'go' }), said(2, more)]);
    assert.match(p.text(mark)!, says);
    assert.deepEqual(['chat-cut', 'chat-lost', 'chat-stopped', 'chat-last'].filter((x) => p.text(x) !== null), [mark]);
    await p.close();
  }
});

test('its session is gone while the owner drives its browser: what they type on for the site is nobody\'s; where they left the page themselves, their keys are theirs', async () => {
  const letter = async () => { let goes = true; await happens('keydown', { type: 'keydown', key: 'n', target: {}, stopImmediatePropagation: () => { goes = false; }, preventDefault: () => undefined }); return goes; };
  for (const [how, does] of [['gone', false], ['left', true]] as const) {
    const p = await open(session({ ...WEB, browsing: { site: 'example.com', held: true } }));
    if (!watched(p)) await p.tap('browser-chip');
    await p.lay('browser-view', { clientWidth: 800, clientHeight: 500 } as object);
    await act(async () => { pictures.frame(encodeViewFrame({ sessionId: 's', seq: 1, width: 1280, height: 800, jpeg: new Uint8Array([0xff, 0xd8]) })); });
    assert.notEqual(p.text('view-driving'), null);
    await p.focus('view-stage');
    assert.equal(await letter(), true);
    if (how === 'gone') await socket.says({ t: 'session.removed', sessionId: 's' }); else await p.show(createElement(SessionView, { id: 'another' }));
    assert.equal(p.text('browser-view'), null);
    assert.equal(await letter(), does, how);
    await wait(500);
    await happens('pointerdown', { type: 'pointerdown' });
    await p.close();
  }
});
