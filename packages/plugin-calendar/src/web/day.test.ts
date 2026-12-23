// The face without a browser: it uses no hooks, so it is called as the function it is and its elements are walked. What it
// draws of a day, what it asks of the page, and that a shape it does not know draws nothing of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement, type ReactElement, type ReactNode } from 'react';
import type { PluginCard } from '@fleet/protocol';
import type { DayFace } from '../day.ts';
import { instantOf } from '../zone.ts';
import { Day, span, when } from './Day.tsx';

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
/** Every host element under `node`, with the components called. */
function walk(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (node === null || typeof node !== 'object' || !('props' in node)) return [];
  const e = node as Element;
  if (typeof e.type === 'function') return walk((e.type as (p: unknown) => ReactNode)(e.props));
  return [e, ...walk(e.props.children)];
}
const text = (node: ReactNode): string => (
  Array.isArray(node)
    ? node.map(text).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : node && typeof node === 'object' && 'props' in node
    ? text((node as Element).props.children) : ''
);

const NOW = new Date('2026-12-19T10:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(NOW);
const face: DayFace = {
  accounts: [{ id: 'a', title: 'Job', known: true }, { id: 'b', title: 'Home', known: false }],
  blocks: [
    { id: 'call', title: 'Call', start: at(-10), end: at(30), by: [0, 1] },
    { id: 'review', title: 'Review', start: at(60), end: at(120), by: [0], clash: true },
    { id: 'dentist', title: 'Dentist', start: at(75), end: at(120), by: [1], clash: true, tentative: true },
  ],
  banners: [{ id: 'trip', from: today, to: today, title: 'Trip', by: [1] }, { id: 'later', from: '2030-01-01', to: '2030-01-01', title: 'Not today', by: [1] }],
  later: [{ id: 'next', title: 'Breakfast', start: at(26 * 60), end: at(27 * 60), by: [1] }],
};
const card: PluginCard = {
  id: 'day', kind: 'day', title: 'Your day', tone: 'needs-you', at: NOW.toISOString(), data: face,
  blocks: [
    {
      type: 'list', title: 'For you', more: 2,
      items: [
        {
          id: 'pair', instance: 'a', title: '«Review» and «Dentist»', tone: 'needs-you', at: at(75), until: at(120),
          actions: [{ id: 'fine', label: 'It\'s fine' }],
        },
      ],
    },
    {
      type: 'list', title: 'Today',
      items: [
        {
          id: 'call', instance: 'a', title: 'Call', at: at(-10), until: at(30),
          actions: [{ id: 'join', label: 'Join', primary: true, href: 'https://video.example/1' }],
        },
        { id: 'review', instance: 'a', title: 'Review', at: at(60), actions: [{ id: 'join', label: 'Join', href: 'https://video.example/2' }] },
      ],
    },
  ],
};
const BLOCKS = createElement('p');
const draw = (where: 'card' | 'panel', over: Partial<PluginCard> = {}, lost = false) => {
  const pressed: string[][] = [];
  const all = walk(Day({ card: { ...card, ...over }, where, now: NOW, lost, act: (...a) => { pressed.push(a as string[]); }, busy: () => false, blocks: BLOCKS, icon: () => null }) as ReactNode);
  const of = (name: string) => all.filter((e) => String(e.props.className ?? '').split(' ').includes(name));
  return { all, of, pressed, press: (e: Element) => (e.props.onClick as (ev: object) => void)({ stopPropagation() {} }) };
};

test('it draws a day it knows, and the card\'s blocks for any other shape', () => {
  for (const data of [undefined, null, {}, { accounts: [], blocks: 'x', banners: [], later: [] }]) assert.equal(
    Day({ card: { ...card, data }, where: 'card', now: NOW, lost: false, act: () => {}, busy: () => false, blocks: BLOCKS, icon: () => null }), BLOCKS
  );
  const { of } = draw('card');
  assert.deepEqual(of('cal-block').map((e) => e.props['aria-label']).map((l) => String(l).split(',')[0]), ['Call', 'Review', 'Dentist']);
  assert.deepEqual(of('cal-banner').map((e) => text(e)), ['Trip']);
  assert.match(text(of('cal-later')[0]), /Breakfast/);
  assert.equal(of('cal-now').length, 1);
});

test('on the canvas three whole days fit, and how many more there are is said', () => {
  const banners = Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, from: today, to: today, title: `W${i}`, by: [0] }));
  const small = draw('card', { data: { ...face, banners } }), open = draw('panel', { data: { ...face, banners } });
  assert.deepEqual([small.of('cal-banner').length, small.of('cal-rest').map((e) => text(e))], [3, ['+2']]);
  assert.deepEqual([open.of('cal-banner').length, open.of('cal-rest').length], [5, 0]);
});

test('on the canvas a short meeting is as high as a line of its name, in the lowest card too, and the one after it keeps its own', () => {
  const short = [{ id: 'a', title: 'Stand-up', start: at(30), end: at(45), by: [0] }, { id: 'b', title: 'Lunch', start: at(60), end: at(90), by: [0] }];
  const box = draw('card', { data: { ...face, blocks: short } }).of('cal-block').map((e) => e.props.style as { height: string; left: string; width: string });
  // The timeline of the lowest card is 96 px for six hours; a line of a name is 14.
  for (const b of box) assert.ok((parseFloat(b.height) / 100) * 96 >= 14, b.height);
  assert.deepEqual(box.map((b) => [b.left, b.width]), [['0%', '50%'], ['50%', '50%']]);
});

test('a clash is said in shape and in words, what is not settled too, and an account nobody knows is marked', () => {
  const { of } = draw('card');
  assert.equal(of('cal-clash').length, 2);
  assert.equal(of('cal-mark').length, 2);
  assert.match(String(of('cal-tentative')[0].props['aria-label']), /clashes, not settled$/);
  const left = of('cal-block').map((e) => (e.props.style as { left: string; width: string }));
  assert.deepEqual(left.map((s) => [s.left, s.width]), [['0%', '100%'], ['0%', '50%'], ['50%', '50%']]);
  assert.deepEqual([of('cal-not-known').map((e) => text(e)), of('cal-unsure').length], [['Home ?'], 1]);
  assert.equal(text(draw('panel', { data: { ...face, blocks: [] } }).of('cal-empty')[0]), 'Nothing known here');
});

test('where the next hours are empty the canvas says what comes after them, and never calls an hour free that nobody knows', () => {
  const late = { id: 'late', title: 'Concert', start: at(8 * 60), end: at(9 * 60), by: [0], clash: true };
  const quiet = { ...face, blocks: [{ ...late, id: 'gone', title: 'Over', start: at(-50), end: at(-20) }, late] };
  const said = (o: object) => { const d = draw('card', { data: { ...quiet, ...o } }); return [d.of('cal-line').length, text(d.of('cal-ahead')[0]), d.of('cal-title').map((e) => text(e))]; };
  assert.deepEqual(said({}), [0, 'Nothing known in the next hours', ['Concert', 'Breakfast']], 'and not what is over');
  assert.deepEqual(said({ accounts: [face.accounts[0]] })[1], 'Nothing in the next hours');
  assert.equal(draw('card', { data: quiet }).of('cal-mark').length, 1, 'a clash among them is marked');
  assert.equal(draw('card').of('cal-ahead').length, 0, 'while something is on, the hours are drawn');
});

test('what the canvas has no room for is counted, of the last day it tells of', () => {
  const on = (day: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${day}.${i}`, title: `E${day}.${i}`, start: at(day * 24 * 60 + i * 5), end: at(day * 24 * 60 + i * 5 + 5), by: [0], tentative: i === 0 }));
  const more = (o: Partial<DayFace>) => draw('card', { data: { ...face, ...o } }).of('cal-later').map((e) => text(e).match(/and \d+ more$/)?.[0]);
  assert.deepEqual(more({ blocks: [...face.blocks, ...on(1, 8)], later: on(1, 6) }), ['and 6 more'], 'two are told');
  assert.deepEqual(more({ blocks: [], later: on(3, 6), laterMore: 4 }), ['and 4 more']);
  assert.deepEqual(more({ blocks: on(1, 2), later: on(1, 2) }), [undefined]);
  assert.match(text(draw('card', { data: { ...face, blocks: on(1, 2), later: [] } }).of('cal-open')[0]), /not settled$/);
});

test('while the hub is out of reach a link still opens, and what the hub would do is off', () => {
  const off = (lost: boolean) => draw('panel', {}, lost).of('cal-acts').flatMap((e) => walk(e)).filter((e) => e.type === 'button').map((e) => [text(e).slice(0, 4), e.props.disabled]);
  assert.deepEqual(off(true), [['It\'s', true], ['Join', false], ['Join', false]]);
  assert.ok(off(false).every(([, disabled]) => !disabled));
});

test('an hour at the end of the window has its line, and no name cut in half', () => {
  const hours = draw('card').of('cal-hour'), named = hours.filter((h) => text(h));
  assert.ok(hours.length > 3 && named.length === hours.length - 1, `${named.length} of ${hours.length}`);
  assert.equal(text(hours.at(-1)!), '');
});

test('a link says where it goes: whoever sent the invitation chose it', () => {
  const join = draw('panel').of('cal-acts').flatMap((e) => walk(e)).filter((e) => e.type === 'button')[1];
  assert.deepEqual([join.props.title, text(join)], ['video.example', 'Joinvideo.example']);
});

test('on the canvas only the meeting that is on can be joined; opened, every line has its buttons, and the page opens them', () => {
  const small = draw('card');
  assert.deepEqual(small.of('cal-btn').map((e) => [text(e), e.props.title]), [['JoinCallvideo.example', 'video.example']], 'whose link it is stands on it: the title is whoever invited\'s');
  small.press(small.of('cal-btn')[0]);
  assert.deepEqual(small.pressed, [['join', 'call']]);
  const open = draw('panel');
  const list = open.all.filter((e) => e.props.className === 'cal-acts').flatMap((e) => walk(e)).filter((e) => e.type === 'button');
  for (const b of list) open.press(b);
  assert.deepEqual(open.pressed, [['fine', 'pair'], ['join', 'call'], ['join', 'review']]);
  assert.match(text(open.of('cal-more')[0]), /and 2 more/);
});

test('invitations nobody answered never take the place of the meeting that is on: anyone can send one', () => {
  const on = (id: string, over: object) => ({ id, title: id, start: at(-60), end: at(120), by: [0], ...over });
  const joins = (...blocks: DayFace['blocks']) => draw('card', {
    data: { ...face, blocks },
    blocks: [{ type: 'list', items: blocks.map((b) => ({ id: b.id, title: b.title, actions: [{ id: 'join', label: 'Join', href: `https://${b.id}.example/` }] })) }],
  }).of('cal-btn').map((e) => e.props.title);
  const strange = [on('one', { tentative: true }), on('two', { tentative: true })], board = on('board', { start: at(0), end: at(60) });
  assert.deepEqual(joins(...strange, board), ['board.example', 'one.example']);
  assert.deepEqual(joins(...strange), ['one.example', 'two.example'], 'the owner may go to one they never answered');
  assert.deepEqual(joins(on('room', { start: at(-120) }), on('call', {}), board), ['board.example', 'call.example'], 'of those they did answer, what begins now');
});

test('on the canvas it shows from an hour ago, opened all that is in the day, in any zone', () => {
  const hour = 3_600_000, now = NOW.getTime();
  assert.deepEqual([span(face, 'card', now, 'CET').from, span(face, 'card', now, 'CET').to], [now - hour, now + 5 * hour]);
  const late: DayFace = { ...face, blocks: [{ id: 'n', title: 'N', by: [0], start: '2026-10-24T21:00:00.000Z', end: '2026-10-25T23:30:00.000Z' }] };
  const day = span(late, 'panel', Date.parse('2026-10-25T10:00:00Z'), 'CET');
  assert.deepEqual([day.from, day.to], [instantOf('2026-10-25', 0, 'CET'), instantOf('2026-10-26', 0, 'CET')], 'a day of 25 hours, and no more than the day');
  const calm = span({ ...face, blocks: [] }, 'panel', Date.parse('2026-12-19T12:00:00Z'), 'CET');
  assert.deepEqual([calm.from, calm.to], [instantOf('2026-12-19', 420, 'CET'), instantOf('2026-12-19', 1260, 'CET')]);
});

test('a line says when in the owner\'s own words, and a whole day never moves', () => {
  for (const z of ['CET', 'EST5EDT', 'Etc/GMT-14', 'Etc/GMT+12']) {
    assert.equal(when({ at: '2026-12-19' }, '2026-12-19', z), 'Today');
    assert.equal(when({ at: '2026-12-19', until: '2026-12-20' }, '2026-12-19', z), 'Today – Tomorrow');
    assert.match(when({ at: '2026-12-25', until: '2026-12-25' }, '2026-12-19', z), /25/);
  }
  assert.equal(when({}, '2026-12-19', 'CET'), '');
  assert.match(when({ at: '2026-12-20T09:00:00Z' }, '2026-12-19', 'CET'), /^Tomorrow, /);
  const until = (end: string) => when({ at: '2026-12-19T21:00:00Z', until: end }, '2026-12-19', 'CET');
  assert.ok(!/Tomorrow/.test(until('2026-12-20T00:30:00Z')), 'over a night the hour says enough');
  assert.match(until('2026-12-21T09:00:00Z'), / – .*21.*, /);
});

test('the face writes no address and reaches for nothing: every link goes through the page', () => {
  for (const name of ['Day.tsx', 'index.ts', 'day.css']) {
    const code = fs.readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    for (const bad of [
      'href=', 'src=', 'window.open', 'location', 'dangerouslySetInnerHTML', 'url(', 'fetch(',
    ]) assert.ok(!code.includes(bad), `${name} has ${bad}`);
  }
});
