// What the page says of what waits (H-22), drawn whole: people who wrote are no decision, so nothing counts them; where no
// decision is counted the status line says that none waits, only while it can know; a computer that is offline or full is
// named there; a clash in the calendar is amber on any day; and on a phone a tap on the count opens the tray.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, NodeInfo, PluginState, SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { draw, hub, hubSocket, newPage, put, reading, wait, withoutStylesheets } from '../page.testkit.ts';

withoutStylesheets();
// React Flow measures a real page. What the canvas is told to show is kept: a count that goes to a card tells it which.
registerHooks({ load: (url, context, next) => (url.endsWith('/mission/Canvas.tsx') ? { format: 'module', source: 'import { Component } from "react"; export class Canvas extends Component { show(id) { globalThis.__shown.push(id); } render() { return null; } }', shortCircuit: true } : next(url, context)) });
const { Mission } = await import('./Mission.tsx');
const shown: string[] = [];
(globalThis as { __shown?: string[] }).__shown = shown;

const node = (id: string, name: string, online = true) => ({ id, name, online }) as unknown as NodeInfo;
const account = { id: 'a1', name: 'main', nodeId: 'n1', status: 'ready' } as unknown as AccountInfo;
const idle = { id: 's1', name: 'shop', nodeId: 'n1', accountId: 'a1', role: 'worker', state: 'idle', cwd: '/w/shop', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:00Z' } as unknown as SessionInfo;
const busy = { ...idle, state: 'busy' } as unknown as SessionInfo;
const asks = { ...idle, id: 's2', name: 'api', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls', at: '2026-01-01T00:00:00Z' } } as unknown as SessionInfo;
const wrote = (id: string, name: string) => ({ id, title: name, tone: 'quiet', message: true, detail: 'Lunch?', at: '2026-01-01T09:00:00Z', actions: [{ id: 'seen', label: 'Seen' }] });
const slack = { id: 'slack', info: { icon: 'chat', multiple: true }, instances: [{ id: 'c1', title: 'Studio', health: 'ok', detail: null }], cards: [{ id: 'waiting', instance: 'c1', title: 'Studio', tone: 'quiet', headline: '3 conversations wait for you', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items: [wrote('1', 'Ana'), wrote('2', 'Luis'), wrote('3', 'Marta')] }] }] } as unknown as PluginState;
/** Two meetings at one hour: `on`, the day they are on. The calendar says nothing of a message. */
const calendar = (on: string) => ({ id: 'calendar', info: { icon: 'calendar', multiple: true }, instances: [{ id: 'g1', title: 'Job', health: 'ok', detail: null }], cards: [{ id: 'day', title: 'Your day', tone: 'needs-you', headline: '1 clash', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', title: 'For you', items: [{ id: 'x', instance: 'g1', title: '«Budget review» and «Dentist»', tone: 'needs-you', icon: 'alert', at: `${on}T15:15:00Z`, until: `${on}T16:00:00Z`, actions: [{ id: 'fine', label: 'It\'s fine' }] }] }] }] }) as unknown as PluginState;

/** The page over this fleet, on a desk or a phone held upright, the hub's socket open and nothing said over it yet. */
async function page(o: { nodes?: NodeInfo[]; sessions?: SessionInfo[]; phone?: boolean; full?: boolean; accounts?: AccountInfo[] } = {}) {
  newPage();
  shown.length = 0;
  put('matchMedia', (q: string) => ({ matches: !!o.phone && /max-width: 1000px|max-aspect-ratio/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
  hub.set('/api/tasks', () => ({ tasks: [] }));
  hub.set('/api/lysica/personas', () => ({ chosen: 'lysica', inForce: 'lysica', personas: [], problem: null }));
  if (o.full) hub.set('/api/resources', () => reading(8192, 1, { limitMb: 7168, refuses: 'node memory cap reached: its sessions take 8192 MB' }));
  const socket = hubSocket();
  wsManager.start();
  const p = await draw(createElement(Mission, { cover: 'none', dialog: false, chat: { right: 0, bottom: 0 }, narrow: !!o.phone, herAsks: false, herShows: '' }));
  const fleet = { nodes: o.nodes ?? [node('n1', 'desk')], accounts: o.accounts ?? [account], sessions: o.sessions ?? [idle], hub: null };
  /** The hub greets, and says all that waits. */
  const heard = async (plugins: PluginState[] = []) => { await socket.opens(fleet); await socket.says({ t: 'plugins', plugins }); await socket.says({ t: 'cards', cards: [] }); await wait(3100); };
  return { p, socket, fleet, heard, close: async () => { await p.close(); wsManager.stop(); } };
}

test('H-22 AC-1: the page counts no person who wrote and draws no amber for them: three of them alone leave no count; beside a permission the count is that one', async () => {
  const alone = await page();
  await alone.heard([slack]);
  assert.deepEqual([alone.p.text('count-needs-you'), alone.p.text('no-decision')], [null, 'No decision waits.']);
  assert.deepEqual([alone.p.text('needs-you-toggle'), alone.p.text('people-wrote')], ['No decision waits.', '3 people wroteAna, Luis, Marta']);
  await alone.close();
  const beside = await page({ sessions: [idle, asks] });
  await beside.heard([slack]);
  assert.deepEqual([beside.p.text('count-needs-you'), beside.p.text('no-decision')], ['1needs you', null]);
  assert.equal(beside.p.text('needs-you-toggle'), '1thing needs you');
  await beside.close();
});

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the status line says «No decision waits.», beside what works too', async () => {
  const { p, heard, close } = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed')], sessions: [busy] });
  await heard();
  assert.deepEqual([p.text('no-decision'), p.text('count-working'), p.text('count-needs-you')], ['No decision waits.', '1working', null]);
  assert.ok(p.text('status')!.startsWith('No decision waits.'), 'where the amber count stands');
  await close();
  // A first step stands in the middle of the page (no account is logged in yet): that is the owner's to do, and the page does not say that nothing is.
  const first = await page({ accounts: [], sessions: [] });
  await first.heard();
  assert.deepEqual([first.p.text('mission-setup') !== null, first.p.text('no-decision')], [true, null]);
  await first.close();
});

test('H-22 AC-5: a computer that is offline, or full, is named in that place, and «No decision waits.» is not said', async () => {
  const away = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed', false)] });
  await away.heard();
  assert.equal(away.p.text('no-decision'), 'shed is offline.');
  await away.close();
  const full = await page({ full: true });
  await full.heard();
  assert.equal(full.p.text('no-decision'), 'desk is full.');
  await full.close();
});

test('H-22 AC-6: the page claims nothing before the hub has said what waits, nor from the moment it is away', async () => {
  const { p, socket, fleet, close } = await page();
  assert.equal(p.text('no-decision'), null, 'not connected yet');
  await socket.opens(fleet);
  assert.equal(p.text('no-decision'), null, 'the computers are told, what waits is not yet');
  await wait(3100);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await socket.gone();
  assert.equal(p.text('no-decision'), null, 'at once: before the page says since when it is away');
  await wait(2000);
  assert.deepEqual([p.text('no-decision'), /^as of /.test(p.text('ws-status') ?? '')], [null, true]);
  await close();
});

test('H-22 AC-7: on a phone a tap on the count opens the tray, and the map stays where it was; at a desk it goes to what waits there', async () => {
  const phone = await page({ sessions: [idle, asks], phone: true });
  await phone.heard();
  assert.equal(phone.p.props('needs-you-toggle')['aria-expanded'], false, 'a sheet is folded as the page opens');
  await phone.p.tap('count-needs-you');
  assert.deepEqual([phone.p.props('needs-you-toggle')['aria-expanded'], shown], [true, []]);
  await phone.close();
  const desk = await page({ sessions: [idle, asks] });
  await desk.heard();
  await desk.p.tap('count-needs-you');
  assert.deepEqual(shown, ['s:s2']);
  await desk.close();
});

test('H-22 AC-8: a clash in the calendar is amber on any day: counted and a card of the tray today, tomorrow and in nine days, among people who wrote too', async () => {
  for (const on of ['2026-01-01', '2026-01-02', '2026-01-10']) {
    const { p, heard, close } = await page();
    await heard([slack, calendar(on)]);
    assert.deepEqual([p.text('count-needs-you'), p.text('no-decision')], ['1needs you', null], on);
    assert.match(p.text('need-calendar') ?? '', /«Budget review» and «Dentist»/, on);
    assert.equal(p.text('people-wrote'), '3 people wroteAna, Luis, Marta', on);
    await close();
  }
});
