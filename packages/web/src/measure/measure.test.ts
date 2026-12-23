// The owner's week on the page (H-12): when a page counts as looked at, what is kept while the hub is away, and the line that
// says this week beside last week.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { DecisionCard, Looked, Measured } from '@fleet/protocol';
import { calls, draw, happens, hub, newPage, put, seen, wait } from '../page.testkit.ts';
import { onUnauthorized, wsManager } from '../data/index.ts';
import { measure, Week } from './index.ts';
import { Look, TOUCHED_MS } from './look.ts';
import { timeText } from './words.ts';

beforeEach(async () => { newPage(); await seen(true); put('location', { ...location, hash: '#/' }); });

const S = 1000, MIN = 60 * S;
/** What the hub was told, each report's stretches as [page, from, to] in seconds. */
const told = () => calls.filter((c) => c.path === '/api/measure' && c.body.looked).map((c) => (c.body.looked as Looked[]).map((l) => [l.page, l.from / S, l.to / S]));
/** How long that is, each moment once. */
const looked = () => new Set(told().flat().flatMap(([, from, to]) => Array.from({ length: Number(to) - Number(from) }, (_, i) => Number(from) + i))).size;
const goTo = (hash: string) => { put('location', { ...location, hash }); return happens('hashchange'); };
/** What the hub says to the page. */
let says = (_: object): void => undefined;
const hears = (msg: object) => act(async () => says(msg));
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});

test('H-12 AC-1: a page counts while it is visible and was touched in the last three minutes, each of Fleet\'s pages for itself', () => {
  const all: Array<[string, number, number]> = [];
  const look = new Look((l) => all.push([l.page, l.from, l.to]), 'fleet', true);
  look.settle(5 * S); // nobody touched it yet
  look.touch(10 * S);
  look.settle(20 * S);
  look.turn('session', 30 * S);
  look.show(false, 40 * S);
  look.settle(50 * S);
  look.show(true, 60 * S); // back within three minutes of the touch
  look.settle(TOUCHED_MS * 3); // and then nobody there, or the computer slept
  look.touch(TOUCHED_MS * 4);
  look.settle(TOUCHED_MS * 4 + S);
  assert.deepEqual(all, [['fleet', 10 * S, 20 * S], ['fleet', 20 * S, 30 * S], ['session', 30 * S, 40 * S], ['session', 60 * S, 10 * S + TOUCHED_MS], ['session', TOUCHED_MS * 4, TOUCHED_MS * 4 + S]]);
});

test('H-12 AC-1: the page reports it to the hub every few seconds and as it is left, by page, and nothing when nobody touched it', async () => {
  const stop = measure();
  await wait(MIN);
  assert.deepEqual(told(), []);
  await happens('pointermove');
  await wait(20 * S);
  await goTo('#/session/s1');
  await wait(5 * S);
  await seen(false);
  assert.deepEqual(told(), [[['fleet', 60, 75]], [['fleet', 75, 80], ['session', 80, 85]]]);
  assert.ok(typeof calls.at(-1)!.body.zone === 'string');
  await wait(MIN);
  assert.equal(looked(), 25, 'hidden, it counts no more');
  stop();
});

test('H-12 AC-4: a page that cannot reach the hub keeps counting, and sends all of it once it can', async () => {
  hub.set('/api/measure', () => { throw new Error('away'); });
  const stop = measure();
  await happens('keydown');
  await wait(2 * MIN);
  await happens('keydown');
  await wait(MIN);
  calls.length = 0;
  hub.delete('/api/measure');
  await wait(15 * S);
  assert.deepEqual(told(), [[['fleet', 0, 195]]]);
  calls.length = 0;
  await wait(15 * S);
  assert.deepEqual(told(), [[['fleet', 195, 210]]], 'what the hub took is not sent again');
  stop();
});

test('H-12 AC-4: what a page could not send before it was closed is sent by the next one that opens', async () => {
  hub.set('/api/measure', () => { throw new Error('away'); });
  // The page's storage lists its keys, as a browser's does.
  const kept: Record<string, string> = {};
  const was = localStorage;
  put('localStorage', Object.defineProperties(kept, { getItem: { value: (k: string) => kept[k] ?? null }, setItem: { value: (k: string, v: string) => { kept[k] = v; } }, removeItem: { value: (k: string) => { delete kept[k]; } } }));
  try {
    const first = measure();
    await happens('keydown');
    await wait(10 * S);
    first();
    hub.delete('/api/measure');
    calls.length = 0;
    const next = measure();
    await wait(15 * S);
    assert.deepEqual(told(), [[['fleet', 0, 10]]]);
    assert.deepEqual(Object.keys(kept), []);
    next();
  } finally { put('localStorage', was); }
});

test('H-12 AC-4: what was kept and the hub could not read is left out, and all beside it is still sent', async () => {
  const good = { page: 'fleet', from: 5000, to: 9000 };
  const kept: Record<string, string> = { 'fleet.looked.a': JSON.stringify([good, null, { ...good, to: 1.5 }, { ...good, page: 'My notes' }, { ...good, to: 5 * 3_600_000 }]), 'fleet.looked.b': '{' };
  const was = localStorage;
  put('localStorage', Object.defineProperties(kept, { getItem: { value: (k: string) => kept[k] ?? null }, setItem: { value: (k: string, v: string) => { kept[k] = v; } }, removeItem: { value: (k: string) => { delete kept[k]; } } }));
  try {
    const stop = measure();
    await wait(15 * S);
    assert.deepEqual(told(), [[['fleet', 5, 9]]]);
    stop();
  } finally { put('localStorage', was); }
});

test('H-12 AC-4: in a browser that keeps no cookie the report waits, and asks for no login again and again', async () => {
  const was = fetch, asked: number[] = [];
  let sent = 0;
  put('fetch', async () => { sent++; return new Response('{}', { status: 401 }); });
  onUnauthorized(() => asked.push(1));
  try {
    const stop = measure();
    await happens('keydown');
    await wait(MIN);
    stop();
    assert.ok(sent >= 3);
    assert.equal(asked.length, 0);
  } finally { onUnauthorized(null); put('fetch', was); }
});

test('H-12 AC-3: this week\'s numbers stand beside last week\'s in one line, read again as the owner comes back, and nothing from a hub that does not say', async () => {
  const numbers = (seconds: number): Measured => ({ week: { from: '2026-12-21', seconds, pages: {}, asked: 8, answered: 7, acts: 30, uncarded: 23 }, before: { from: '2026-12-14', seconds: 7500, pages: {}, asked: 12, answered: 11, acts: 14, uncarded: 9 } });
  const p = await draw(createElement(Week));
  assert.equal(p.text('week'), null);
  hub.set('/api/measure', () => numbers(4320));
  await seen(true);
  await wait(10);
  assert.deepEqual(['looked', 'asked', 'answered', 'acts'].map((x) => p.text(`week-${x}`)), ['1h 12m (last 2h 5m) looking at Fleet', '8 (12) asked', '7 (11) answered', '23 (9) commander acts, no card']);
  assert.match(String(p.props('week').title), /^This week, and last week in brackets: 1h 12m \(2h 5m\) looking at Fleet, 8 \(12\) asked of you, .*23 \(9\) acts of your commander without a card\. What you asked for in words counts; what may come from your answer to a card does not$/);
  hub.set('/api/measure', () => numbers(4380));
  await wait(MIN);
  assert.equal(p.text('week-looked'), '1h 13m (last 2h 5m) looking at Fleet');
  hub.set('/api/measure', () => { throw new Error('away'); });
  await wait(MIN);
  assert.equal(p.text('week-looked'), '1h 13m (last 2h 5m) looking at Fleet');
  await p.close();
});

test('H-12 AC-3: a card that comes or is answered is in the line at once, not at the next minute, and nothing else the hub says asks for the numbers', async () => {
  const card = (state: DecisionCard['state'], told?: string) => ({ t: 'card', card: { id: 'c1', state, told } });
  const reads = () => calls.filter((c) => c.path === '/api/measure').length;
  const week = { from: '2026-12-21', seconds: 0, pages: {}, asked: 0, answered: 0, acts: 0, uncarded: 0 };
  hub.set('/api/measure', () => ({ week, before: week }));
  wsManager.start();
  const p = await draw(createElement(Week));
  try {
    await hears({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [] });
    await hears({ t: 'cards', cards: [] });
    assert.equal(reads(), 1);
    hub.set('/api/measure', () => ({ week: { ...week, asked: 1 }, before: week }));
    await hears(card('open'));
    assert.equal(p.text('week-asked'), '1 (0) asked');
    hub.set('/api/measure', () => ({ week: { ...week, asked: 1, answered: 1 }, before: week }));
    await hears(card('answered', 'waiting'));
    assert.equal(p.text('week-answered'), '1 (0) answered');
    assert.equal(reads(), 3);
    await hears(card('answered', 'told'));
    await hears({ t: 'event', event: { id: 1, at: '', kind: 'audit.card.told', actor: 'system', data: {} } });
    assert.equal(reads(), 3, 'its asker heard: no number changed');
  } finally { await p.close(); wsManager.stop(); }
});

test('H-12 AC-3: a question of Claude Code\'s that comes or is answered is in the line at once too, also whether to trust a folder', async () => {
  const reads = () => calls.filter((c) => c.path === '/api/measure').length;
  const session = (more: object) => ({ id: 's1', name: 's1', role: 'worker', nodeId: 'n', state: 'busy', pendingPermission: null, gate: null, ...more });
  const after = async (more: object) => { await hears({ t: 'session', session: session(more) }); return reads(); };
  wsManager.start();
  const p = await draw(createElement(Week));
  try {
    await hears({ t: 'fleet', nodes: [], accounts: [], sessions: [session({})], suggestions: [], hub: null, events: [] });
    assert.equal(reads(), 1);
    assert.deepEqual([await after({ state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls', at: '1' } }), await after({})], [2, 3]);
    assert.deepEqual([await after({ state: 'gate', gate: 'trust' }), await after({ state: 'idle' })], [4, 5]);
    assert.deepEqual([await after({ state: 'gate', gate: 'onboarding' }), await after({ state: 'idle' })], [5, 5], 'a setup screen is no question the hub counts');
  } finally { await p.close(); wsManager.stop(); }
});

test('H-12 AC-3: time is said in whole minutes, and long times in hours', () => {
  assert.deepEqual([0, 59, 60, 3599, 3600, 90_000].map(timeText), ['0m', '0m', '1m', '59m', '1h 0m', '25h']);
});
