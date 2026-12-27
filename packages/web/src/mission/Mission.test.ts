// What the tray says while the hub says nothing: a limit ends by the clock alone, on a page left open over a quiet fleet too. And what it holds of what Lysica asks
// while her conversation stands beside the canvas: drawn with it, as app/App.tsx wires the two.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put, wait, withoutStylesheets } from '../page.testkit.ts';

withoutStylesheets();
// React Flow measures a real page. The tray stands beside the canvas, not in it.
registerHooks({ load: (url, context, next) => (url.endsWith('/mission/Canvas.tsx') ? { format: 'module', source: 'import { Component } from "react"; export class Canvas extends Component { render() { globalThis.__rooms?.push(this.props.covered.right); return null; } }', shortCircuit: true } : next(url, context)) });
const { Mission } = await import('./Mission.tsx');
const { HerAsked } = await import('../decisions/index.ts'), { LysicaView, useHerAsked } = await import('../lysica/index.ts');
/** What the canvas was told to keep clear at its right, each time it was drawn. */
const rooms: number[] = [];
(globalThis as { __rooms?: number[] }).__rooms = rooms;

/** What the hub sends the page; asked whether it is there, it says so. */
let says = (_: object): void => undefined;
put('WebSocket', class {
  static OPEN = 1;
  readyState = 1;
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  send() { queueMicrotask(() => says({ t: 'pong' })); }
  close() { this.readyState = 3; }
});

test('a session out of usage is said to have some again within a minute of the end its account was told, with no word from the hub meanwhile', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
  const session = { id: 's1', name: 'shop', nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'limited', cwd: '/w/shop', createdAt: at(-7200), stateAt: at(-3600), limitHit: { at: at(-3600), message: 'You\'ve hit your session limit · resets 3am (UTC)' } } as unknown as SessionInfo;
  // Read before it ran out: its computer calls it ready an hour later, to try, and says nothing more as its five hours end.
  const account = { id: 'a1', name: 'main', nodeId: 'n1', status: 'ready', usage: { sessionPct: 97, sessionResetsAt: at(45), weekPct: 20, weekResetsAt: at(400_000), observedAt: at(-3700), source: 'statusline' } } as unknown as AccountInfo;
  wsManager.start();
  const p = await draw(createElement(Mission, { cover: 'none', dialog: false, chat: { right: 0, bottom: 0 }, narrow: false, herAsks: true, herShows: '' }));
  await act(async () => says({ t: 'fleet', nodes: [{ id: 'n1', name: 'desk', online: true } as unknown as NodeInfo], accounts: [account], sessions: [session], suggestions: [], events: [], hub: null }));
  await wait(20_000);
  assert.match(p.text('need-shop') ?? '', /once its own has some again/);
  await wait(70_000);
  assert.match(p.text('need-shop') ?? '', /Its account has usage again: tell it to go on\./);
  await p.close();
  wsManager.stop();
});

test('beside the canvas a question of hers comes into her conversation alone: the tray is never drawn for it and the canvas keeps its room; one that waits behind it is the tray\'s', async () => {
  newPage();
  const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n1', state: 'idle', createdAt: '2026-01-01T00:00:00Z' } as unknown as SessionInfo;
  const shop = { id: 'w', name: 'shop', role: 'worker', nodeId: 'n1', state: 'idle', cwd: '/w/shop', createdAt: '2026-01-01T00:00:00Z' } as unknown as SessionInfo;
  hub.set('/api/tasks', () => ({ tasks: [] }));
  hub.set('/api/lysica', () => ({ session: her, gemini: false, retired: [], keeper: { state: 'awake' }, lastReply: null }));
  hub.set('/api/sessions/l/events', () => ({ events: [] }));
  hub.set('/api/idle/page', () => ({ on: true, notes: { hour: 0, day: 0 }, preferences: [], offers: [] }));
  const card = (id: string, what: string, by = her, days = 1) => ({
    id, what, why: 'It is ready.', options: [{ id: 'now', label: 'Do it', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }], recommend: 'now', undo: 'Roll back.',
    asker: { kind: 'session', name: by.name, sessionId: by.id, nodeId: 'n1' }, by: by.role, createdAt: '2026-01-01T00:00:00Z', until: new Date(Date.now() + days * 86_400_000).toISOString(), state: 'open',
  });
  const trays: boolean[] = [];
  /** The two as app/App.tsx draws them: which question of hers stands in her conversation is decided once, over both. `asks`: false where her line stands alone. */
  function Both({ asks }: { asks: boolean }) {
    const asked = useHerAsked(asks, true);
    return createElement(HerAsked.Provider, { value: asked },
      createElement(Mission, { cover: 'none', dialog: false, chat: { right: 472, bottom: 0 }, narrow: false, herAsks: asks, herShows: asked.keys, onTray: (open: boolean) => { trays.push(open); } }),
      createElement(LysicaView, { asks, beside: true }));
  }
  wsManager.start();
  const p = await draw(createElement(Both, { asks: true }));
  const cards = (...now: object[]) => act(async () => says({ t: 'cards', cards: now }));
  const where = (what: string) => [(p.text('asked-here') ?? '').includes(what), (p.text('needs-you') ?? '').includes(what)];
  await act(async () => says({ t: 'fleet', nodes: [{ id: 'n1', name: 'desk', online: true } as unknown as NodeInfo], accounts: [], sessions: [her, shop], suggestions: [], events: [], hub: null }));
  await wait(1200);
  const calm = rooms.at(-1)!;
  rooms.length = 0; trays.length = 0;
  // Nothing waits, and she asks: it is in her conversation, and in the same drawing not in the tray, which is not there at all.
  await cards(card('c1', 'Release tonight?'));
  assert.deepEqual([where('Release tonight?'), p.text('needs-you')], [[true, false], null]);
  await wait(1200);
  assert.deepEqual([[...new Set(rooms)], trays, p.text('needs-you')], [[calm], [], null], 'the canvas kept its room all the while: no tray came and went');
  // One that ends later waits behind it: the tray's, with its count, until its turn.
  await cards(card('c1', 'Release tonight?'), card('c2', 'Book the table?', her, 2));
  assert.deepEqual([where('Release tonight?'), where('Book the table?'), /^\d+/.exec(p.text('needs-you-toggle') ?? '')?.[0]], [[true, false], [false, true], '1']);
  // The first is answered: it keeps its place for a moment, as what is over does, and then the next has it and is the tray's no more.
  await cards(card('c2', 'Book the table?', her, 2));
  assert.deepEqual(where('Book the table?'), [false, true], 'in one place meanwhile');
  await wait(1200);
  assert.deepEqual([where('Book the table?'), p.text('needs-you')], [[true, false], null]);
  // The owner's pointer rests on the open tray, which holds a worker's question, as hers comes: what a tap may be on its way to stays, and hers is not drawn there.
  await cards(card('w1', 'Paint the shelf?', shop));
  await wait(1200);
  await p.fire('needs-you', 'onPointerDown', { pointerType: 'mouse' });
  await cards(card('w1', 'Paint the shelf?', shop), card('c3', 'And the bread?'));
  for (const after of [0, 500, 700]) { await wait(after); assert.deepEqual([where('And the bread?'), where('Paint the shelf?')], [[true, false], [false, true]], `${after} ms on`); }
  // Her line alone asks nothing: all of it is in the tray.
  await p.show(createElement(Both, { asks: false }));
  assert.deepEqual([where('And the bread?'), /^\d+/.exec(p.text('needs-you-toggle') ?? '')?.[0]], [[false, true], '2']);
  await p.close();
  wsManager.stop();
});

test('under the canvas, with nothing asked, a first step ends 27 px over her conversation, where a finger finds the line that is dragged by (app/shell.css); the map\'s own strip is not enough for its buttons', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  hub.set('/api/lysica/personas', () => ({ chosen: 'lysica', inForce: 'lysica', personas: [], problem: null }));
  wsManager.start();
  const view = (chat: { right: number; bottom: number }) => createElement(Mission, { cover: 'none', dialog: false, chat, narrow: true, herAsks: false, herShows: '' });
  const p = await draw(view({ right: 0, bottom: 85 }));
  // No computer yet: the first step stands over the canvas.
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], events: [], hub: null }));
  const foot = () => (p.props('mission-setup').style as Record<string, string>)['--foot'];
  assert.equal(foot(), '112px', 'her line alone, 85 px: 27 over it');
  await p.show(view({ right: 0, bottom: 354 }));
  assert.equal(foot(), '381px', 'her conversation opened: the same over it');
  // Beside the canvas nothing is dragged under the step: it ends at the page's edge.
  await p.show(view({ right: 472, bottom: 0 }));
  assert.equal(foot(), '20px');
  await p.close();
  wsManager.stop();
});

test('her conversation could not be drawn: what she asks there otherwise, a permission or her folder, is the tray\'s, where it can be answered', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const asks = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n1', state: 'awaiting-permission', cwd: '/w/camp', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:00Z', pendingPermission: { tool: 'Bash', summary: 'git push origin main', at: '2026-01-01T00:00:00Z' } } as unknown as SessionInfo;
  const folder = { ...asks, state: 'gate', gate: 'trust', pendingPermission: null } as unknown as SessionInfo;
  hub.set('/api/lysica', () => ({ session: asks, gemini: false, retired: [], keeper: { state: 'awake' }, lastReply: null }));
  wsManager.start();
  const view = (herGone: boolean) => createElement(Mission, { cover: 'none', dialog: false, chat: { right: 472, bottom: 0 }, narrow: false, herAsks: true, herShows: '', herGone });
  const p = await draw(view(false));
  for (const [her, what] of [[asks, 'git push origin main'], [folder, '/w/camp']] as const) {
    await act(async () => says({ t: 'fleet', nodes: [{ id: 'n1', name: 'desk', online: true } as unknown as NodeInfo], accounts: [], sessions: [her], suggestions: [], events: [], hub: null }));
    await p.show(view(false));
    await wait(1200);
    assert.equal(p.text('needs-you'), null, 'her conversation answers it: no tray for it');
    await p.show(view(true));
    assert.ok((p.text('needs-you') ?? '').includes(what), `in the tray: ${p.text('needs-you')}`);
    await p.show(view(false));
  }
  await p.close();
  wsManager.stop();
});

