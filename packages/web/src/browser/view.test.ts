// A session's browser on a page without a browser: it is watched only while it is in sight, taken over and handed back
// with one button each, and while the owner holds it their keys and pointer go to its page and to nothing else.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { ui, views } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { answered, calls, draw, frames, happens, hub, newPage, refusal, seen, sleeps, wait } from '../page.testkit.ts';
import { BrowserChip, BrowserView, HerBrowserButton, HerBrowserView, usePane, watchBrowser, type Pane } from './index.ts';
import { BROWSING, fleetOf, HOLD, key, laidOut, Page, picture, pointer, session, socketOf } from './view.testkit.ts';

beforeEach(newPage);

test('a browser is watched only while its view is in sight: a pane put away or a hidden tab lets the node stop, and coming back is silent', async () => {
  const { socket, sent, stop } = socketOf();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await p.lay('browser-view', { clientWidth: 0, clientHeight: 0 } as object);
    assert.deepEqual(sent.filter((m) => m.t.startsWith('view.')), [], 'a view the stylesheet put away watches nothing');
    await laidOut(p);
    assert.deepEqual(sent.at(-1), { t: 'view.attach', sessionId: 's1' });
    assert.equal(p.text('view-state'), 'connecting');
    assert.match(p.text('view-empty') ?? '', /Opening shop's browser/);
    await act(async () => { views.frame(picture(1)); });
    assert.equal(p.text('view-state'), 'live');
    assert.equal(p.text('view-empty'), null, 'the picture has the place');
    await seen(false);
    assert.deepEqual(sent.at(-1), { t: 'view.detach', sessionId: 's1' }, 'nobody looks: the node takes no more pictures');
    await seen(true);
    assert.deepEqual(sent.at(-1), { t: 'view.attach', sessionId: 's1' });
    assert.equal(p.text('view-state'), 'live', 'the picture of before stays until the next: nothing flickers');
    await p.close(); await answered();
    assert.deepEqual(sent.at(-1), { t: 'view.detach', sessionId: 's1' });
  } finally { stop(); }
});

test('each state says what is happening in words, with one thing to do at most', async () => {
  const { socket, stop } = socketOf();
  await socket.opens(fleetOf(session()));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    assert.equal(p.text('view-empty'), 'shop has no page open now.Its browser starts when it next needs the web.');
    assert.equal(p.props('view-take-over').disabled, true, 'nothing to take over yet');
    assert.equal(p.text('view-again'), null);
    await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: `https://www.example.com/orders?q=${'a'.repeat(1500)}`, title: 'Orders', tabs: 3 });
    assert.match(p.text('view-empty') ?? '', /Opening shop's browser/);
    const address = p.text('view-address') ?? '';
    assert.match(address, /^example\.com\/orders\?q=a+…a+$/);
    assert.ok(address.length < 60, 'never the raw address');
    assert.equal(p.text('view-title'), 'Orders');
    assert.equal(p.text('view-tabs'), '3 tabs');
    await socket.says({ t: 'view.error', sessionId: 's1', message: 'Its computer runs an older Fleet, which shows no browser.' });
    assert.equal(p.text('view-empty'), 'shop\'s browser cannot be watched.Its computer runs an older Fleet, which shows no browser. Try again');
    await socket.says({ t: 'view.error', sessionId: 's1', message: 'The Fleet on its computer is too old to show a browser. Update it there.' });
    assert.equal(p.text('view-empty'), 'shop\'s browser cannot be watched.The Fleet on its computer is too old to show a browser. Update it there.', 'asking again would change nothing: no button');
    // Its computer went away while it was watched: the hub's word, before the fleet's. The view waits; nothing is asked of the owner.
    await socket.says({ t: 'view.error', sessionId: 's1', message: 'Its computer is not connected. The picture comes back when it is.' });
    assert.equal(p.props('browser-view')['data-phase'], 'away');
    assert.match(p.text('view-empty') ?? '', /^laptop is offline\./);
    assert.equal(p.text('view-again'), null);
    await act(async () => { views.frame(picture(1)); });
    assert.equal(p.props('browser-view')['data-phase'], 'live', 'back by itself');
    await socket.says({ t: 'node', node: { id: 'n1', name: 'laptop', online: false, roots: [] } });
    assert.match(p.text('view-empty') ?? '', /^laptop is offline\./);
    // A browser that closed by itself reads as normal.
    await socket.says({ t: 'node', node: { id: 'n1', name: 'laptop', online: true, roots: [] } });
    await socket.says({ t: 'view.state', sessionId: 's1', open: false });
    assert.equal(p.props('browser-view')['data-phase'], 'closed');
    assert.match(p.text('view-empty') ?? '', /^shop has no page open now\./);
  } finally { await p.close(); await answered(); stop(); }
});

test('W-2 AC-3: Take over holds the browser at once and says who waits; keys and the pointer go to its page only then; Hand back gives it back, and Esc does not', async () => {
  const { socket, sent, inputs, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    // Not held: the picture is only looked at, whatever the mouse does over it, and a mouse has no button to make it larger.
    await p.fire('view-canvas', 'onPointerDown', pointer(320, 100));
    await p.fire('view-canvas', 'onPointerMove', pointer(330, 110));
    await p.fire('view-canvas', 'onPointerUp', pointer(330, 110));
    await p.fire('view-stage', 'onKeyDown', key('a'));
    await frames(1);
    assert.deepEqual(inputs(), []);
    assert.equal(p.text('view-zoom'), null);
    assert.equal(p.text('view-hand-back'), null);

    await p.tap('view-take-over'); await answered();
    assert.deepEqual(calls.at(-1)?.body, { on: true });
    assert.equal(p.text('view-driving'), 'You are driving. shop waits.', 'said at once, before the fleet has said so');
    assert.equal(p.text('view-take-over'), null);
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    assert.equal(p.text('view-state'), 'you are driving');

    await p.fire('view-canvas', 'onPointerDown', pointer(320, 100));
    await p.fire('view-canvas', 'onPointerUp', pointer(320, 100));
    assert.deepEqual(inputs(), [{ k: 'move', x: 0.5, y: 0.25 }, { k: 'down', x: 0.5, y: 0.25, button: 0 }, { k: 'up', x: 0.5, y: 0.25, button: 0 }]);
    // Moves: one per drawing of the page.
    for (const x of [64, 128, 192]) await p.fire('view-canvas', 'onPointerMove', pointer(x, 200));
    assert.equal(inputs().length, 3, 'none before the page is drawn');
    await frames(1);
    assert.deepEqual(inputs().slice(3), [{ k: 'move', x: 0.3, y: 0.5 }]);

    // Every key is the page's, Esc too, and no shortcut of Fleet's hears it.
    const esc = key('Escape');
    await p.fire('view-stage', 'onKeyDown', esc);
    await p.fire('view-stage', 'onKeyUp', key('Escape'));
    assert.deepEqual(inputs().slice(4), [{ k: 'key', down: true, key: 'Escape' }, { k: 'key', down: false, key: 'Escape' }]);
    assert.deepEqual([esc.stopped, esc.prevented], [1, 1]);
    assert.equal(calls.filter((c) => c.path === HOLD).length, 1, 'Esc reaches the page: it hands nothing back');
    assert.notEqual(p.text('view-driving'), null);
    // A paste is text; the keys that made it are not sent as letters.
    const v = key('v', { ctrlKey: true });
    await p.fire('view-stage', 'onKeyDown', v);
    await p.fire('view-stage', 'onPaste', { preventDefault: () => undefined, clipboardData: { getData: () => 'hello there' } });
    assert.deepEqual(inputs().slice(6), [{ k: 'text', text: 'hello there' }]);
    assert.equal(v.stopped, 1);
    // F6 leaves the picture, as it leaves a terminal: it is not the page's.
    await p.fire('view-stage', 'onKeyDown', key('F6'));
    assert.equal(inputs().length, 7);
    // Back, forward and again are there while it is held.
    await p.tap('view-back');
    await p.tap('view-reload');
    assert.deepEqual(inputs().slice(7), [{ k: 'go', to: 'back' }, { k: 'go', to: 'reload' }]);

    await p.tap('view-hand-back'); await answered();
    assert.deepEqual(calls.at(-1), { at: calls.at(-1)!.at, path: HOLD, body: { on: false } });
    assert.equal(p.text('view-driving'), null);
    assert.notEqual(p.text('view-take-over'), null);
    await socket.says({ t: 'session', session: session(BROWSING) });
    const before = sent.length;
    await p.fire('view-stage', 'onKeyDown', key('a'));
    assert.equal(sent.length, before, 'handed back: the keys are Fleet\'s again');
  } finally { await p.close(); await answered(); stop(); }
});

test('W-2 AC-3: a hold the hub refuses is taken back and said; one the fleet ended by itself shows as ended, and is not this view\'s to hand back after', async () => {
  const { socket, stop } = socketOf();
  hub.set(HOLD, () => { throw refusal('Lysica works in it under a rule of yours'); });
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    await p.tap('view-take-over'); await answered();
    await wait(50);
    assert.equal(p.text('view-driving'), null);
    assert.deepEqual(ui.get().toasts.map((t) => [t.title, t.body]), [['shop keeps its browser', 'Lysica works in it under a rule of yours']]);
    // Taken, and then ended by the fleet (three minutes without a move, or the last watcher left).
    hub.set(HOLD, (body) => ({ held: body.on }));
    await p.tap('view-take-over'); await answered();
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    assert.notEqual(p.text('view-driving'), null);
    await socket.says({ t: 'session', session: session(BROWSING) });
    assert.equal(p.text('view-driving'), null, 'the fleet\'s word corrects the button');
    assert.notEqual(p.text('view-take-over'), null);
    // The owner takes it on another device: that hold is not this view's, and closing this view does not end it.
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    assert.notEqual(p.text('view-driving'), null);
    const holds = calls.filter((c) => c.path === HOLD).length;
    await p.close(); await answered();
    assert.equal(calls.filter((c) => c.path === HOLD).length, holds, 'a hold that ran out by itself is handed back by no view');
  } finally { stop(); }
});

test('W-2 AC-3: the end of a hold is counted down in its last half minute only, a move begins it anew, and closing the view hands the browser back', async () => {
  const { socket, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    await p.tap('view-take-over'); await answered();
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    await sleeps(120_000);
    await wait(1000);
    assert.equal(p.text('view-left'), null, 'quiet for the first two and a half minutes');
    await sleeps(40_000);
    await wait(1000);
    assert.match(p.text('view-left') ?? '', /^1\d s$/);
    assert.match(p.text('view-driving') ?? '', /^In 1\d s shop has it back, unless you go on\.$/);
    assert.equal(p.props('view-driving').title, p.text('view-driving'), 'cut where it has no room, it is read whole where the pointer rests on it');
    await p.fire('view-stage', 'onKeyDown', key('a'));
    await wait(1000);
    assert.equal(p.text('view-left'), null, 'the owner went on');
    const holds = calls.filter((c) => c.path === HOLD).length;
    await p.close(); await answered();
    assert.deepEqual(calls.filter((c) => c.path === HOLD).slice(holds).map((c) => c.body), [{ on: false }]);
  } finally { stop(); }
});

test('W-2 AC-3: a hold outlasts a look away: behind a hidden tab the view goes on watching and hands nothing back, so a code read in another app can be typed; the page going away hands it back', async () => {
  const { socket, sent, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    await p.tap('view-take-over'); await answered();
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    const holds = calls.filter((c) => c.path === HOLD).length, told = () => sent.filter((m) => m.t === 'view.attach' || m.t === 'view.detach').length, said = told();
    await seen(false);
    await answered();
    assert.equal(told(), said, 'still a viewer: no view.detach');
    assert.equal(calls.filter((c) => c.path === HOLD).length, holds, 'and nothing is handed back');
    await seen(true);
    assert.notEqual(p.text('view-driving'), null, 'back, they drive on');
    assert.equal(told(), said);
    // The page itself goes away.
    await happens('pagehide');
    await answered();
    assert.deepEqual(calls.filter((c) => c.path === HOLD).slice(holds).map((c) => c.body), [{ on: false }]);
  } finally { await p.close(); await answered(); stop(); }
});

test('W-2 AC-3: no key stays down in the watched page: one that is down when the keys leave the picture, or when the browser is handed back, comes up', async () => {
  const { socket, inputs, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    await p.tap('view-take-over'); await answered();
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    const up = (k: string) => ({ k: 'key', down: false, key: k });
    // Shift and a go down, a comes up, and the keys leave the picture (another window, another field).
    await p.fire('view-stage', 'onKeyDown', key('Shift'));
    await p.fire('view-stage', 'onKeyDown', key('a'));
    await p.fire('view-stage', 'onKeyUp', key('a'));
    await p.fire('view-stage', 'onBlur', {});
    assert.deepEqual(inputs().slice(3), [up('Shift')], 'the one still down, and not the one that came up');
    await p.fire('view-stage', 'onBlur', {});
    assert.equal(inputs().length, 4, 'once');
    // Control is down as the owner hands back: it comes up first, while the browser is still theirs.
    await p.fire('view-stage', 'onKeyDown', key('Control'));
    const before = calls.length;
    await p.tap('view-hand-back'); await answered();
    assert.deepEqual(inputs().slice(5), [up('Control')]);
    assert.deepEqual(calls.slice(before).map((c) => c.body), [{ on: false }]);
    // A letter that went down with Shift comes up without it: it is let go of under the name it went down with.
    await p.tap('view-take-over'); await answered();
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    const from = inputs().length;
    await p.fire('view-stage', 'onKeyDown', key('Shift'));
    await p.fire('view-stage', 'onKeyDown', key('A'));
    await p.fire('view-stage', 'onKeyUp', key('Shift'));
    await p.fire('view-stage', 'onKeyUp', key('a'));
    assert.deepEqual(inputs().slice(from + 2), [up('Shift'), up('A')]);
    await p.fire('view-stage', 'onBlur', {});
    assert.equal(inputs().length, from + 4, 'none is left down');
  } finally { await p.close(); await answered(); stop(); }
});

test('«Add an agent to this browser» opens New session on that computer with this browser chosen (ADR-040 §6)', async () => {
  const { socket, stop } = socketOf();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await p.tap('view-add-agent');
    assert.deepEqual(ui.get().dialog, { kind: 'new-session', nodeId: 'n1', join: 's1' });
  } finally { ui.close(); await p.close(); stop(); }
});

/** A session's page as far as its browser goes: the chip, and whether the view is open. The page's switch: session/chat.test.ts. */
function Probe({ onPane }: { onPane: (p: Pane) => void }) {
  const { sessions } = useFleet(), s = sessions.find((x) => x.id === 's1'), pane = usePane(s, sessions);
  onPane(pane);
  return s ? createElement('div', null, createElement(BrowserChip, { session: s, node: 'laptop', pane }), pane.open ? createElement('i', { 'data-testid': 'open' }, 'open') : null) : null;
}

test('W-2 AC-1: the chip on a session\'s page is live while its browser is open and opens the view; a browser that opens meanwhile moves nothing', async () => {
  const { socket, stop } = socketOf();
  let pane!: Pane;
  await socket.opens(fleetOf(session()));
  const p = await draw(createElement(Probe, { onPane: (x) => { pane = x; } }));
  try {
    assert.equal(p.text('session-browser'), null, 'a browser nobody opened asks no room on the page');
    assert.equal(pane.offered, false, 'nothing to switch to yet');
    assert.equal(pane.open, false);
    await socket.says({ t: 'session', session: session(BROWSING) });
    assert.equal(p.text('session-browser'), 'example.com');
    assert.equal(p.props('session-browser')['data-site'], 'example.com');
    assert.match(String(p.props('browser-chip').className), /\blive\b/, 'it moves once, and offers');
    assert.equal(p.text('open'), null, 'the page is as the owner left it');
    assert.equal(pane.offered, true);
    await p.tap('browser-chip');
    assert.equal(p.text('open'), 'open');
    assert.equal(p.props('browser-chip')['aria-pressed'], true);
    await p.tap('browser-chip');
    assert.equal(p.text('open'), null);
    await p.tap('browser-chip');
    assert.equal(p.text('open'), 'open');
  } finally { await p.close(); await answered(); stop(); }
});

test('a browser that goes by itself from the place it had on the page says why, once, and that the hold is over; soon back, it has that place again unless the owner chose since; one they closed or left says nothing', async () => {
  const { socket, stop } = socketOf(), HELD = { browsing: { site: 'example.com', held: true } };
  let pane!: Pane;
  const says = async (more: object) => { await socket.says({ t: 'session', session: session(more) }); };
  const told = () => ui.get().toasts.map((t) => `${t.title}. ${t.body}`), CLOSED = 'shop has no page open now. Its browser starts when it next needs the web.';
  const covers = async () => { await act(async () => { pane.setOne(true); pane.show(true); }); };
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Probe, { onPane: (x) => { pane = x; } }));
  try {
    await covers();
    await says({});
    assert.deepEqual([pane.open, told()], [false, [CLOSED]]);
    // It was out of reach for a moment: there again, and nothing false stands beside it.
    await wait(4000);
    await says(BROWSING);
    assert.deepEqual([pane.open, told()], [true, []]);
    // In the middle of a login, say: what was theirs is not any more, also once the picture is back.
    await says(HELD);
    await says({});
    assert.deepEqual(told(), ['shop has no page open now. You are not driving any more. Its browser starts when it next needs the web.']);
    await says(BROWSING);
    assert.deepEqual([pane.open, told()], [true, ["shop's browser is open again. You are not driving any more: «Take over» drives it again."]]);
    // Read by who looks again only later: the page was put away as it went.
    await seen(false);
    await says({});
    await wait(60_000);
    assert.deepEqual(told(), [CLOSED]);
    await seen(true);
    await wait(9000);
    assert.deepEqual(told(), []);
    await says(BROWSING);
    assert.equal(pane.open, false, 'back too late to come over what the owner is at now');
    // They chose since.
    await covers();
    await says({});
    await act(async () => { pane.show(false); });
    await says(BROWSING);
    assert.equal(pane.open, false);
    await wait(9000);
    // Theirs: left for the chat, or closed by them, or gone with the session they stop.
    await says({});
    await says(BROWSING);
    await covers();
    await act(async () => { pane.leave(); });
    assert.equal(pane.open, false);
    await says({ state: 'exited' });
    assert.deepEqual(told(), []);
    // A session that ends by itself: its processes go first, and it a moment later.
    await says(BROWSING);
    await covers();
    await says({});
    await says({ state: 'exited' });
    assert.deepEqual(told(), ['shop has ended. Its browser closed with it.']);
    await wait(9000);
    // Beside the chat its own place says so: no toast, and it stays.
    await says(BROWSING);
    await covers();
    await act(async () => { pane.setOne(false); });
    await says({});
    assert.deepEqual([pane.open, told()], [true, []]);
  } finally { await p.close(); await answered(); stop(); }
});

test('the view opens by itself only where this device left it open last and a browser is open, or the map\'s mark led there', async () => {
  /** Whether that session's page opens with its browser; `then`: what the owner presses on it before they leave. */
  const opened = async (s: SessionInfo, before?: () => void, then?: string) => {
    const { socket, stop } = socketOf();
    let pane!: Pane;
    await socket.opens(fleetOf(s));
    before?.();
    const p = await draw(createElement(Probe, { onPane: (x) => { pane = x; } }));
    try { const { open } = pane; if (then) await p.tap(then); return { open }; } finally { await p.close(); await answered(); stop(); }
  };
  assert.equal((await opened(session(BROWSING))).open, false, 'off until asked');
  await opened(session(BROWSING), undefined, 'browser-chip');
  assert.equal((await opened(session(BROWSING))).open, true, 'left open last time, and something is in it');
  assert.equal((await opened(session())).open, false, 'left open last time, but its browser is not open: the terminal has the room');
  await opened(session(BROWSING), undefined, 'browser-chip');
  assert.equal((await opened(session(BROWSING))).open, false);
  assert.equal((await opened(session(BROWSING), () => watchBrowser('s1'))).open, true, 'the mark on the map leads to the picture');
  assert.equal((await opened(session(BROWSING))).open, false, 'once');
  assert.equal((await opened(session({ browser: undefined }), () => watchBrowser('s1'))).open, false, 'a session without a browser has none to show');
});

test('ADR-040 §6: a session that joined another\'s browser shows that one browser: its view says whose it is, and taking it over makes both wait', async () => {
  const { socket, sent, stop } = socketOf();
  const guest = session({ id: 's2', name: 'helper', browser: { profile: null, join: 's1' } });
  await socket.opens({ nodes: [{ id: 'n1', name: 'laptop', online: true, roots: [] }], sessions: [session(BROWSING), guest] });
  const Guest = () => { const s = useFleet().sessions.find((x) => x.id === 's2'); return s ? createElement(BrowserView, { session: s }) : null; };
  const p = await draw(createElement(Guest));
  try {
    await laidOut(p);
    assert.deepEqual(sent.at(-1), { t: 'view.attach', sessionId: 's1' }, 'the hub takes either id; the page asks with the host\'s, so two views of one browser are one watch');
    await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/prices', title: 'Prices', tabs: 1 });
    await act(async () => { views.frame(picture(1)); });
    assert.equal(p.props('browser-view')['data-phase'], 'live');
    assert.equal(p.text('view-host'), 'shop\'s browser · ');
    assert.equal(p.text('view-title'), 'shop\'s browser · Prices');
    hub.set(HOLD, (body) => ({ held: body.on }));
    await p.tap('view-take-over'); await answered();
    assert.deepEqual(calls.filter((c) => c.path === HOLD).map((c) => c.body), [{ on: true }], 'held by the host\'s id too');
    assert.equal(p.text('view-driving'), 'You are driving. helper and shop wait.');
    assert.equal(p.props('view-driving').title, 'You are driving. helper and shop wait.');
    // Both have it back, when the owner leaves it be.
    await socket.says({ t: 'session', session: session({ browsing: { site: 'example.com', held: true } }) });
    await sleeps(120_000);
    await wait(1000);
    await sleeps(40_000);
    await wait(1000);
    assert.match(p.text('view-driving') ?? '', /^In 1\d s helper and shop have it back, unless you go on\.$/);
  } finally { await p.close(); await answered(); stop(); }
});

test('W-2 AC-1: Lysica\'s button comes with her first page; a view the owner opened stays through her browser closing, and none opens by itself', async () => {
  const { socket, stop } = socketOf();
  await socket.opens(fleetOf(session({ role: 'supervisor' })));
  // As her page draws the two: the button behind her own tab, the view apart from it (lysica/LysicaView.tsx).
  const Her = () => { const s = useFleet().sessions.find((x) => x.id === 's1'); return createElement('div', null, createElement(HerBrowserButton, { session: s }), createElement(HerBrowserView, { session: s })); };
  const p = await draw(createElement(Her));
  const view = () => p.text('her-browser-view');
  try {
    assert.equal(p.text('her-browser'), null, 'a browser she never opened asks no room on her page');
    await socket.says({ t: 'session', session: session({ role: 'supervisor', ...BROWSING }) });
    assert.match(p.text('her-browser') ?? '', /example\.com/);
    assert.equal(view(), null, 'off until pressed');
    await p.tap('her-browser');
    assert.notEqual(view(), null);
    assert.deepEqual(ui.get().dialog, { kind: 'her-browser' }, 'one of the app\'s dialogs: Escape and Back are its own while it is open, and not the page\'s under it');
    await socket.says({ t: 'session', session: session({ role: 'supervisor' }) });
    assert.equal(p.text('her-browser'), null);
    assert.notEqual(view(), null, 'the view stays, and says itself that no page is open');
    await p.tap('modal-close');
    assert.equal(view(), null);
    assert.equal(ui.get().dialog, null);
    await socket.says({ t: 'session', session: session({ role: 'supervisor', ...BROWSING }) });
    assert.notEqual(p.text('her-browser'), null);
    assert.equal(view(), null, 'nothing opens unasked');
    // It goes with her: once she is gone nobody draws it, and a dialog that stayed open would keep the page out of reach.
    await p.tap('her-browser');
    assert.notEqual(view(), null);
    await socket.says({ t: 'session.removed', sessionId: 's1' });
    assert.deepEqual([view(), ui.get().dialog], [null, null]);
    // One dialog at a time: another opened from the view takes its place, and none opens by itself as that one closes.
    await socket.says({ t: 'session', session: session({ role: 'supervisor', ...BROWSING }) });
    await p.tap('her-browser');
    assert.notEqual(view(), null);
    await act(async () => { ui.open({ kind: 'shortcuts' }); });
    assert.equal(view(), null, 'hers is not drawn under another');
    await act(async () => { ui.close(); });
    assert.deepEqual([view(), ui.get().dialog], [null, null]);
    // It goes with her page: closed as the page goes, it is not found open by the next one. Another dialog is not hers to close.
    await p.tap('her-browser');
    assert.notEqual(view(), null);
    await p.show(null);
    assert.equal(ui.get().dialog, null);
    await p.show(createElement(Her));
    await act(async () => { ui.open({ kind: 'shortcuts' }); });
    await p.show(null);
    assert.deepEqual(ui.get().dialog, { kind: 'shortcuts' });
  } finally { ui.close(); await p.close(); await answered(); stop(); }
});
