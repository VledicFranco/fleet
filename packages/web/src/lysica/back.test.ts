// A page that comes back asks the hub what another device showed meanwhile (A-25, ADR-041 (14); over.ts, `useHere`). Until that is answered what stood over her line as the page was left stands
// there still, for a card's answers that wait over it would else drop and rise under the finger, and nothing else comes. What is laid and counted once it is answered: over.test.ts, marked.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { answered, cut, hub, seen as looked, wait } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { fleet, fresh, her, open, OUTSIDE, press, says, stop, takes } from './pane.testkit.ts';

const AT = '2026-01-01T00:00:00Z', NEW = 'New from Lysica', DOCS = 'The docs are stale.';
/** Longer than has room there: it counts as seen by nobody. */
const LONG = 'The login page is done: it sends the password again, and tells who has none that they have none.';
const seen = { is: (id: number) => localStorage.setItem('fleet.lysica.seen', String(id)), now: () => Number(localStorage.getItem('fleet.lysica.seen')) };
/** The hub: her newest reply, what of it is on ended work that nobody has seen, and her log. */
const holds = (id: number, text: string, ofWork: boolean, events: object[] = []) => {
  hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id, at: AT, text }, endedWork: ofWork ? [{ id, at: AT, text, tasks: [1] }] : [] }));
  hub.set('/api/sessions/l/events', () => ({ events }));
};
const took = (id: number, prompt: string, sentBy: string) => ({ id, at: AT, kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt, sentBy } });
/** The hub answers once this is called: that the owner saw her replies up to `id`. */
const late = () => { let tells = (_: number) => undefined as void; hub.set('/api/state', () => new Promise((yes) => { tells = (id) => yes({ values: { 'lysica.seen': id } }); })); return (id: number) => { tells(id); return answered(); }; };

beforeEach(() => { fresh(); location.hash = '#/'; });

test('A-25 AC-6, AC-8: words of hers that are cut over her line stay there while the hub is out of reach and until it answers; what came meanwhile is laid after that, and only what another device showed goes', async () => {
  for (const ofWork of [true, false]) for (const theirs of [40, 60]) {
    fresh();
    holds(60, LONG, ofWork, ofWork ? [] : [took(59, 'is it green?', 'human'), stop(60, LONG)]);
    cut.add(LONG);
    seen.is(40);
    const p = await open({ alone: true }), over = () => [p.text('lys-said'), seen.now()];
    await wait(50);
    assert.deepEqual(over(), [LONG, 40]);
    await looked(false);
    await takes(61, 'and the docs?', 'human');
    await says({ t: 'event', event: stop(62, DOCS) });
    hub.set('/api/state', () => { throw new TypeError('Failed to fetch'); });
    await looked(true);
    await answered();
    assert.deepEqual(over(), [LONG, 40], 'the hub is out of reach');
    const tells = late();
    await wait(5000);
    assert.deepEqual(over(), [LONG, 40], 'it is asked again');
    if (theirs === 60) holds(62, DOCS, false);
    await tells(theirs);
    // An answer gives its place to the next one; what she said of ended work does not.
    assert.equal(p.text('lys-said'), `${ofWork && theirs === 40 ? LONG : ''}${DOCS}`);
    await p.close();
  }
});

test('A-25 AC-8: closed before the hub has answered they are gone, and count as seen once it has', async () => {
  holds(60, LONG, true);
  cut.add(LONG);
  seen.is(40);
  const p = await open({ alone: true });
  await wait(50);
  await looked(false);
  const tells = late();
  await looked(true);
  await press(p, 'lys-said-close');
  assert.deepEqual([p.text('lys-said'), seen.now()], [null, 40]);
  await tells(40);
  assert.deepEqual([p.text('lys-said'), seen.now()], [null, 60]);
  await p.close();
});

test('the mark stays the same way, leads where it led, and goes only where another device showed that reply', async () => {
  for (const [theirs, then] of [[39, NEW], [45, null]] as const) for (const pressed of [false, true]) {
    fresh();
    holds(45, 'A build failed on main.', false, [took(44, OUTSIDE, 'system'), stop(45, 'A build failed on main.')]);
    seen.is(39);
    location.hash = '#/';
    const p = await open({ alone: true });
    await wait(50);
    assert.equal(p.text('lys-unread'), NEW);
    await looked(false);
    const tells = late();
    // That it was seen elsewhere is enough: what else the hub says of her may be later still.
    if (theirs === 45 && !pressed) hub.set('/api/lysica', () => new Promise(() => undefined));
    await looked(true);
    await answered();
    assert.deepEqual([p.text('lys-unread'), seen.now()], [NEW, 39]);
    if (pressed) await press(p, 'Open the conversation');
    assert.deepEqual([p.text('lys-unread'), location.hash], pressed ? [null, '#/lysica'] : [NEW, '#/']);
    await tells(theirs);
    await wait(1000);
    assert.deepEqual([p.text('lys-unread'), seen.now()], pressed ? [null, 45] : [then, theirs]);
    await p.close();
  }
});

test('the mark does not wait for the hub where her conversation opens, or a page comes to lie over it: it is gone at once', async () => {
  for (const props of [{ alone: false }, { alone: true, covered: true }]) {
    fresh();
    holds(45, 'A build failed on main.', false, [took(44, OUTSIDE, 'system'), stop(45, 'A build failed on main.')]);
    seen.is(39);
    const p = await open({ alone: true });
    await wait(50);
    await looked(false);
    late();
    await looked(true);
    await answered();
    assert.equal(p.text('lys-unread'), NEW);
    await p.show(createElement(LysicaView, props));
    assert.deepEqual([p.text('lys-unread'), seen.now()], [null, 39], JSON.stringify(props));
    await p.close();
  }
});

test('the hub is back with an older log while a page waits for its answer: the mark of a reply that log does not have is gone at once, for it would lead nowhere', async () => {
  const log = (id: number) => [took(id - 1, OUTSIDE, 'system'), stop(id, 'A build failed on main.')];
  holds(45, 'A build failed on main.', false, log(45));
  seen.is(39);
  const p = await open({ alone: true });
  await fleet(log(45));
  await wait(50);
  assert.equal(p.text('lys-unread'), NEW);
  await looked(false);
  late();
  await looked(true);
  await answered();
  assert.equal(p.text('lys-unread'), NEW);
  holds(12, 'A build failed on main.', false, log(12));
  await fleet(log(12));
  await wait(1000);
  assert.equal(p.text('lys-unread'), null);
  await p.close();
});
