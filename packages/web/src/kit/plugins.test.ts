// The states of the canvas, the plugins' rules, the addresses of the panels, the hosts of links, and times in the owner's
// words. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AccountInfo, PluginInstance, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { attention } from './attention.ts';
import { spanText, whenText } from './format.ts';
import { hostOf, saysHost, shortHost } from './host.tsx';
import { cardTone, silent, troubleOf, waits, wrote } from './plugins.ts';
import { cardPath, connectionPath, connectPath, parseRoute, sessionPath } from './route.ts';
import { accountTone, asTone, sessionTone, sessionWords, taskTone, worstTone, type Tone } from './tone.tsx';

const instance = (health: string, more: object = {}) => ({ id: 'c1', title: 'Work', health, detail: null, ...more }) as unknown as PluginInstance;
const plugin = (health: string, cards: object[] = [], info: object | null = { oauth: true, multiple: true }) => ({ id: 'slack', info, instances: [instance(health)], cards }) as unknown as PluginState;

test('a group shows its most urgent state, and a state from a newer hub is «not known»', () => {
  assert.equal(worstTone(['quiet', 'working', 'broken']), 'broken');
  assert.equal(worstTone(['broken', 'needs-you']), 'needs-you');
  assert.equal(worstTone([]), 'quiet');
  assert.deepEqual([asTone('sparkling'), asTone(undefined), asTone('done')], ['unknown', 'unknown', 'done']);
});

test('a session and an account: only what the owner has to do asks for them', () => {
  const s = (state: string, more: object = {}) => ({ state, role: 'worker', ...more }) as unknown as SessionInfo;
  assert.deepEqual([sessionTone(s('busy'), 0, true), sessionTone(s('idle'), 0, true), sessionTone(s('idle'), 1, true), sessionTone(s('limited'), 0, true), sessionTone(s('busy'), 0, false)], ['working', 'quiet', 'needs-you', 'needs-you', 'unknown']);
  const a = (status: string) => ({ status }) as unknown as AccountInfo;
  assert.deepEqual([accountTone(a('needs-login'), true), accountTone(a('depleted'), true), accountTone(a('ready'), false)], ['needs-you', 'quiet', 'unknown'], 'an account out of usage comes back on its own');
  assert.deepEqual([sessionTone(s('awaiting-permission'), 1, false), sessionTone(s('exited'), 0, false), accountTone(a('needs-login'), false)], ['unknown', 'done', 'unknown'], 'nothing on a computer that is away asks for the owner, and what ended has ended');
  const t = (status: string) => ({ status }) as unknown as TaskInfo;
  assert.deepEqual([taskTone(t('working'), true), taskTone(t('working'), false), taskTone(t('suspended'), false), taskTone(t('residual'), true)], ['working', 'unknown', 'needs-you', 'done']);
});

test('what a session is doing is said in plain words, never the protocol\'s', () => {
  const says = (state: string, gate?: string) => sessionWords({ state, gate } as unknown as SessionInfo, 'needs-you');
  assert.deepEqual([says('gate', 'trust'), says('gate', 'login'), says('gate', 'onboarding'), says('gate', 'other'), says('limited'), says('awaiting-permission')],
    ['asks about its folder', 'asks to log in', 'at a setup screen', 'asks in its terminal', 'out of usage', 'needs approval']);
  assert.equal(sessionWords({ state: 'gate', gate: 'trust', otherFolder: true } as unknown as SessionInfo, 'needs-you'), 'asks in its terminal', 'which folder is said whole under it');
  assert.equal(sessionWords({ state: 'idle' } as unknown as SessionInfo, 'unknown'), 'not known');
  const waits = (state: string, suggestions: number, asks: string | null, tone: Tone = 'needs-you') => { const s = { state, role: 'worker' } as unknown as SessionInfo; return sessionWords(s, tone, attention(s, suggestions, true, asks)); };
  assert.deepEqual([waits('idle', 0, 'Publish it?'), waits('busy', 0, 'Publish it?'), waits('idle', 1, null), waits('awaiting-permission', 1, 'Publish it?'), waits('idle', 1, 'Publish it?', 'unknown')],
    ['asks you', 'asks you', 'has a suggestion', 'needs approval', 'not known'], 'one that waits on the owner besides what it is doing says that, and what its own screen asks comes first');
});

test('a link says the host it really goes to, with the end that says whose it is, and only when its words do not', () => {
  assert.deepEqual([hostOf('https://docs.example.com/a?b'), hostOf('https://docs.test@example.com/'), hostOf('not an address')], ['docs.example.com', 'example.com', '']);
  assert.equal(shortHost('docs.example.com'), 'docs.example.com');
  const long = shortHost(`accounts.example.com.${'a'.repeat(40)}.evil.test`);
  assert.equal(long.length, 28);
  assert.match(long, /^….*\.evil\.test$/);
  assert.deepEqual([saysHost('docs.example.com', 'https://docs.example.com/x'), saysHost('https://docs.example.com/x', 'https://docs.example.com/x')], [true, true]);
  assert.deepEqual([saysHost('the docs', 'https://docs.example.com'), saysHost('https://docs.example.com', 'https://evil.test'), saysHost('docs.example.com', 'https://docs.example.com.evil.test')], [false, false, false]);
  assert.equal(saysHost('https://ехample.com', 'https://ехample.com'), false, 'letters of another alphabet that look the same are not the host');
});

test('what is wrong with a connection, and the one button that mends it', () => {
  const says = (health: string, info?: object | null) => { const t = troubleOf(plugin(health, [], info === undefined ? { oauth: true } : info), instance(health)); return t && [t.tone, t.fix]; };
  assert.equal(says('ok'), null);
  assert.deepEqual(says('auth'), ['needs-you', 'login']);
  assert.deepEqual(says('auth', { oauth: false, fields: [{ name: 'token', kind: 'secret' }] }), ['needs-you', 'settings'], 'without a login page a new key is typed in');
  assert.deepEqual(says('auth', { oauth: false, fields: [{ name: 'how', kind: 'choice' }] }), ['needs-you', 'again'], 'with nothing to type, it asks for a new link');
  assert.deepEqual(says('setup'), ['needs-you', 'settings']);
  assert.deepEqual(says('stale'), ['unknown', 'again']);
  assert.deepEqual(says('melting'), ['broken', 'again'], 'a health from a newer hub');
  assert.deepEqual(says('auth', null), ['needs-you', 'settings'], 'a plugin this release does not have can only be removed there');
});

test('a card whose account does not answer is not shown as if it were true, but what waits still waits', () => {
  const card = (tone: string) => ({ id: 'x', instance: 'c1', tone, blocks: [] });
  const tone = (health: string, own: string) => { const p = plugin(health, [card(own)]); return cardTone(p, p.cards[0]); };
  assert.deepEqual([tone('ok', 'quiet'), tone('stale', 'quiet'), tone('error', 'quiet'), tone('stale', 'needs-you')], ['quiet', 'unknown', 'broken', 'needs-you']);
});

test('what waits: the items that say so, or the card when none does; a connection without a card speaks for itself', () => {
  const list = (items: object[]) => [{ type: 'list', items }];
  const p = plugin('ok', [
    { id: 'a', instance: 'c1', tone: 'needs-you', blocks: list([{ id: '1', tone: 'needs-you' }, { id: '2', tone: 'quiet' }, { id: '3' }]) },
    { id: 'b', instance: 'c1', tone: 'needs-you', blocks: [] },
    { id: 'c', instance: 'c1', tone: 'quiet', blocks: [] },
  ]);
  assert.deepEqual(waits([p]).map((w) => [w.card.id, w.item?.id ?? null]), [['a', '1'], ['b', null]]);
  assert.deepEqual(silent(p), []);
  assert.equal(silent(plugin('auth')).length, 1);
  assert.equal(silent(plugin('off')).length, 0, 'one the owner switched off is not a trouble');
});

test('H-22 AC-1: a person who wrote is no thing that waits: their line is quiet and says that it is a message, and the page reads who wrote from that; an amber line stays a decision, whatever else it says', () => {
  const list = (items: object[], more?: number) => [{ type: 'list', items, ...(more ? { more } : {}) }];
  const p = plugin('ok', [
    { id: 'chat', instance: 'c1', tone: 'quiet', blocks: list([{ id: '1', title: 'Ana', tone: 'quiet', message: true }, { id: '2', title: '#plan', who: 'Bo', tone: 'quiet', message: true }, { id: '3', title: 'A note', tone: 'quiet' }], 7) },
    { id: 'day', instance: 'c1', tone: 'needs-you', blocks: list([{ id: 'clash', title: 'Two meetings', tone: 'needs-you' }, { id: 'odd', title: 'Marked and amber', tone: 'needs-you', message: true }], 2) },
  ]);
  assert.deepEqual(waits([p]).map((w) => [w.card.id, w.item?.id]), [['day', 'clash'], ['day', 'odd']], 'only what is amber waits');
  assert.deepEqual([wrote([p]).items.map((w) => [w.card.id, w.item?.id]), wrote([p]).more], [[['chat', '1'], ['chat', '2']], 7], 'and only what is marked and quiet is somebody who wrote; the list says how many more');
  assert.deepEqual([cardTone(p, p.cards[0]), cardTone(p, p.cards[1])], ['quiet', 'needs-you']);
  assert.deepEqual(wrote([plugin('ok', [])]), { items: [], more: 0 });
});

test('every panel has an address, and what is in it survives the way there and back', () => {
  const odd = 'a/b?c#d %';
  assert.deepEqual(parseRoute(`#${sessionPath(odd)}`), { name: 'session', id: odd });
  assert.deepEqual(parseRoute(`#${cardPath('calendar', null, 'day')}`), { name: 'card', plugin: 'calendar', instance: null, card: 'day' });
  assert.deepEqual(parseRoute(`#${cardPath('slack', 'c1', 'waiting')}`), { name: 'card', plugin: 'slack', instance: 'c1', card: 'waiting' });
  assert.deepEqual(parseRoute(`#${connectPath('slack')}`), { name: 'plugins', connect: 'slack', edit: null });
  assert.deepEqual(parseRoute(`#${connectionPath('c1')}`), { name: 'plugins', connect: null, edit: 'c1' });
  assert.deepEqual([parseRoute(''), parseRoute('#/'), parseRoute('#/nowhere'), parseRoute('#/card/slack'), parseRoute('#/session/%')].map((r) => r.name), ['fleet', 'fleet', 'fleet', 'fleet', 'fleet']);
});

test('a moment in the owner\'s own words, and a whole day that no time zone moves', () => {
  const now = new Date(2026, 2, 10, 12, 0);
  const at = (d: number, h: number) => new Date(2026, 2, d, h, 30).toISOString();
  const say = (v: string) => whenText(v, now, 'en-GB');
  assert.deepEqual([say(at(10, 14)), say(at(11, 9)), say(at(9, 9)), say(at(13, 18)), say(at(30, 8))], ['14:30', 'tomorrow 9:30', 'yesterday 9:30', 'Fri 18:30', '30 Mar 8:30']);
  assert.deepEqual([say('2026-03-10'), say('2026-03-11'), say('2027-01-03'), say('soon')], ['today', 'tomorrow', '3 Jan 2027', 'soon']);
  const span = (a?: string, b?: string) => spanText(a, b, now, 'en-GB');
  assert.deepEqual([span(at(10, 14), at(10, 16)), span(at(11, 9), at(13, 8)), span('2026-03-10', '2026-03-11'), span(at(10, 14)), span(undefined, at(11, 9)), span()],
    ['14:30–16:30', 'tomorrow 9:30 – Fri 8:30', 'today – tomorrow', '14:30', 'by tomorrow 9:30', ''], 'an end on another day is named');
});
