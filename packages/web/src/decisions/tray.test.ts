// The tray over time (UX.md rule 2): no tap meant for one card answers another, also when the tray empties in between.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, useSyncExternalStore } from 'react';
import type { DecisionCard, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { ui, wsManager as store } from '../data/index.ts';
import { whenText } from '../kit/index.ts';
import { calls, draw, hub, hubSocket, newPage, put, scrolls, seen, wait, type Drawn } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const session = (name: string, asks: string | null, at = '2026-01-01T00:00:01Z') => ({
  id: name, name, nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', stateAt: at, state: asks ? 'awaiting-permission' : 'busy', pendingPermission: asks ? { tool: 'Bash', summary: asks, at } : null,
}) as unknown as SessionInfo;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
/** As Mission draws it: there for as long as no panel covers the canvas. */
const tray = (sheet: boolean, ...sessions: SessionInfo[]) => withChat(sheet, [], ...sessions);
const withChat = (sheet: boolean, plugins: PluginState[], ...sessions: SessionInfo[]) => {
  const items = decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], plugins });
  return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet, open: !sheet, onOpen: () => undefined, plugins: acts });
};
const sent = () => calls.map((c) => (c.body.asked as { summary: string }).summary);
beforeEach(newPage);

for (const [name, sheet] of [['the sheet on a phone', true], ['beside the canvas', false]] as const) {
  test(`${name}: one session asks twice in a row, and a second tap does not answer what nobody read`, async () => {
    const p = await draw(tray(sheet, session('api', 'npm test')));
    await wait(500);
    // The pointer is on the tray before it presses.
    await p.fire('needs-you', 'onPointerEnter');
    await p.tap('quick-approve');
    await wait(150);
    await p.show(tray(sheet, session('api', null)));
    assert.match(p.text('needs-you') ?? '', /npm test/, 'the answered card stays, though nothing waits now');
    await p.tap('quick-approve');
    await wait(150);
    await p.show(tray(sheet, session('api', 'rm -rf build', '2026-01-01T00:00:02Z')));
    for (let at = 300; at < 1500; at += 100) {
      await p.tap('quick-approve');
      assert.deepEqual(sent(), ['npm test'], `a tap ${at} ms after the first`);
      await wait(100);
    }
    await wait(50);
    await p.tap('quick-approve');
    assert.deepEqual(sent(), ['npm test', 'rm -rf build']);
    await p.close();
  });
}

test('F32: the yes to a folder on its card is given once: its answers stay off for as long as its computer refuses a second one', async () => {
  const asks = { ...session('api', null), state: 'gate', gate: 'trust' } as SessionInfo, p = await draw(tray(false, asks)), yeses = () => calls.filter((c) => c.path.endsWith('/trust')).length;
  await wait(500);
  for (let at = 0; at < 6900; at += 100) { await p.tap('quick-trust'); await wait(100); }
  assert.equal(yeses(), 1);
  await wait(200);
  await p.tap('quick-trust');
  assert.equal(yeses(), 2, 'it still asks: that yes was lost');
  await p.close();
});

const waiting = { id: 'c1', what: 'Put the new page online?', why: 'Its tests pass.', undo: 'One click.', options: [{ id: 'now', label: 'Put it online', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  asker: { kind: 'session', name: 'builder', sessionId: 'builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' } as unknown as DecisionCard;
const clash = { id: 'calendar', info: { title: 'Calendar', icon: 'calendar', fields: [] }, instances: [{ id: 'j', title: 'Job', health: 'ok' }], cards: [{
  id: 'day', instance: 'j', title: 'Your day', tone: 'needs-you', at: '1', blocks: [{ type: 'list', items: [{ id: 'x', title: 'Two meetings at once', tone: 'needs-you', at: '1', actions: [{ id: 'fine', label: 'Fine' }] }] }] }] } as unknown as PluginState;
const PLUGINS = { t: 'plugins', plugins: [clash] }, CARDS = { t: 'cards', cards: [waiting] };
const fleet = (...sessions: SessionInfo[]) => ({ t: 'fleet', nodes: [], accounts: [], sessions, events: [], suggestions: [] });

/** The tray over the page's own store: what the hub says, and a socket that opens, or says nothing more. */
async function live(o: { sheet: boolean; open: boolean }, use: (p: Drawn, at: { opens(...first: object[]): Promise<void>; says(m: object): Promise<void>; sockets(): number }) => Promise<void>): Promise<void> {
  let count = 0, now!: { onopen(): void; onmessage(e: { data: string }): void };
  put('WebSocket', class { static OPEN = 1; readyState = 1; constructor() { count++; now = this as unknown as typeof now; } send() { /* a hub that listens */ } close() { this.readyState = 3; } });
  const Page = () => {
    const s = useSyncExternalStore(store.subscribe, store.getState);
    const items = decide({ online: new Set(['n']), sessions: s.sessions, suggestions: new Map(), tasks: [], plugins: s.plugins, cards: s.cards });
    return createElement(Decisions, { items, count: items.length, lost: !s.connected, greeted: s.greeted, returns: s.returns, ...o, onOpen: () => undefined, plugins: acts });
  };
  const says = (m: object) => act(async () => now.onmessage({ data: JSON.stringify(m) }));
  const p = await draw(createElement(Page));
  act(() => store.start());
  try {
    await use(p, { says, sockets: () => count, opens: async (...first) => { await act(async () => now.onopen()); for (const m of first) await says(m); } });
  } finally { act(() => store.stop()); await p.close(); }
}
const away = async (ms: number) => { await seen(false); await wait(ms); await seen(true); };
const PONG = { t: 'pong' };

for (const [name, told] of [['the plugins, then the cards, as the hub does', [PLUGINS, CARDS]], ['the cards, then the plugins', [CARDS, PLUGINS]], ['the cards alone', [CARDS]]] as const) {
  test(`H-9 AC-1: a page that is told of ${name}, opens the sheet on a phone with the decision card, and what comes later waits behind what it shows`, async () => {
    await live({ sheet: true, open: false }, async (p, { opens, says }) => {
      await opens(fleet(session('api', 'npm test')));
      assert.match(p.text('needs-you') ?? '', /npm test/);
      for (const m of told) await says(m);
      assert.match(p.text('needs-you') ?? '', /Put the new page online/);
      await wait(3000);
      await says({ t: 'card', card: { ...waiting, id: 'c0', what: 'An older one?', createdAt: '2025-12-31T00:00:00Z' } });
      assert.match(p.text('needs-you') ?? '', /Put the new page online/, 'it is being read by now');
    });
  });
}

/** The sheet on a phone with one piece of the calendar's news, and what waits besides. `open`: opened to all of them. */
const beside = (open: boolean, sessions: SessionInfo[], cards: DecisionCard[] = []) => {
  const items = decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], plugins: [clash], cards });
  return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet: true, open, onOpen: () => undefined, plugins: acts });
};
for (const open of [false, true]) {
  test(`a decision passes news that nobody touches, with the sheet ${open ? 'open' : 'folded'}; under a finger, and 4 s after, the news keeps its place`, async () => {
    const p = await draw(beside(open, []));
    await wait(5000);
    const first = () => /Two meetings|npm test|Put the new page/.exec(p.text('needs-you') ?? '')?.[0];
    assert.equal(first(), 'Two meetings');
    await p.show(beside(open, [session('api', 'npm test')]));
    assert.equal(first(), 'npm test', 'it lay there untouched');
    await p.show(beside(open, []));
    await wait(1000);
    // A tap: the finger comes and goes, and the button it was on keeps the focus.
    await p.fire('needs-you', 'onPointerDown');
    await p.fire('needs-you', 'onPointerLeave');
    await p.fire('needs-you', 'onFocus', { target: { matches: () => false } });
    await wait(1000);
    await p.show(beside(open, [session('api', 'npm test')]));
    assert.equal(first(), 'Two meetings', 'a second tap may be on its way');
    await wait(3500);
    assert.equal(first(), 'npm test', 'once they let it be');
    // One decision gives its place to no other.
    await p.show(beside(open, [session('api', 'npm test')], [waiting]));
    assert.equal(first(), 'npm test');
    await p.close();
  });
}

for (const died of [false, true]) {
  test(`a page come back to after a while is as one just opened: what comes first is first, ${died ? 'also where the old connection died without a word and the hub is found again six seconds later' : 'also when the hub tells of it a moment later'}`, async () => {
    await live({ sheet: true, open: false }, async (p, { opens, says, sockets }) => {
      const first = () => /npm test|Put the new page|An older one/.exec(p.text('needs-you') ?? '')?.[0], asks = session('api', 'npm test'), add = (id: string, more: object = {}) => says({ t: 'card', card: { ...waiting, id, ...more } });
      await opens(fleet(asks), { t: 'plugins', plugins: [] }, { t: 'cards', cards: [] }, PONG);
      await wait(5000);
      await away(20_000);
      await add('c1');
      assert.equal(first(), 'npm test', 'after a glance at something else they go on where they were');
      await says({ t: 'cards', cards: [] });
      await says(PONG);
      await away(90_000);
      assert.equal(first(), 'npm test');
      if (died) {
        await wait(6100);
        assert.equal(sockets(), 2);
        await opens(fleet(asks), { t: 'plugins', plugins: [] }, CARDS, PONG);
      } else { await wait(1000); await add('c1'); await says(PONG); }
      assert.equal(first(), 'Put the new page');
      await add('c0', { what: 'An older one?', createdAt: '2025-12-31T00:00:00Z' });
      assert.equal(first(), 'Put the new page', 'all was told: it is being read by now');
    });
  });
}

const two = [session('api', 'npm test'), session('web', 'rm -rf build', '2026-01-01T00:00:02Z')];
for (const [when, first, before] of [
  ['come back to after a while', [PONG], async () => { await wait(5000); await away(90_000); }],
  ['just opened', [], async () => undefined],
] as const) {
  for (const told of [true, false]) {
    test(`two questions on a page ${when}, ${told ? 'that was told all' : 'still being told what waits'}: a second tap finds the answered one in its place, and answers nothing`, async () => {
      for (const again of [100, 550, 750]) {
        newPage();
        await live({ sheet: true, open: false }, async (p, { opens, says }) => {
          await opens(fleet(...two), ...first);
          await before();
          if (told) await says(PONG);
          await wait(900);
          const tap = async () => { await p.fire('needs-you', 'onPointerDown', { pointerType: 'touch' }); await p.fire('needs-you', 'onPointerLeave', { pointerType: 'touch' }); await p.tap('quick-approve'); };
          await tap();
          await says({ t: 'session', session: session('api', null) });
          await wait(again);
          assert.match(p.text('needs-you') ?? '', /npm test/, `${again} ms after the first`);
          await tap();
          assert.deepEqual(sent(), ['npm test'], `${again} ms after the first`);
          await wait(1500);
          await tap();
          assert.deepEqual(sent(), ['npm test', 'rm -rf build']);
        });
      }
    });
  }
}

test('two questions answered with the keyboard on a page come back to: the answered one stays in its place, and a second press answers nothing', async () => {
  await live({ sheet: true, open: false }, async (p, { opens, says }) => {
    await opens(fleet(...two), PONG);
    await wait(5000);
    await away(90_000);
    await p.fire('needs-you', 'onFocus', { target: { matches: () => true } });
    await wait(500);
    await p.tap('quick-approve');
    await says({ t: 'session', session: session('api', null) });
    await wait(550);
    assert.match(p.text('needs-you') ?? '', /npm test/);
    await p.tap('quick-approve');
    assert.deepEqual(sent(), ['npm test']);
    await wait(1500);
    await p.tap('quick-approve');
    assert.deepEqual(sent(), ['npm test', 'rm -rf build']);
  });
});

test('a page come back to while the hub is out of reach, touched, and come back to once more: what comes first is first again, on the folded sheet and the open one', async () => {
  for (const open of [false, true]) {
    newPage();
    await live({ sheet: true, open }, async (p, { opens }) => {
      const asks = session('api', 'npm test'), first = () => /npm test|Put the new page/.exec(p.text('needs-you') ?? '')?.[0];
      await opens(fleet(asks), { t: 'plugins', plugins: [] }, { t: 'cards', cards: [] }, PONG);
      await wait(5000);
      await away(90_000);
      await wait(6100); // the old connection died without a word, and nothing answers
      await p.fire('needs-you', 'onPointerDown', { pointerType: 'touch' });
      scrolls.length = 0;
      await away(90_000);
      assert.deepEqual(scrolls, [{ what: 'tray-list', top: 0 }]);
      await opens(fleet(asks), { t: 'plugins', plugins: [] }, CARDS, PONG);
      assert.equal(first(), 'Put the new page', open ? 'open' : 'folded');
    });
  }
});

test('come back to with the sheet open, it stands at its top, and a card touched just before leaving keeps no place', async () => {
  await live({ sheet: true, open: true }, async (p, { opens, says }) => {
    await opens(fleet(session('api', 'npm test')), { t: 'plugins', plugins: [clash] }, { t: 'cards', cards: [] }, PONG);
    await wait(1000);
    await p.fire('needs-you', 'onPointerDown', { pointerType: 'touch' }); // the phone is locked under the finger: nothing says that it left
    scrolls.length = 0;
    await away(90_000);
    assert.deepEqual(scrolls, [{ what: 'tray-list', top: 0 }]);
    await says(CARDS);
    await says(PONG);
    assert.match(p.text('needs-you') ?? '', /Put the new page.*npm test.*Two meetings/s);
    await says({ t: 'card', card: { ...waiting, id: 'c0', what: 'An older one?', createdAt: '2025-12-31T00:00:00Z' } });
    assert.match(p.text('needs-you') ?? '', /Put the new page.*npm test.*An older one.*Two meetings/s, 'and what it shows by now is being read');
  });
});

test('a mouse that rests on the tray after a click: no card comes under it, however long it rests; once it left, in 4 s', async () => {
  const at = (...cards: DecisionCard[]) => { const items = decide({ online: new Set(['n']), sessions: [session('web', 'ls')], suggestions: new Map(), tasks: [], cards }); return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts }); };
  const p = await draw(at());
  const mouse = { pointerType: 'mouse' };
  await p.fire('needs-you', 'onPointerEnter', mouse);
  await p.fire('needs-you', 'onPointerDown', mouse);
  // The button that had the focus is off, or gone: the focus goes elsewhere, the mouse does not.
  await p.fire('needs-you', 'onFocus', { target: { matches: () => false } });
  await p.fire('needs-you', 'onBlur', {});
  await wait(10_000);
  await p.show(at(waiting));
  assert.match(p.text('needs-you') ?? '', /ls.*Put the new page/s);
  await p.fire('needs-you', 'onPointerLeave', mouse);
  await wait(3900);
  assert.match(p.text('needs-you') ?? '', /ls.*Put the new page/s);
  await wait(200);
  assert.match(p.text('needs-you') ?? '', /Put the new page.*ls/s);
  await p.close();
});

test('a tray that went from under the pointer forgets that the owner was there: what comes next stands in the fixed order', async () => {
  const p = await draw(tray(false, session('api', 'npm test')));
  await p.fire('needs-you', 'onPointerEnter');
  await p.show(tray(false, session('api', null)));
  await wait(1000);
  assert.equal(p.text('needs-you'), null);
  const late = session('web', 'ls', '2026-01-01T00:00:09Z'), early = session('api', 'npm test');
  await p.show(tray(false, late));
  await p.show(tray(false, late, early));
  assert.match(p.text('needs-you') ?? '', /npm test.*ls/s);
  await p.close();
});

test('a tray that appears by itself takes no tap at first, and one with nothing left goes', async () => {
  const p = await draw(tray(true, session('api', null)));
  assert.equal(p.text('needs-you'), null);
  await wait(2000);
  await p.show(tray(true, session('api', 'npm test')));
  await wait(100);
  await p.tap('quick-approve');
  assert.deepEqual(sent(), [], 'the tap was on its way to the canvas');
  await p.show(tray(true, session('api', null)));
  await wait(1000);
  assert.equal(p.text('needs-you'), null);
  await p.close();
  const after = await draw(tray(true, session('api', 'npm test')));
  await after.tap('quick-approve');
  assert.deepEqual(sent(), [], 'nor when a panel that lay over it closes');
  await after.close();
});

test('whatever moves the cards holds them, also before the browser told of it: a reply of hers that comes or goes below the sheet', async () => {
  const p = await draw(tray(true, session('api', 'npm test'), session('web', 'rm -rf build', '2026-01-01T00:00:02Z')));
  await wait(500);
  for (const [down, told] of [[-114, false], [0, true]] as const) {
    await p.lay('quick-approve', { offsetTop: down }, told);
    await p.tap('quick-approve');
    await wait(400);
    await p.tap('quick-approve');
    assert.deepEqual(sent(), []);
    await wait(500);
  }
  await p.tap('quick-approve');
  assert.deepEqual(sent(), ['npm test']);
  await p.close();
});

test('a chat that never rests holds its own card, not the permission beside it', async () => {
  const chat = (n: number) => [{ id: 'whatsapp', info: { title: 'WhatsApp', icon: 'chat', fields: [] }, instances: [{ id: 'w', title: 'me', health: 'ok' }], cards: [{
    id: 'waiting', instance: 'w', title: 'WhatsApp', tone: 'needs-you', at: String(n), blocks: [{ type: 'list', items: [{ id: 'fam', title: 'Family', tone: 'needs-you', detail: `message ${n}`, at: '1', actions: [{ id: 'fine', label: 'It is fine' }] }] }],
  }] }] as unknown as PluginState[];
  const at = (n: number) => withChat(false, chat(n), session('api', 'npm test'));
  const p = await draw(at(0));
  await wait(500);
  for (let n = 1; n <= 6; n++) {
    await p.show(at(n));
    assert.deepEqual([p.props('need-fine')['aria-disabled'], p.props('quick-approve')['aria-disabled']], [true, undefined], `message ${n}`);
    await wait(300);
  }
  await p.tap('quick-approve');
  assert.deepEqual(sent(), ['npm test']);
  await p.close();
});

test('H-9 AC-2: a tap on a decision card\'s option answers that card through the hub\'s owner route; the card shows each cost, the recommendation and the undo line', async () => {
  const card = {
    id: 'c1', what: 'Put the new page online?', why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.',
    options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
    outside: [{ from: 'a customer', text: 'Please hurry' }],
    asker: { kind: 'session', name: 'builder', sessionId: 'builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open',
  } as DecisionCard;
  const view = (cards: DecisionCard[]) => {
    const items = decide({ online: new Set(['n']), sessions: [session('api', 'npm test')], suggestions: new Map(), tasks: [], cards });
    return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts });
  };
  const p = await draw(view([card]));
  await wait(500);
  const text = p.text('decision-card') ?? '';
  for (const said of ['builder', 'Put the new page online?', 'Its tests pass.', 'a customer', 'Please hurry', 'Put it online', 'Costs: a minute offline', 'Put it online Recommended', 'Wait', 'Costs: nothing', 'Undo: One click puts the old page back.']) assert.ok(text.includes(said), said);
  assert.equal(text.match(/recommended/gi)?.length, 1, 'said once, on the option itself, for the eye and for a screen reader alike');
  assert.match(p.text('needs-you') ?? '', /Put the new page online\?.*npm test/s, 'before the permission beside it');
  await p.fire('needs-you', 'onPointerEnter');
  await p.tap('card-option-later');
  assert.deepEqual(calls.map((c) => [c.path, c.body]), [['/api/cards/c1/answer', { option: 'later' }]]);
  await p.close();
});

test('a card that ends within two days says until when it can be answered, one that waits longer says nothing of it; an answer that did not arrive is said to be that', async () => {
  const HOUR = 3_600_000, at = (ms: number) => new Date(Date.now() + ms).toISOString();
  const card = (id: string, until: string): DecisionCard => ({
    id, what: 'Book the table?', why: 'It is held until then.', recommend: 'yes', undo: 'By phone.', options: [{ id: 'yes', label: 'Book it', cost: 'nothing now' }, { id: 'no', label: 'Let it go', cost: 'the table' }],
    asker: { kind: 'session', name: 'trip', sessionId: 'trip', nodeId: 'n' }, by: 'human', createdAt: '1970-01-01T00:00:00Z', until, state: 'open',
  }) as DecisionCard;
  const view = (c: DecisionCard) => createElement(Decisions, { items: decide({ online: new Set(['n']), sessions: [], suggestions: new Map(), tasks: [], cards: [c] }), count: 1, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts });
  const soon = at(3 * HOUR);
  const p = await draw(view(card('c1', soon)));
  assert.ok(p.text('decision-card')?.includes(`trip Answer by ${whenText(soon)} Book the table?`), p.text('decision-card') ?? '');
  hub.set('/api/cards/c1/answer', () => { throw new Error('it was answered already: «Let it go»'); });
  await wait(500);
  await p.tap('card-option-yes');
  await wait(50);
  assert.deepEqual(ui.get().toasts.map((x) => [x.title, x.body]), [['Your answer did not go through', 'it was answered already: «Let it go»']]);
  await p.close();
  const later = await draw(view(card('c2', at(7 * 24 * HOUR))));
  assert.doesNotMatch(later.text('decision-card') ?? '', /Answer by/);
  await later.close();
});

test('the command a permission is about is set apart from what is wanted with it, and is what the session asked, letter for letter', async () => {
  const command = 'npm run size -- --limit 900kB  && echo "two  spaces"';
  const p = await draw(tray(true, session('api', command)));
  assert.equal(p.text('decision-exact'), command);
  assert.ok(p.text('needs-you')?.includes(`api Wants to use Bash: ${command}`), p.text('needs-you') ?? '');
  assert.equal(p.props('decision-exact').className, 'asked-for');
  // A plan is set apart as well, and is words, not a command.
  const plan = '# The plan\n\n1. Write one file.', planning = session('api', plan);
  await p.show(tray(true, { ...planning, pendingPermission: { ...planning.pendingPermission!, tool: 'ExitPlanMode' } }));
  assert.deepEqual([p.text('decision-exact'), p.props('decision-exact').className, p.props('asked-lines').className], [plan, 'asked-for asked-words', 'asked-lines']);
  // A website's name says at its end whose site it is: it is never cut.
  await p.show(tray(true, { ...planning, pendingPermission: { ...planning.pendingPermission!, tool: 'the network', summary: 'files.example.com' } }));
  assert.deepEqual([p.text('decision-exact'), p.props('decision-exact').className, p.props('asked-lines').className], ['files.example.com', 'asked-for asked-site', 'asked-lines open']);
  await p.close();
});

test('an answer whose reply was lost: a card that goes was answered and nothing is said; one still asked after the hub is back says so, and takes an answer again', async () => {
  const socket = hubSocket();
  await wait(10);
  store.start();
  const s = session('api', 'npm test');
  const p = await draw(tray(true, s));
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)), before = said().length;
  const nodes = [{ id: 'n', online: true }];
  try {
    await socket.opens({ nodes, sessions: [s] });
    for (const counted of [true, false]) {
      await wait(1000);
      hub.set('/api/sessions/api/answer', () => { throw new TypeError('Failed to fetch'); });
      const n = calls.length;
      await p.tap('quick-approve');
      await socket.gone();
      await wait(1000);
      assert.equal(calls.length > n, true);
      assert.equal(said().length, before, 'not known yet, so not said');
      await p.tap('quick-approve');
      assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, counted ? 1 : 2, 'nor given twice');
      const next = session('api', 'npm run build', '2026-01-01T00:00:09Z');
      await socket.opens({ nodes, sessions: [counted ? session('api', null) : next] });
      if (counted) await p.show(tray(true));
      await wait(7000);
      assert.equal(said().length, counted ? before : before + 1);
      if (counted) { await socket.says({ t: 'session', session: next }); await p.show(tray(true, next)); }
    }
    assert.match(said().at(-1)?.body ?? '', /still asked: answer again/);
    hub.clear();
    await p.tap('quick-approve');
    assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, 3);
  } finally { store.stop(); await p.close(); }
});

test('an answer that never arrived as the hub died is said to be that, though its card left the tray with its computer, or under a panel; one that counted is not', async () => {
  const socket = hubSocket(), s = session('api', 'npm test');
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)).map((x) => x.body);
  await wait(10);
  store.start();
  try {
    for (const [counted, panel] of [[false, false], [false, true], [true, false], [true, true]]) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const p = await draw(tray(true, s)), at = `${counted ? 'counted' : 'never arrived'}${panel ? ', a panel over the tray' : ''}`;
      await socket.opens({ nodes: [{ id: 'n', online: true }], sessions: [s] });
      await wait(1000);
      hub.set('/api/sessions/api/answer', () => { throw new TypeError('Failed to fetch'); });
      await p.tap('quick-approve');
      await socket.gone();
      if (panel) await p.close();
      await wait(1100);
      // It lists what it had: the session with what it asked, without what may not be written down, and its computer away.
      await socket.opens({ nodes: [{ id: 'n', online: false }], sessions: [{ ...s, pendingPermission: { ...s.pendingPermission!, summary: 'npm …' } }] });
      if (!panel) await p.show(tray(true));
      await wait(10_000);
      assert.deepEqual(said(), [], `${at}: nobody can tell`);
      await socket.says({ t: 'node', node: { id: 'n', online: true } });
      await wait(500);
      await socket.says({ t: 'session', session: counted ? session('api', null) : s });
      if (!panel) await p.show(counted ? tray(true) : tray(true, s));
      await wait(8000);
      assert.deepEqual(said(), counted ? [] : ['No answer came back, and it is still asked: answer again.'], at);
      if (!panel) await p.close();
    }
  } finally { store.stop(); }
});

test('an answer to a decision card or a task whose reply was lost: the hub says whether it is still asked', async () => {
  const socket = hubSocket();
  const card = { id: 'c1', what: 'Put it online?', why: 'Its tests pass.', recommend: 'now', undo: 'One click.', options: [{ id: 'now', label: 'Now', cost: 'a minute' }, { id: 'later', label: 'Later', cost: 'nothing' }],
    asker: { kind: 'session', name: 'builder', sessionId: 'builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' } as DecisionCard;
  const task = { id: 7, objective: 'the shop is open', status: 'suspended', cwd: '/w', nodeId: 'n', attempts: 1, maxAttempts: 2, updatedAt: '2026-01-01T00:00:00Z' } as unknown as TaskInfo;
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)).length;
  await wait(10);
  store.start();
  const lost = () => { throw new TypeError('Failed to fetch'); };
  hub.set('/api/cards/c1/answer', lost);
  hub.set('/api/tasks/7/confirm', lost);
  try {
    for (const counted of [true, false]) for (const [button, items] of [['card-option-now', { cards: [card], tasks: [] }], ['task-confirm', { cards: [], tasks: [task] }]] as const) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const all = decide({ online: new Set(['n']), sessions: [], suggestions: new Map(), cards: [...items.cards], tasks: [...items.tasks] });
      const p = await draw(createElement(Decisions, { items: all, count: all.length, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts }));
      await socket.opens({});
      await socket.says({ t: 'cards', cards: [card] });
      await wait(1000);
      await p.tap(button);
      await socket.gone();
      await wait(1100);
      hub.set('/api/tasks/7', () => ({ ...task, status: counted ? 'solved' : 'suspended' }));
      await socket.opens({});
      await socket.says({ t: 'cards', cards: counted ? [] : [card] });
      await wait(8000);
      assert.equal(said(), counted ? 0 : 1, `${button}, ${counted}`);
      await p.close();
    }
  } finally { store.stop(); }
});
