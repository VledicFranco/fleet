// What a session asks above its terminal, over time (UX.md rule 2): nothing that comes by itself takes the tap that was on
// its way to something else, and a suggestion that was answered does not hand its place to the next under a second tap.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, SessionInfo, Suggestion } from '@fleet/protocol';
import { ui, wsManager as store } from '../data/index.ts';
import type { Stuck } from '../kit/index.ts';
import { brought, calls, draw, hub, hubSocket, newPage, put, sentTwice, wait } from '../page.testkit.ts';
import { Asks } from './Asks.tsx';

const session = (over: object) => ({ id: 's', nodeId: 'n', name: 'api', cwd: '/w/api', accountId: 'a', role: 'worker', createdAt: '2026-01-01T00:00:00Z', ...over }) as unknown as SessionInfo;
const busy = session({ state: 'busy' }), idle = session({ state: 'idle' });
const asking = session({ state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'npm test', at: '1' } });
const suggestion = (id: number, status = 'pending') => ({ id, sessionId: 's', text: `step ${id}`, status, createdAt: '' }) as unknown as Suggestion;
let terminal = 0;
const view = (s: SessionInfo, ...suggestions: Suggestion[]) => createElement(Asks, { s, online: true, node: 'desk', account: 'main', stuck: null, suggestions, asks: null, onTerminal: () => { terminal++; } });
const sent = () => calls.map((c) => c.path.replace('/api/', ''));
beforeEach(newPage);

for (const [what, s, button, does] of [
  ['to trust its folder', session({ state: 'gate', gate: 'trust' }), 'trust-folder', 'sessions/s/trust'],
  ['to trust its folder, where no ends it', session({ state: 'gate', gate: 'trust' }), 'trust-refuse', 'sessions/s'],
  ['another account', session({ state: 'limited' }), 'limit-handoff', 'sessions/s/handoff'],
  ['a permission', asking, 'perm-1', 'sessions/s/answer'],
] as const) {
  test(`it comes to ask for ${what} under a finger: that tap answers nothing, and one made after reading does`, async () => {
    const p = await draw(view(busy));
    await wait(1000);
    await p.show(view(s));
    await wait(100);
    await p.tap(button);
    assert.deepEqual(sent(), []);
    await wait(400);
    await p.tap(button);
    assert.deepEqual(sent(), [does]);
    await p.close();
  });
}

for (const [button, does] of [['suggestion-dismiss', 'dismiss'], ['suggestion-accept', 'accept']] as const) {
  test(`two suggestions, and a second tap on «${does}»: the next one, unread, is not answered with it`, async () => {
    const p = await draw(view(idle, suggestion(1), suggestion(2)));
    await wait(500);
    await p.tap(button);
    await wait(100);
    await p.show(view(idle, suggestion(2)));
    // A finger finds the answered one there, off, until 1000 ms; then the second moves up, and is held until 1450.
    for (let at = 100; at < 1400; at += 100) {
      await p.tap(button);
      assert.deepEqual(sent(), [`suggestions/1/${does}`], `a tap ${at} ms after the first`);
      await wait(100);
    }
    await wait(100);
    await p.tap(button);
    assert.deepEqual(sent(), [`suggestions/1/${does}`, `suggestions/2/${does}`]);
    assert.equal(new Set(calls.map((c) => c.body.mark).filter(Boolean)).size, 2, 'each has a mark of its own: what the browser sends twice counts once');
    await p.close();
  });
}

test('out of usage with no other account that can take it on: it says what helps, offers no switch, and has the button for it', async () => {
  const at = (stuck: Stuck) => createElement(Asks, { s: session({ state: 'limited' }), online: true, node: 'desk', account: 'main', stuck, suggestions: [], asks: null, onTerminal: () => undefined });
  const offers = () => ['limit-handoff', 'limit-login'].filter((id) => p.text(id) !== null);
  const p = await draw(at({ says: 'No other account has usage left.' }));
  assert.equal(p.text('limit-stuck'), 'No other account has usage left.');
  assert.deepEqual(offers(), []);
  await p.show(at({ says: 'second is not logged in.', logIn: { id: 'b', name: 'second' } as AccountInfo }));
  assert.deepEqual([offers(), p.text('limit-login')], [['limit-login'], ' Log in to second']);
  await p.tap('limit-login');
  assert.deepEqual(sent(), [], 'it has just come');
  await wait(500);
  await p.tap('limit-login');
  assert.deepEqual(sent(), ['accounts/b/login']);
  // A login is no answer: one that did not open says that, as in the tray.
  hub.set('/api/accounts/b/login', () => { throw new Error('its computer is away'); });
  await p.tap('limit-login');
  assert.deepEqual([ui.get().toasts.at(-1)?.title, ui.get().toasts.at(-1)?.body], ['«Log in to second» did not work', 'its computer is away']);
  await p.close();
});

test('a permission answered, and the suggestion that takes its place: a second tap sends nothing', async () => {
  const p = await draw(view(asking, suggestion(1)));
  await wait(500);
  await p.tap('perm-1');
  await wait(100);
  await p.show(view(busy, suggestion(1)));
  await wait(920);
  assert.equal(p.text('perm-1'), null);
  await p.tap('suggestion-accept');
  assert.deepEqual(sent(), ['sessions/s/answer']);
  await wait(460);
  await p.tap('suggestion-accept');
  assert.deepEqual(sent(), ['sessions/s/answer', 'suggestions/1/accept']);
  await p.close();
});

test('F12: a suggestion that was sent, behind whose words somebody typed in that terminal before anything said it was taken, says so: its card is gone by then', async () => {
  const p = await draw(view(idle, suggestion(1))), toasts = () => ui.get().toasts.map((t) => [t.tone, t.title, t.body]), reason = 'somebody typed into its prompt box before anything said that it was taken: that box is empty now, and nothing says that Claude has it';
  await wait(500);
  hub.set('/api/suggestions/1/accept', () => ({ ok: true, accepted: false, reason }));
  await p.tap('suggestion-accept');
  await p.show(view(idle));
  assert.deepEqual([sent(), toasts()], [['suggestions/1/accept'], [['warn', 'Nothing says that it was sent', reason]]]);
  await p.show(view(idle, suggestion(2)));
  await wait(1500);
  hub.set('/api/suggestions/2/accept', () => ({ ok: true, accepted: false, queued: true }));
  await p.tap('suggestion-accept');
  assert.deepEqual([sent().length, toasts().length], [2, 1], 'one that waits in its queue is no news');
  for (const { id } of ui.get().toasts) ui.dismiss(id);
  await p.close();
});

test('F32: a yes to its folder is given once: its button stays off for as long as its computer refuses a second one, and says nothing red; one that was refused can be given again at once', async () => {
  const p = await draw(view(session({ state: 'gate', gate: 'trust' }))), yeses = () => sent().filter((x) => x === 'sessions/s/trust').length, toasts = () => ui.get().toasts.length;
  await wait(500);
  hub.set('/api/sessions/s/trust', () => { throw new Error('its computer is offline'); });
  await p.tap('trust-folder');
  assert.deepEqual([yeses(), toasts(), p.props('trust-folder').disabled], [1, 1, false]);
  hub.set('/api/sessions/s/trust', () => { if (yeses() > 2) throw new Error('It was given that yes already'); return { ok: true }; });
  for (let at = 0; at < 6900; at += 100) { await p.tap('trust-folder'); await wait(100); }
  assert.deepEqual([yeses(), toasts()], [2, 1]);
  await wait(200);
  assert.equal(p.props('trust-folder').disabled, false, 'it still asks: that yes was lost, and can be given again');
  await p.close();
});

test('a website it wants to reach is named, with what the yes that stops the asking is for', async () => {
  const p = await draw(view(session({ state: 'awaiting-permission', pendingPermission: { tool: 'the network', summary: 'files.example.com', always: 'Yes, and don\'t ask again for files.example.com', at: '1' } })));
  assert.deepEqual([p.text('perm-asked'), p.text('perm-lasting')], ['Wants to reach files.example.com', 'The yes that stops asking: «Yes, and don\'t ask again for files.example.com»']);
  assert.equal(p.props('perm-asked').className, 'asked-for asked-words asked-site', 'words, not a command');
  assert.equal(p.props('asked-lines').className, 'asked-lines open', 'and its name is never cut');
  assert.equal(p.text('perm-2'), 'Approve and stop asking');
  assert.match(p.text('permission-panel') ?? '', /^ ?Claude wants permissionWants to reach files\.example\.com/, 'its name says it under that heading, and needs the room of «for the network»');
  await p.close();
});

test('a plan that holds Fleet\'s own sentence about a website: nothing of the plan passes for Fleet\'s words, and its button claims nothing that the page was not told', async () => {
  const p = await draw(view(session({ state: 'awaiting-permission', pendingPermission: { tool: 'ExitPlanMode', summary: 'Write one file. The yes that stops asking: «Yes, and don\'t ask again for docs.example.com»', at: '1' } })));
  assert.deepEqual([p.text('perm-lasting'), p.text('perm-2')], [null, 'Approve and stop asking']);
  await p.close();
});

test('an answer given on a session\'s own page that the browser sent twice counted: nothing says that it did not go through', async () => {
  for (const [button, path, s] of [['perm-1', 'answer', asking], ['trust-folder', 'trust', session({ state: 'gate', gate: 'trust' })], ['limit-handoff', 'handoff', session({ state: 'limited' })]] as const) {
    const p = await draw(view(s));
    sentTwice(`/api/sessions/s/${path}`);
    await wait(500);
    await p.tap(button);
    await wait(100);
    assert.deepEqual([sent().filter((x) => x === `sessions/s/${path}`).length, ui.get().toasts], [1, []], button);
    await p.close();
  }
});

for (const [button, s] of [['trust-folder', session({ state: 'gate', gate: 'trust' })], ['trust-refuse', session({ state: 'gate', gate: 'trust' })], ['limit-handoff', session({ state: 'limited' })]] as const) {
  test(`«${button}» that was refused says so in the words of every answer; one that nothing came back for is not said to have failed, for nobody can tell while the page has no hub`, async () => {
    const was = globalThis.fetch, p = await draw(view(s));
    const says = () => { const t = ui.get().toasts.at(-1); return [t?.title, t?.body]; };
    try {
      await wait(500);
      for (const path of ['', '/trust', '/handoff']) hub.set(`/api/sessions/s${path}`, () => { throw new Error('its computer is away'); });
      await p.tap(button);
      assert.deepEqual(says(), ['Your answer did not go through', 'its computer is away']);
      put('fetch', async () => { throw new TypeError('Failed to fetch'); });
      for (const { id } of ui.get().toasts) ui.dismiss(id);
      await p.tap(button);
      await wait(30_000);
      assert.deepEqual(ui.get().toasts, []);
    } finally { put('fetch', was); await p.close(); }
  });
}

test('what a session asks on a decision card stands first in its own panel, and with the hub away nothing there can be answered', async () => {
  let live!: { onopen(): void; onmessage(e: { data: string }): void; onclose(e: { code: number }): void };
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { live = this as unknown as typeof live; } send() { /* a hub that listens */ } close() { /* gone */ } });
  const says = (m: object) => act(async () => live.onmessage({ data: JSON.stringify(m) }));
  await wait(10); // the page's clock starts at 0, which reads as never
  store.start();
  const p = await draw(createElement('div', { 'data-testid': 'all' }, view(session({ state: 'gate', gate: 'trust' }), suggestion(1))));
  try {
    await act(async () => live.onopen());
    await says({ t: 'fleet', nodes: [], accounts: [], sessions: [busy], events: [], suggestions: [] });
    assert.equal(p.text('asked-here'), null);
    await says({ t: 'cards', cards: [{ id: 'c', what: 'Put the new page online?', why: 'Its tests pass.', undo: 'One click.', recommend: 'now', options: [{ id: 'now', label: 'Put it online', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }], asker: { kind: 'session', name: 'api', sessionId: 's', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' }] });
    const all = p.text('all')!;
    assert.ok(all.indexOf('Put the new page online?') >= 0 && all.indexOf('Put the new page online?') < all.indexOf('do you trust this folder'), all);
    await wait(1000);
    const off = () => ['card-option-now', 'trust-folder', 'trust-refuse', 'suggestion-accept', 'suggestion-dismiss'].map((id) => p.props(id).disabled ?? false);
    assert.deepEqual(off(), [false, false, false, false, false]);
    await act(async () => live.onclose({ code: 1006 }));
    await wait(1600);
    assert.deepEqual(off(), [true, true, true, true, true]);
    await p.show(createElement('div', null, view(session({ state: 'limited' }))));
    assert.equal(p.props('limit-handoff').disabled, true);
  } finally { store.stop(); await p.close(); }
});

test('the page a login asks to open has its buttons while its terminal shows it; where nothing can be copied, the address is shown whole', async () => {
  const s = session({ state: 'gate', gate: 'login', role: 'login' }), href = 'https://claude.ai/oauth/authorize?a=1';
  const at = (link: string | null) => createElement(Asks, { s, online: true, node: 'desk', account: 'main', stuck: null, suggestions: [], asks: null, onTerminal: () => undefined, link });
  const p = await draw(at(null));
  let selected = 0;
  put('getSelection', () => ({ selectAllChildren: () => { selected++; } }));
  assert.equal(p.text('login-open'), null);
  await p.show(at(href));
  await wait(1000);
  assert.match(p.text('login-open')!, /^Open the login page\s*claude\.ai$/);
  assert.equal(p.text('login-address'), null);
  await p.tap('login-copy');
  assert.deepEqual([p.text('login-address'), selected], [href, 1]);
  // The keys that brought it are under the terminal, and a phone is scrolled down to them: it is brought into view, once.
  const banner = brought.filter((words) => words.includes('Open the login page'));
  assert.equal(banner.length, 1);
  assert.match(banner[0], /^\s*Finish the login/);
  await p.show(at(null));
  assert.equal(p.text('login-open'), null);
  await p.show(at(href));
  assert.notEqual(p.text('login-open'), null);
  assert.equal(brought.length, 1, 'the terminal was only drawn again');
  // Claude Code stands at another screen by now, whatever the terminal still shows; and a session that is no login has none.
  for (const over of [{ gate: 'onboarding' }, { role: 'worker' }, { state: 'idle', gate: null }] as Array<Partial<SessionInfo>>) {
    await p.show(createElement(Asks, { s: { ...s, ...over }, online: true, node: 'desk', account: 'main', stuck: null, suggestions: [], asks: null, onTerminal: () => undefined, link: href }));
    assert.equal(p.text('login-open'), null, JSON.stringify(over));
  }
  assert.deepEqual(sent(), []);
  await p.close();
});

test('F13: a menu that no hook told of, and whether to trust another folder, say so above the terminal, where they are answered: no button says yes to either', async () => {
  for (const [at, says] of [[{ gate: 'other' }, /Claude Code asks something in its terminal/], [{ gate: 'trust', otherFolder: true }, /Claude Code asks whether to trust another folder/]] as const) {
    const p = await draw(view(session({ state: 'gate', ...at })));
    assert.match(p.text('gate-banner') ?? '', says);
    assert.match(p.text('gate-banner') ?? '', /Answer it in the terminal/);
    assert.deepEqual([p.text('trust-folder'), p.text('trust-refuse'), p.text('gate-terminal')], [null, null, null]);
    // Its chat or its browser stands there: no word of keys that are not drawn, and the way to them.
    let went = 0;
    await p.show(createElement(Asks, { s: session({ state: 'gate', ...at }), online: true, node: 'desk', account: 'main', stuck: null, suggestions: [], asks: null, terminal: false, onTerminal: () => { went++; } }));
    assert.match(p.text('gate-banner') ?? '', /Only its terminal can answer that\.\s*Open the terminal$/);
    await wait(1100);
    await p.tap('gate-terminal');
    assert.equal(went, 1);
    await p.close();
  }
});

/** The computer of what asks, there or away. */
const desk = (online: boolean) => ({ nodes: [{ id: 'n', name: 'desk', online }] });

test('trust that was given though its reply was lost is not told as failed, nor where it asks about another folder by then; one still asked for is, once its computer would take a second yes', async () => {
  const socket = hubSocket(), trust = session({ state: 'gate', gate: 'trust' }), another = session({ state: 'gate', gate: 'trust', otherFolder: true });
  await wait(10);
  store.start();
  const p = await draw(view(trust)), said = () => ui.get().toasts.filter((x) => x.title === 'Your answer did not go through').map((x) => x.body);
  try {
    hub.set('/api/sessions/s/trust', () => { throw new TypeError('Failed to fetch'); });
    for (const [after, told] of [[busy, []], [another, []], [trust, ['No answer came back, and it is still asked: answer again.']]] as const) {
      await socket.opens({ ...desk(true), sessions: [trust] });
      await p.show(view(trust));
      await wait(1000);
      await p.tap('trust-folder');
      await socket.gone();
      await wait(1100);
      await socket.opens({ ...desk(true), sessions: [after] });
      await p.show(view(after));
      await wait(6900);
      assert.deepEqual([said(), p.text('trust-folder') === null || p.props('trust-folder').disabled], [[], true], 'its computer refuses a second yes for as long');
      await wait(1100);
      assert.deepEqual(said(), told);
    }
  } finally { store.stop(); await p.close(); }
});

for (const [what, button, path, within, was, counted] of [
  ['trust', 'trust-folder', 'trust', 8000, session({ state: 'gate', gate: 'trust' }), idle],
  ['another account', 'limit-handoff', 'handoff', 22_000, session({ state: 'limited' }), session({ state: 'busy', accountId: 'b' })],
] as const) {
  test(`${what}, answered as the hub died: until its computer is back nobody can tell, and then only what is still asked is said`, async () => {
    const socket = hubSocket();
    await wait(10);
    store.start();
    const p = await draw(view(was)), titles = () => ui.get().toasts.filter((x) => x.title === 'Your answer did not go through').length;
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    try {
      hub.set(`/api/sessions/s/${path}`, () => { throw new TypeError('Failed to fetch'); });
      for (const [after, told] of [[counted, 0], [was, 1]] as const) {
        await socket.opens({ ...desk(true), sessions: [was] });
        await wait(1000);
        await p.tap(button);
        await socket.gone();
        await wait(1100);
        await socket.opens({ ...desk(false), sessions: [was] });
        await wait(25_000);
        assert.equal(titles(), 0, 'the hub lists it as it was before');
        await socket.says({ t: 'node', node: { id: 'n', name: 'desk', online: true } });
        await wait(1000);
        await socket.says({ t: 'session', session: after });
        await wait(within);
        assert.equal(titles(), told);
      }
    } finally { store.stop(); await p.close(); }
  });
}

for (const [question, said, ...answers] of [
  ['Which login?', 'OAuth', 'No auth, open to all'], ['Who may read the bucket?', 'Only me', 'Yes, allow everybody'], ['Drop the old table?', 'Yes', 'No'],
]) {
  test(`a question of Claude's own, «${question}», has no yes here: it is shown with its answers, leads to its terminal, and is dismissed once, by a tap made after reading`, async () => {
    const summary = [question, ...[said, ...answers].map((o, i) => `${i + 1}. ${o}`)].join('\n');
    const p = await draw(view(busy));
    await wait(1000);
    await p.show(view(session({ state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary, at: '1' } })));
    assert.deepEqual(['perm-1', 'perm-2', 'perm-3', 'perm-lasting'].map((id) => p.text(id)), [null, null, null, null]);
    assert.match(p.text('permission-panel')!, /^ ?Claude asks you to choose/);
    assert.deepEqual([p.text('perm-asked'), p.props('perm-asked').className, p.text('perm-dismiss')], [summary, 'asked-for asked-words', 'Dismiss the question']);
    terminal = 0;
    for (const button of ['perm-terminal', 'perm-dismiss']) await p.tap(button);
    assert.deepEqual([terminal, sent()], [0, []], 'it has just come');
    await wait(500);
    await p.tap('perm-terminal');
    assert.deepEqual([terminal, sent()], [1, []], 'that answers nothing');
    for (let i = 0; i < 2; i++) await p.tap('perm-dismiss');
    assert.deepEqual(calls.map((c) => [c.path, c.body.choice, (c.body.asked as { tool: string }).tool]), [['/api/sessions/s/answer', 3, 'AskUserQuestion']]);
    await p.close();
  });
}
