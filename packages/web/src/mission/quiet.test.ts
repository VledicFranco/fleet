// What the page says of what waits (H-22), drawn whole: people who wrote are no decision, so nothing counts them; where no
// decision is counted the status line says that none waits, only while it can know; a computer that is offline or full is
// named there; a clash in the calendar is amber on any day; and on a phone a tap on the count opens the tray.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, NodeInfo, PluginState, SessionInfo } from '@fleet/protocol';
import { personas, wsManager } from '../data/index.ts';
import { answered, draw, hub, hubSocket, newPage, put, reading, refusal, seen, wait, withoutStylesheets } from '../page.testkit.ts';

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
const COMMANDER = { chosen: 'lysica', inForce: 'lysica', personas: [], problem: null };
/** A question of hers, asked by the session she was before this one: it stands in her conversation. */
const hers = { id: 'c1', what: 'Ship the newsletter?', why: 'It is due today', options: [{ id: 'yes', label: 'Ship it', cost: 'nothing' }, { id: 'no', label: 'Hold it', cost: 'a day' }], recommend: 'yes', undo: 'tell her', asker: { kind: 'session', sessionId: 'her-before', name: 'lysica' }, by: 'supervisor', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-03T00:00:00Z', state: 'open' };
/** One of Fleet's own: no session asks it, so nothing on the map is about it. */
const fleets = { ...hers, id: 'c2', what: 'Keep the old backups?', asker: { kind: 'owner', name: 'Fleet' }, by: 'system' };

const FULL = () => reading(8192, 1, { limitMb: 7168, refuses: 'node memory cap reached: its sessions take 8192 MB' });
/** A task that is done only when the owner says so. */
const waits = { id: 7, objective: 'Ship the report', status: 'suspended', sessionId: null, nodeId: 'n1', cwd: '/w/shop', attempts: 1, maxAttempts: 3, updatedAt: '2026-01-01T00:00:00Z' };
const taskEvent = (id: number) => ({ t: 'event', event: { id, at: '1970-01-01T00:00:00Z', kind: 'task.claimed', sessionId: 's1', data: {} } });

/**
 * `low`: a wide window that is low, where the tray is a sheet too. `cover`: a panel stands beside the canvas. `commander`: what the hub answers when asked who commands, and when.
 * `tasks`, `resources`: what it answers when asked for the tasks and for what the computers take, and when; else no task, and a reading with no computer that is full.
 */
async function page(o: { nodes?: NodeInfo[]; sessions?: SessionInfo[]; phone?: boolean; low?: boolean; full?: boolean; accounts?: AccountInfo[]; cover?: 'none' | 'side'; herShows?: string; commander?: Promise<object>; tasks?: () => unknown; resources?: () => unknown } = {}) {
  newPage();
  shown.length = 0;
  put('matchMedia', (q: string) => ({ matches: o.phone ? /max-width: 1000px|max-aspect-ratio/.test(q) : !!o.low && /max-height: 480px/.test(q), addEventListener: () => undefined, removeEventListener: () => undefined }));
  hub.set('/api/tasks', o.tasks ?? (() => ({ tasks: [] })));
  hub.set('/api/lysica/personas', () => o.commander ?? COMMANDER);
  if (o.full || o.resources) hub.set('/api/resources', o.resources ?? FULL);
  const socket = hubSocket();
  wsManager.start();
  void personas.load(); // the app asks who commands (lysica/useLysica.ts, usePersonas)
  const p = await draw(createElement(Mission, { cover: o.cover ?? 'none', dialog: false, chat: { right: 0, bottom: 0 }, narrow: !!o.phone, herAsks: false, herShows: o.herShows ?? '' }));
  const fleet = { nodes: o.nodes ?? [node('n1', 'desk')], accounts: o.accounts ?? [account], sessions: o.sessions ?? [idle], hub: null };
  /** The hub greets, says all that waits, and answers what the page asked it as it opened: from then on all of it is told. */
  const heard = async (plugins: PluginState[] = [], cards: object[] = []) => { await socket.opens(fleet); await socket.says({ t: 'plugins', plugins }); await socket.says({ t: 'cards', cards }); await socket.says({ t: 'pong' }); await wait(3100); await answered(); };
  return { p, socket, fleet, heard, close: async () => { await p.close(); wsManager.stop(); } };
}

test('H-22 AC-4: until the page knows who commands, and so whether a first step is the owner\'s to take, it does not say that no decision waits; nor beside that step once it knows', async () => {
  let answer!: (says: object) => void;
  assert.equal(personas.get().loaded, false, 'the first test of this file: a page learns once who commands');
  const { p, heard, close } = await page({ commander: new Promise((yes) => { answer = yes; }) });
  await heard();
  assert.deepEqual([p.text('no-decision'), p.text('mission-setup')], [null, null], 'all that waits is told, who commands is not');
  answer({ ...COMMANDER, chosen: null });
  await answered();
  assert.deepEqual([p.text('no-decision'), p.text('mission-setup') !== null], [null, true], 'nobody chose yet: that is the owner\'s to do');
  await close();
});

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
  const away = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed', false), node('n3', 'barn', false)] });
  await away.heard();
  assert.equal(away.p.text('no-decision'), 'Offline: shed and barn.');
  // A name that a phone cuts is whole on the map: the line is a button that goes to the computer, and to the next of them.
  for (let i = 0; i < 3; i++) await away.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n2', 'n:n3', 'n:n2']);
  await away.close();
  const full = await page({ full: true });
  await full.heard();
  assert.equal(full.p.text('no-decision'), 'Full: desk.');
  await full.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n1']);
  await full.close();
  // The full one waits for the owner: it is said first and gone to first, wherever it stands among the computers, so a line that is cut keeps it.
  const both = await page({ full: true, nodes: [node('n2', 'shed', false), node('n1', 'desk')] });
  await both.heard();
  assert.equal(both.p.text('no-decision'), 'Full: desk. Offline: shed.');
  for (let i = 0; i < 2; i++) await both.p.tap('no-decision');
  assert.deepEqual(shown, ['n:n1', 'n:n2']);
  await both.close();
  // That no decision waits names no computer, and goes nowhere: where a phone's line is full its shape stands for the words, which stay for who hears the page.
  const none = await page();
  await none.heard();
  await none.p.tap('no-decision');
  assert.deepEqual([none.p.props('no-decision').onClick, none.p.text('no-decision'), none.p.props('status')['data-counts'], shown], [undefined, 'No decision waits.', 0, []]);
  assert.equal(none.p.with('status', 'data-tone'), 0, 'the shape that stands for the words is no state: nothing there is marked as needing the owner');
  await none.close();
});

test('H-22 AC-6: the page claims nothing before the hub has said what waits, nor from the moment it is away', async () => {
  const { p, socket, fleet, close } = await page();
  assert.equal(p.text('no-decision'), null, 'not connected yet');
  await socket.opens(fleet);
  assert.equal(p.text('no-decision'), null, 'the computers are told, what waits is not yet');
  await wait(3100);
  assert.equal(p.text('no-decision'), null, 'three seconds later it is not told either: no clock says that');
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  assert.equal(p.text('no-decision'), null, 'the hub ends its greeting itself, by answering what the page asked');
  await socket.says({ t: 'pong' });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await socket.gone();
  assert.equal(p.text('no-decision'), null, 'at once: before the page says since when it is away');
  await wait(2000);
  assert.deepEqual([p.text('no-decision'), /^as of /.test(p.text('ws-status') ?? '')], [null, true]);
  // Back: the page was read before, and this hub has not said yet what waits now.
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  assert.deepEqual([p.text('ws-status'), p.text('no-decision')], ['live', null]);
  await socket.says({ t: 'pong' });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
});

test('H-22 AC-6: no clock makes the claim: with what waits still on its way three and ten seconds after the fleet was told, the page says nothing, and then counts the clash that comes; for a hub that never answers it never claims', async () => {
  const { p, socket, fleet, close } = await page();
  await socket.opens(fleet);
  await wait(3100);
  assert.equal(p.text('no-decision'), null, 'a link that stalled between two of the hub\'s words');
  await wait(8000);
  assert.equal(p.text('no-decision'), null, 'nor after ten seconds');
  await socket.says({ t: 'plugins', plugins: [calendar('2026-01-02')] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  assert.deepEqual([p.text('count-needs-you'), p.text('no-decision')], ['1needs you', null]);
  await close();
  // An older hub greets and never answers: the page counts and lists as ever, and says nothing where no decision is counted.
  const old = await page({ sessions: [busy] });
  await old.socket.opens(old.fleet);
  await old.socket.says({ t: 'plugins', plugins: [slack] });
  await old.socket.says({ t: 'cards', cards: [] });
  await wait(11_000);
  assert.deepEqual([old.p.text('no-decision'), old.p.text('count-working'), old.p.text('people-wrote')], [null, '1working', '3 people wroteAna, Luis, Marta']);
  assert.equal(old.p.text('needs-you-toggle'), '3 people wrote', 'the head of the tray claims nothing either: it is named by what the tray holds');
  await old.close();
});

test('H-22 AC-4, AC-6: the page claims nothing until the tasks have answered since it was opened, seen again or back in reach, nor once a request for them failed or is under way for longer than a moment', async () => {
  const out: Array<(r: object) => void> = [], answer = async (r: object) => { for (const yes of out.splice(0)) yes(r); await answered(); };
  const { p, socket, fleet, heard, close } = await page({ tasks: () => new Promise((yes) => { out.push(yes); }) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'the hub told all it tells by itself; whether a task waits for a yes it has not answered');
  await wait(4000);
  assert.equal(p.text('no-decision'), null, 'no clock says it either');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // A task changed: for a moment what was said stands, so that the line does not blink at each of them; an answer that takes longer is not known.
  await socket.says(taskEvent(61));
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await wait(2100);
  assert.equal(p.text('no-decision'), null, 'what the hub says of the tasks now is under way for more than 2 s');
  await answer({ tasks: [waits] });
  assert.deepEqual([p.text('count-needs-you'), p.text('no-decision'), p.text('task-confirm')], ['1needs you', null, 'Confirm']);
  await answer({ tasks: [] });
  await socket.says(taskEvent(62));
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // Seen again: the hub answers what the page asks then, and the tasks are asked anew; what they said while nobody looked is no answer to that.
  await seen(false);
  await answer({ tasks: [] });
  await seen(true);
  await socket.says({ t: 'pong' });
  await answered();
  assert.equal(p.text('no-decision'), null, 'seen again, the tasks not answered since');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // Away and back: the hub greets again and says that all is told. What the tasks said before it went is no answer to what waits now.
  await socket.gone();
  await wait(2000);
  await socket.opens(fleet);
  await socket.says({ t: 'plugins', plugins: [] });
  await socket.says({ t: 'cards', cards: [] });
  await socket.says({ t: 'pong' });
  assert.deepEqual([p.text('ws-status'), p.text('no-decision')], ['live', null], 'back in reach, the tasks not answered since');
  await answer({ tasks: [] });
  assert.equal(p.text('no-decision'), 'No decision waits.');
  await close();
  // The hub answers that it cannot say, each time: nothing is claimed, however often it is asked; once it answers, it is.
  let asked = 0;
  const failing = await page({ tasks: () => { asked++; throw refusal('the hub cannot say', 500); } });
  await failing.heard();
  await wait(11_000);
  assert.deepEqual([failing.p.text('no-decision'), asked >= 3], [null, true]);
  await failing.socket.says({ t: 'pong' }); // the hub is there all the while
  hub.set('/api/tasks', () => ({ tasks: [] }));
  await wait(5000);
  assert.equal(failing.p.text('no-decision'), 'No decision waits.');
  // One request that fails after a good one takes the claim back at once: the answer that stands is no longer known to be so.
  hub.set('/api/tasks', () => { throw refusal('the hub cannot say', 500); });
  await failing.socket.says(taskEvent(63));
  await answered();
  assert.equal(failing.p.text('no-decision'), null);
  await failing.close();
});

test('H-22 AC-4, AC-6: tasks that change one after another, each before the hub answered, do not keep the claim standing: an answer is taken though a later asking began, and no asking is under way for more than 2 s while the page still claims', async () => {
  let answers: () => unknown = () => ({ tasks: [] });
  const { p, socket, heard, close } = await page({ tasks: () => answers() });
  await heard();
  assert.equal(p.text('no-decision'), 'No decision waits.');
  // A task changes every 1.5 s, and each answer takes 1.8 s and says that one waits for the owner's yes.
  answers = () => new Promise((yes) => { setTimeout(() => yes({ tasks: [waits] }), 1800); });
  await socket.says(taskEvent(71));
  await wait(1500);
  await socket.says(taskEvent(72));
  await wait(600);
  assert.deepEqual([p.text('no-decision'), p.text('count-needs-you')], [null, '1needs you'], '2.1 s after the first of them: its answer came at 1.8 s and is taken, though another asking began at 1.5 s');
  await wait(900);
  await socket.says(taskEvent(73));
  await wait(1500);
  await socket.says(taskEvent(74));
  await wait(1500);
  assert.deepEqual([p.text('no-decision'), p.text('count-needs-you')], [null, '1needs you'], 'and so it stays while they keep coming');
  answers = () => ({ tasks: [] });
  await socket.says(taskEvent(75));
  await answered();
  await wait(400);
  assert.equal(p.text('no-decision'), 'No decision waits.', 'the newest answer stands: one that began before it and comes after it changes nothing');
  // The hub answers no more at all while they keep changing: 2 s after the first asking that nothing answered the page knows nothing, however many began since.
  answers = () => new Promise(() => undefined);
  await socket.says(taskEvent(76));
  await wait(1500);
  await socket.says(taskEvent(77));
  assert.equal(p.text('no-decision'), 'No decision waits.', '1.5 s after it');
  await wait(600);
  assert.equal(p.text('no-decision'), null, '2.1 s after it: the asking that began at 1.5 s gave it no more time');
  await wait(900);
  await socket.says(taskEvent(78));
  await wait(1000);
  assert.equal(p.text('no-decision'), null);
  await close();
});

test('H-22 AC-4, AC-5: which computer is full is known only by a reading: before the first, and after one that failed, the page says neither that a computer is full nor that no decision waits', async () => {
  let reads!: (r: object) => void;
  const { p, socket, heard, close } = await page({ resources: () => new Promise((yes) => { reads = yes; }) });
  await heard();
  assert.equal(p.text('no-decision'), null, 'the hub told all that waits, and no reading says whether a computer is full');
  reads(FULL());
  await answered();
  assert.equal(p.text('no-decision'), 'Full: desk.');
  // A reading that fails un-says nothing: the computer was full when last read, and the page does not say that no decision waits.
  hub.set('/api/resources', () => { throw refusal('the hub cannot say', 500); });
  await wait(10_000);
  assert.equal(p.text('no-decision'), null);
  await socket.says({ t: 'pong' }); // the hub is there all the while: a socket that says nothing for 15 s is given up
  hub.set('/api/resources', FULL);
  await wait(10_000);
  assert.equal(p.text('no-decision'), 'Full: desk.');
  await close();
  // Left and seen again: the reading from before is none of now, also where it named no computer at all.
  const back = await page();
  await back.heard();
  assert.equal(back.p.text('no-decision'), 'No decision waits.');
  await seen(false);
  hub.set('/api/resources', () => new Promise((yes) => { reads = yes; }));
  await seen(true);
  await back.socket.says({ t: 'pong' });
  await answered();
  assert.equal(back.p.text('no-decision'), null, 'seen again, the tasks answered and no reading since');
  reads({});
  await answered();
  assert.equal(back.p.text('no-decision'), 'No decision waits.');
  await back.close();
});

test('H-22 AC-5: that a computer is offline is the hub\'s own word: it is named while no reading is there and while the tasks are not known; that one is full waits for the reading', async () => {
  const no = () => { throw refusal('the hub cannot say', 500); };
  const { p, socket, heard, close } = await page({ nodes: [node('n1', 'desk'), node('n2', 'shed', false)], resources: no, tasks: no });
  await heard();
  assert.equal(p.text('no-decision'), 'Offline: shed.');
  await p.tap('no-decision');
  assert.deepEqual(shown, ['n:n2']);
  await socket.says({ t: 'pong' }); // the hub is there all the while
  hub.set('/api/resources', FULL);
  await wait(10_000);
  assert.equal(p.text('no-decision'), 'Full: desk. Offline: shed.', 'a reading says that desk is full; the tasks still do not answer');
  await close();
  // With every computer there, the same two requests failing leave nothing to say.
  const all = await page({ resources: no, tasks: no });
  await all.heard();
  assert.equal(all.p.text('no-decision'), null);
  await all.close();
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

test('H-22 AC-7: a tap on the count always shows something: under a side panel, where no tray stands, the map goes to what waits, in a low window too; the panel closes for the tray only where the map has nothing of it; and what stands in her conversation alone leads to her, not to a sheet of people who wrote', async () => {
  const low = await page({ sessions: [idle, asks], low: true, cover: 'side' });
  await low.heard();
  assert.equal(low.p.text('needs-you-toggle'), null, 'no tray under a panel');
  await low.p.tap('count-needs-you');
  assert.deepEqual(shown, ['s:s2']);
  await low.close();
  // One of Fleet's own questions has no place on the map: the panel gives way to the tray.
  const went: string[] = [], address = (hash: string) => put('location', { hash, protocol: 'http:', host: 'hub.test', replace: (to: string) => { went.push(to); } });
  const side = await page({ cover: 'side' });
  await side.heard([], [fleets]);
  address('#/accounts');
  await side.p.tap('count-needs-you');
  assert.deepEqual([shown, went], [[], ['#/']]);
  address('#/');
  await side.close();
  const phone = await page({ phone: true, herShows: 'card-c1' });
  await phone.heard([slack], [hers]);
  assert.deepEqual([phone.p.text('count-needs-you'), phone.p.text('people-wrote'), phone.p.props('needs-you-toggle')['aria-expanded']], ['1needs you', '3 people wroteAna, Luis, Marta', false]);
  await phone.p.tap('count-needs-you');
  assert.deepEqual([phone.p.props('needs-you-toggle')['aria-expanded'], shown], [false, ['lysica']]);
  await phone.close();
  const desk = await page({ herShows: 'card-c1' });
  await desk.heard([slack], [hers]);
  await desk.p.tap('count-needs-you');
  assert.deepEqual(shown, ['lysica'], 'at a desk too: the count leads to where it is answered');
  await desk.close();
});
