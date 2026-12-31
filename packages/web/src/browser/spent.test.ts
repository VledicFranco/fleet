// Whose the keys are once a browser that the owner drove went, or their hold of it ended by itself (spent.ts). In a real browser, on Lysica's own terminal: packages/e2e/tests/keys-browser.spec.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { ui, views } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { answered, draw, happens, hub, newPage, refusal, wait } from '../page.testkit.ts';
import { HerBrowserView, useGoesDriven } from './index.ts';
import { BROWSING, fleetOf, handBack, HOLD, key, laidOut, Page, picture, session, socketOf, takeOver } from './view.testkit.ts';

beforeEach(newPage);

const at = (where: string) => ({ closest: (what: string) => (what === where ? {} : null), matches: (what: string) => what.split(', ').includes(where), isContentEditable: false });
/** A key or a press as the page hears of it before anything on it does, and whether it goes on from there. */
async function goesOn(what: string, more: object = {}): Promise<boolean> {
  let stopped = false;
  kept = false;
  await happens(what, { type: what, key: 'n', detail: 1, ...more, stopImmediatePropagation: () => { stopped = true; }, preventDefault: () => { kept = true; } });
  return !stopped;
}
/** Whether the browser itself does nothing for the last one of those either. */
let kept = false;
const NOWHERE = 'What you typed went nowhere', titles = () => ui.get().toasts.map((t) => t.title);

test('what the owner types on for a site as its browser goes, or their hold ends by itself, is nobody\'s: no key does anything until they press something themselves, later than what was on its way, or the key that leaves; the first says so, and any that comes once that is no longer said', async () => {
  const held = { browsing: { site: 'example.com', held: true } };
  for (const [ends, on] of [[{}, 'view-stage'], [BROWSING, 'view-stage'], [{ state: 'exited' }, 'view-hand-back']] as const) {
    const { socket, stop } = socketOf();
    await socket.opens(fleetOf(session(held)));
    const p = await draw(createElement(Page));
    try {
      await laidOut(p);
      await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 });
      await act(async () => { views.frame(picture(1)); });
      await p.focus(on);
      assert.equal(await goesOn('keydown'), true, 'the picture has it');
      await socket.says({ t: 'session', session: session(ends) });
      assert.deepEqual(titles(), [], 'nothing to say before they type on');
      for (const key of ['h', 'Tab', 'Enter', 'Escape']) assert.deepEqual([await goesOn('keydown', { key }), await goesOn('keyup', { key })], [false, false], key);
      assert.deepEqual(titles(), [NOWHERE], 'once');
      await act(async () => { ui.dismiss(ui.get().toasts[0]!.id); });
      assert.equal(await goesOn('keyup'), false);
      assert.deepEqual(titles(), []);
      assert.equal(await goesOn('keydown', { key: 'Tab' }), false);
      assert.deepEqual(titles(), [NOWHERE], 'whoever looks only now learns what helps');
      // A press that was on its way to the picture says nothing of the keys, nor does the click of a finger that went down before; what stood takes it, and it leads into no terminal and no field.
      for (const press of ['click', 'pointerdown', 'mousedown', 'click']) assert.deepEqual([await goesOn(press, { target: at('.pill') }), await goesOn(press, { target: at('.term-wrap') }), await goesOn(press, { target: at('textarea') })], [true, false, false], press);
      assert.equal(await goesOn('keydown'), false);
      await wait(500);
      assert.equal(await goesOn('click', { target: at('.term-wrap') }), false, 'the finger that went down on its way is lifted late');
      assert.deepEqual([await goesOn('keydown'), await goesOn('pointerdown'), await goesOn('click'), await goesOn('keydown')], [false, true, true, true], JSON.stringify(ends));
      assert.deepEqual(titles(), [], 'and nothing false stands there');
    } finally { await p.close(); await answered(); stop(); }
  }
});

test('they had it from the moment they took it, whatever the fleet has said of that by then', async () => {
  const { socket, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 });
    await act(async () => { views.frame(picture(1)); });
    await takeOver(p);
    await p.focus('view-stage');
    await socket.says({ t: 'session', session: session() });
    assert.equal(await goesOn('keydown'), false);
    await wait(500);
    await happens('pointerdown', { type: 'pointerdown' });
  } finally { await p.close(); await answered(); stop(); }
});

test('the keys stay the owner\'s where they handed the browser back themselves, or had the keys elsewhere as it went; and are theirs again by F6, or by a press of what reads a page aloud', async () => {
  const held = { browsing: { site: 'example.com', held: true } };
  for (const [how, does] of [['handed back', true], ['the keys were elsewhere', true], ['F6', false], ['read aloud', false]] as const) {
    const { socket, stop } = socketOf();
    hub.set(HOLD, (body) => ({ held: body.on }));
    await socket.opens(fleetOf(session(held)));
    const p = await draw(createElement(Page));
    try {
      await laidOut(p);
      await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 });
      await act(async () => { views.frame(picture(1)); });
      await p.focus(how === 'the keys were elsewhere' ? null : 'view-stage');
      if (how === 'handed back') await handBack(p);
      await socket.says({ t: 'session', session: session(BROWSING) });
      assert.equal(await goesOn('keydown'), does, how);
      if (how === 'F6') assert.deepEqual([await goesOn('keydown', { key: 'F6', repeat: true }), await goesOn('keydown', { key: 'F6' }), kept], [false, true, true], 'and the browser takes the keys nowhere with it');
      if (how === 'read aloud') assert.equal(await goesOn('click', { detail: 0 }), true);
      assert.equal(await goesOn('keydown'), true, how);
    } finally { await p.close(); await answered(); stop(); }
  }
});

test('their hold goes on once its computer is back after a moment, or its page can be watched again: with the keys still in the view they are its page\'s again, whatever was typed meanwhile; where they are not in it any more they wait for a press', async () => {
  const held = { browsing: { site: 'example.com', held: true } }, fleet = (online: boolean) => ({ t: 'fleet', ...fleetOf(session(held), online), accounts: [], events: [], suggestions: [] });
  const looks = { t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 };
  for (const [how, goes, back, types, stays] of [
    ['its computer is away', fleet(false), fleet(true), false, true],
    ['typed right through it', fleet(false), fleet(true), true, true],
    ['its page cannot be watched', { t: 'view.error', sessionId: 's1', message: 'The page did not answer.' }, looks, true, true],
    ['the line they typed in went', fleet(false), fleet(true), true, false],
  ] as const) {
    const { socket, inputs, stop } = socketOf();
    await socket.opens(fleetOf(session(held)));
    const p = await draw(createElement(Page));
    try {
      await laidOut(p);
      await socket.says(looks);
      await act(async () => { views.frame(picture(1)); });
      await p.focus('view-stage');
      await socket.says(goes);
      assert.equal(p.text('view-driving'), null, how);
      if (types) assert.deepEqual([await goesOn('keydown'), titles()], [false, [NOWHERE]], how);
      if (!stays) await p.focus(null);
      await socket.says(back);
      assert.notEqual(p.text('view-driving'), null, how);
      assert.deepEqual([await goesOn('keydown', { key: 'a' }), titles()], [stays, stays ? [] : [NOWHERE]], how);
      if (stays) { await p.fire('view-stage', 'onKeyDown', key('a')); assert.deepEqual(inputs().at(-1), { k: 'key', down: true, key: 'a' }, how); }
      await wait(500);
      await happens('pointerdown', { type: 'pointerdown' });
    } finally { await p.close(); await answered(); stop(); }
  }
});

test('a hold that is refused, or that nobody answers, was never theirs: who asked for it by its button goes on with their keys, and only what they typed into its page meanwhile is nobody\'s', async () => {
  for (const [on, does, answers] of [['view-take-over', true, true], ['view-stage', false, true], ['view-take-over', true, false], ['view-stage', false, false]] as const) {
    const { socket, stop } = socketOf();
    let refuse = () => undefined as void;
    hub.set(HOLD, () => new Promise((_, no) => { refuse = () => no(refusal('Lysica works in it under a rule of yours')); }));
    await socket.opens(fleetOf(session(BROWSING)));
    const p = await draw(createElement(Page));
    try {
      await laidOut(p);
      await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 });
      await act(async () => { views.frame(picture(1)); });
      await p.focus('view-take-over');
      await takeOver(p);
      assert.notEqual(p.text('view-driving'), null, 'as asked for');
      await p.focus(on === 'view-stage' ? on : 'view-hand-back');
      // (As the time for an answer runs out the hub says something else of that session, too.)
      if (answers) { await act(async () => { refuse(); }); await answered(); } else await act(async () => { await wait(5100); await socket.says({ t: 'session', session: session({ ...BROWSING, lastMessage: 'a word' }) }); });
      assert.equal(p.text('view-driving'), null);
      assert.equal(await goesOn('keydown', { key: 'Tab' }), does, `${on}, ${answers}`);
      assert.deepEqual(titles(), [...(answers ? ['shop keeps its browser'] : []), ...(does ? [] : [NOWHERE])]);
      await wait(500);
      await happens('pointerdown', { type: 'pointerdown' });
      await act(async () => { for (const x of ui.get().toasts) ui.dismiss(x.id); });
    } finally { await p.close(); await answered(); stop(); }
  }
});

test('the view over Lysica\'s page goes in the same drawing as the word that her computer is away, or that she is gone or has another session: what is typed on is nobody\'s; closed by the owner, or as the session of the page under it is gone, the keys are theirs', async () => {
  const hers = { role: 'supervisor', browsing: { site: 'example.com', held: true } };
  // As her page has her: not while her computer is away. Under it the page of another session, which stands somewhere else.
  const Her = () => { const f = useFleet(); useGoesDriven('under', f.sessions.find((x) => x.id === 'under')?.id); return createElement(HerBrowserView, { session: f.nodes[0]?.online ? f.sessions.find((x) => x.id !== 'under') : undefined }); };
  for (const [how, goes, does] of [
    ['her computer is away', { t: 'fleet', ...fleetOf(session(hers), false), accounts: [], events: [], suggestions: [] }, false],
    ['she is gone', { t: 'session.removed', sessionId: 's1' }, false],
    ['another session', { t: 'fleet', ...fleetOf(session({ ...hers, id: 's2' })), accounts: [], events: [], suggestions: [] }, false],
    ['closed by the owner', null, true],
    ['the page under it', { t: 'session.removed', sessionId: 'under' }, true],
  ] as const) {
    const { socket, stop } = socketOf();
    await socket.opens({ ...fleetOf(session(hers)), sessions: [session(hers), session({ id: 'under' })] });
    await act(async () => { ui.open({ kind: 'her-browser' }); });
    const p = await draw(createElement(Her));
    try {
      await laidOut(p);
      await socket.says({ t: 'view.state', sessionId: 's1', open: true, url: 'https://www.example.com/', title: 'Shop', tabs: 1 });
      await act(async () => { views.frame(picture(1)); });
      await p.focus('view-stage');
      assert.equal(await goesOn('keydown'), true, 'the picture has it');
      if (goes) await socket.says(goes); else await act(async () => { ui.close(); });
      assert.deepEqual([p.text('browser-view') !== null, p.text('view-driving') !== null], [how === 'another session' || how === 'the page under it', how === 'the page under it'], how);
      assert.deepEqual([await goesOn('keydown'), titles()], [does, does ? [] : [NOWHERE]], how);
      await wait(500);
      await happens('pointerdown', { type: 'pointerdown' });
    } finally { await act(async () => { ui.close(); }); await p.close(); await answered(); stop(); }
  }
});
