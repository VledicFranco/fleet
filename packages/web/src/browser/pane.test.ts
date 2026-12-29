// Where a session's browser shows on its page (Pane.tsx): the chip, whether the view is open, and what becomes of the page as a browser goes by itself from the place it had there, and is back.
// What the page's switch and the keyboard make of it: session/chat.test.ts and packages/e2e/tests/view-switch.spec.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { answered, draw, happens, happensNow, newPage, seen, wait } from '../page.testkit.ts';
import { BrowserChip, usePane, watchBrowser, type Pane } from './index.ts';
import { BROWSING, fleetOf, session, socketOf } from './view.testkit.ts';

beforeEach(newPage);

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

const CLOSED = 'shop has no page open now. Its browser starts when it next needs the web.', NOT_YOURS = 'shop has no page open now. You are not driving any more. Its browser starts when it next needs the web.';
const IS_BACK = "shop's browser is open again. You are not driving any more: «Take over» drives it again.";
/** What the toasts say. */
const told = () => ui.get().toasts.map((t) => `${t.title}. ${t.body}`);
/** A session's page whose browser stands in the place of the rest: `says` what the hub tells of the session next, `covers` as the owner chooses the browser, `isOpen` whether it shows. */
async function covering() {
  const { socket, stop } = socketOf();
  let pane!: Pane;
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Probe, { onPane: (x) => { pane = x; } }));
  const covers = async () => { await act(async () => { pane.setOne(true); pane.show(true); }); };
  await covers();
  return { p, covers, pane: () => pane, isOpen: () => pane.open, says: (more: object) => socket.says({ t: 'session', session: session(more) }), async over() { await p.close(); await answered(); stop(); } };
}
const HELD = { browsing: { site: 'example.com', held: true } };

test('a browser that goes by itself from the place it had on the page says why, once, and that the hold is over; one the owner closed or left says nothing', async () => {
  const { says, covers, pane, isOpen, over } = await covering();
  try {
    await says({});
    assert.deepEqual([isOpen(), told()], [false, [CLOSED]]);
    // Read by who looks again only later: the page was put away as it went.
    await wait(9000);
    assert.deepEqual(told(), []);
    await covers(); await says(BROWSING); await seen(false); await says({}); await wait(60_000);
    assert.deepEqual(told(), [CLOSED]);
    await seen(true); await wait(9000);
    assert.deepEqual(told(), []);
    // Theirs: left for the chat, or gone with the session they stop.
    await says(BROWSING); await covers();
    await act(async () => { pane().leave(); });
    assert.equal(isOpen(), false);
    await says({ state: 'exited' });
    assert.deepEqual(told(), []);
    // Beside the chat its own place says so: no toast, and it stays.
    await says(BROWSING); await covers();
    await act(async () => { pane().setOne(false); });
    await says({});
    assert.deepEqual([isOpen(), told()], [true, []]);
  } finally { await over(); }
});

test('a browser that is back within ten seconds has its place again, and not after that', async () => {
  const { says, covers, isOpen, over } = await covering();
  try {
    for (const [ms, again] of [[1000, true], [9500, true], [10_500, false]] as const) {
      await says(BROWSING); await covers(); await says({}); await wait(ms); await says(BROWSING);
      assert.deepEqual([isOpen(), told()], [again, []], `after ${ms} ms`);
    }
  } finally { await over(); }
});

for (const did of ['pointerdown', 'touchmove', 'wheel', 'click', 'keydown', 'input', 'focusin']) {
  test(`one that is back while the owner is at something else comes over nothing, and no toast says that it is gone: ${did}`, async () => {
    const { says, isOpen, over } = await covering();
    try {
      await says({}); await happens(did); await says(BROWSING);
      assert.deepEqual([isOpen(), told()], [false, []]);
    } finally { await over(); }
  });
}

test('a scroll in the moment before the browser is back counts too: what the hub says is drawn before what the owner did is', async () => {
  const { says, isOpen, over } = await covering();
  try {
    for (const did of ['wheel', 'touchmove']) {
      await says({});
      happensNow(did); // React draws after it only once the page has nothing more urgent
      await says(BROWSING);
      assert.equal(isOpen(), false, did);
    }
  } finally { await over(); }
});

test('the browser it had joined goes, and then the session that has it: the toast says whose it was and that it closed with that one, not that it starts again by itself', async () => {
  const { socket, stop } = socketOf(), helper = session({ browser: { profile: null, join: 's2' } }), host = (more: object = {}) => ({ t: 'session', session: session({ id: 's2', name: 'market', ...more }) });
  let pane!: Pane;
  await socket.opens({ ...fleetOf(helper), sessions: [helper, host(BROWSING).session] });
  const p = await draw(createElement(Probe, { onPane: (x) => { pane = x; } }));
  try {
    await act(async () => { pane.setOne(true); pane.show(true); });
    await socket.says(host());
    assert.deepEqual([pane.open, told()], [false, ["shop has no page open now. It works in market's browser, which starts when market next needs the web."]]);
    await socket.says(host({ state: 'exited' }));
    assert.deepEqual(told(), ["shop has no page open now. It worked in market's browser, which closed with that session."]);
  } finally { await p.close(); await answered(); stop(); }
});

test('the toast of a browser that went says what is so for as long as it stands: it is back, it is the owner\'s again, its session ended', async () => {
  const { p, says, covers, isOpen, over } = await covering();
  try {
    // Back too late to have its place again, behind a hidden tab: nothing false waits there.
    await seen(false); await says({}); await wait(11_000); await says(BROWSING); await seen(true);
    assert.deepEqual([isOpen(), told()], [false, []]);
    // In the middle of a login, say: what was theirs is not any more, also once the picture is back, until it is theirs again.
    await covers(); await says(HELD); await says({});
    assert.deepEqual(told(), [NOT_YOURS]);
    await says(BROWSING);
    assert.deepEqual([isOpen(), told()], [true, [IS_BACK]]);
    await says({});
    assert.deepEqual(told(), [NOT_YOURS], 'gone again before that was read');
    await says(BROWSING); await says(HELD);
    assert.deepEqual([isOpen(), told()], [true, []]);
    // A session that ends by itself: its processes go first, and it a moment later, also where the owner pressed something meanwhile.
    for (const did of [null, 'pointerdown']) {
      await says(BROWSING); await covers(); await says({});
      if (did) await happens(did);
      await says({ state: 'exited' });
      assert.deepEqual(told(), ['shop has ended. Its browser closed with it.']);
      await wait(9000);
    }
    // One they had closed since is not told of again.
    await says(BROWSING); await covers(); await says(HELD); await says({});
    ui.dismiss(ui.get().toasts[0]!.id);
    await says(BROWSING);
    assert.deepEqual(told(), []);
    await covers(); await says({});
    assert.deepEqual(told(), [CLOSED]);
    await p.show(null);
    assert.deepEqual(told(), [], 'it goes with the page, which alone knows');
  } finally { await over(); }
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

test('a page that opens for what only its terminal can answer opens the browser that was left open only once its switch has looked, and only beside the terminal; the map\'s mark leads to it all the same', async () => {
  /** Whether its browser is open as such a page is drawn, and once the switch says whether there is room for one alone. */
  const opened = async (one: boolean, before?: () => void) => {
    const { socket, stop } = socketOf();
    let pane!: Pane;
    const Needed = () => { const { sessions } = useFleet(); pane = usePane(sessions.find((x) => x.id === 's1'), sessions, undefined, true); return createElement('button', { 'data-testid': 'looks', onClick: () => pane.setOne(one) }); };
    await socket.opens(fleetOf(session(BROWSING)));
    before?.();
    const p = await draw(createElement(Needed));
    try {
      const at = [pane.open];
      await p.tap('looks');
      at.push(pane.open);
      // From then on only the owner opens and closes it, however the window changes.
      one = !one;
      await p.tap('looks');
      return [...at, pane.open];
    } finally { await p.close(); await answered(); stop(); }
  };
  const { socket, stop } = socketOf();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Probe, { onPane: () => {} }));
  await p.tap('browser-chip'); // left open last
  await p.close(); await answered(); stop();
  assert.deepEqual(await opened(true), [false, false, false], 'it would stand in the place of the terminal');
  assert.deepEqual(await opened(false), [false, true, true], 'both have room');
  assert.deepEqual(await opened(true, () => watchBrowser('s1')), [true, true, true], 'the owner asked for it');
});
