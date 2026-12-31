// People who wrote are news and no decision (H-22): the tray counts none of them and draws nothing of them in amber. Its last line
// says how many they are and names at most four, and opens to their messages with their answers. Where nothing is counted the
// head says what the page may say (calm.ts), and nothing while it cannot know.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { PluginState, SessionInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import { Decisions, people, waitingCount, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const NAMES = ['Ana', 'Luis', 'Marta', 'Dr. Soto', 'Eve'];
const wrote = (id: string, name: string, more: object = {}) => ({ id, title: name, tone: 'quiet', message: true, detail: `${name} asks`, at: `2026-01-01T0${id}:00:00Z`, actions: [{ id: 'seen', label: 'Seen', icon: 'check' }], ...more });
const chat = (instance: string, items: object[], more = 0) => ({ id: 'waiting', instance, title: instance, tone: 'quiet', headline: 'they wait', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items, ...(more ? { more } : {}) }] });
const plugin = (id: string, cards: object[]): PluginState => ({ id, info: { icon: 'chat', multiple: true }, instances: [{ id: 'c1', title: 'Work', health: 'ok', detail: null }, { id: 'c2', title: 'Home', health: 'ok', detail: null }], cards }) as unknown as PluginState;
/** Two meetings at one hour, nine days on: the calendar says nothing of a message, so it waits as before. */
const clash = { id: 'day', instance: 'c1', title: 'Your day', tone: 'needs-you', at: '2026-01-01T00:00:00Z', blocks: [{ type: 'list', items: [{ id: 'x', title: '«Budget» and «Dentist»', tone: 'needs-you', at: '2026-01-10T15:00:00Z', actions: [{ id: 'fine', label: 'It\'s fine' }] }] }] };
const five = plugin('slack', [chat('c1', NAMES.map((name, i) => wrote(String(i + 1), name)))]), calendar = plugin('calendar', [clash]);
const asks = { id: 'api', name: 'api', nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:01Z', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'ls' } } as unknown as SessionInfo;

const pressed: string[] = [];
const acts: PluginActs = { press: async (p) => { pressed.push(`${p.card}:${p.item}:${p.action}`); }, mend: async () => undefined, openLink: () => undefined };
const items = (plugins: PluginState[], sessions: SessionInfo[] = []) => decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], plugins });
type How = { sheet?: boolean; open?: boolean; calm?: string | null; elsewhere?: boolean; onOpen?: (v: boolean) => void };
function tray(plugins: PluginState[], how: How = {}, sessions: SessionInfo[] = []) {
  const all = items(plugins, sessions), count = waitingCount(all, plugins);
  return createElement(Decisions, { items: all, count, people: people(plugins), calm: count ? null : 'No decision waits.', lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts, ...how });
}
/** The cards the tray draws, by what they are of. */
const cards = (p: Awaited<ReturnType<typeof draw>>) => p.with('needs-you', 'data-kind');
const classOf = (p: Awaited<ReturnType<typeof draw>>, id: string) => (p.node(id) as { attributes: Record<string, string> }).attributes.class;
beforeEach(() => { newPage(); pressed.length = 0; });

test('H-22 AC-1: the tray neither counts nor lists a person who wrote, beside a clash it does count; alone, they leave it with no count and no card', async () => {
  assert.deepEqual(items([five, calendar]).map((d) => d.testId), ['need-calendar']);
  assert.deepEqual([waitingCount(items([five, calendar]), [five, calendar]), waitingCount(items([five]), [five])], [1, 0]);
  const p = await draw(tray([five, calendar]));
  assert.equal(p.text('needs-you-toggle'), '1thing needs you');
  assert.equal(cards(p), 1);
  await p.show(tray([five]));
  assert.deepEqual([p.text('needs-you-toggle'), cards(p)], ['No decision waits.', 0]);
  await p.close();
});

test('H-22 AC-2: while messages wait the tray\'s last line says how many people wrote and names at most four of them', async () => {
  const says = (plugins: PluginState[]) => { const all = people(plugins); return all && [all.says, all.names]; };
  assert.deepEqual(says([five]), ['5 people wrote', ['Ana', 'Luis', 'Marta', 'Dr. Soto']]);
  assert.deepEqual(says([plugin('slack', [chat('c1', [wrote('1', 'Ana')])])]), ['1 person wrote', ['Ana']]);
  assert.deepEqual(says([plugin('slack', [chat('c1', [wrote('1', '#plan', { who: 'Bo' }), wrote('2', 'Ana')])]), plugin('whatsapp', [chat('c2', [wrote('1', 'Ana'), wrote('2', 'Family', { who: 'Bo' })])])]),
    ['2 people wrote', ['Bo', 'Ana']], 'in a group whoever wrote last; one who wrote in two chats is one');
  assert.deepEqual(says([plugin('slack', [chat('c1', [wrote('1', 'Ana')], 7)])]), ['8 people wrote', ['Ana']], 'those a full list left out are counted');
  // One whose name is not known is a person of their own, however many lines say the same of themselves, and is named nowhere.
  const unnamed = (id: string) => wrote(id, 'A direct message', { unnamed: true });
  assert.deepEqual(says([plugin('slack', [chat('c1', [unnamed('1'), unnamed('2'), wrote('3', 'Ana')])]), plugin('whatsapp', [chat('c2', [unnamed('1'), wrote('2', 'Ana')])])]), ['4 people wrote', ['Ana']]);
  assert.deepEqual(says([plugin('slack', [chat('c1', [unnamed('1'), unnamed('2')])])]), ['2 people wrote', []]);
  assert.deepEqual(says([plugin('slack', [chat('c1', [wrote('1', 'Family', { who: '' }), wrote('2', 'Ana')])])]), ['2 people wrote', ['Family', 'Ana']], 'an empty name is no name: the chat\'s own stands for it');
  // A connection that is not read now: its card says «When last read», and the line that counts its people is of then too.
  const old = { ...plugin('whatsapp', [chat('c2', [wrote('1', 'Eve')])]), instances: [{ id: 'c2', title: 'Home', health: 'stale', detail: null }] } as unknown as PluginState;
  assert.deepEqual([says([old]), says([five, old])], [['1 person wrote', ['Eve']], ['5 people wrote', ['Ana', 'Luis', 'Marta', 'Dr. Soto']]]);
  assert.deepEqual([people([old])!.old, people([five, old])!.old, people([five])!.old], [true, true, false]);
  assert.deepEqual([says([calendar]), says([])], [null, null]);

  const p = await draw(tray([five, calendar], {}, [asks]));
  assert.equal(p.text('people-wrote'), '5 people wroteAna, Luis, Marta, Dr. Soto');
  assert.ok(p.text('needs-you')!.endsWith('5 people wroteAna, Luis, Marta, Dr. Soto'), 'behind the permission and the clash');
  // Of a connection that is not read now a clock stands before the line, and the words where the names end: a phone cuts those, never how many wrote nor a name for them.
  const mark = () => (p.node('people-wrote') as { all(): Array<{ attributes: Record<string, string> }> }).all().find((n) => 'd' in n.attributes)!.attributes.d;
  const bubble = mark();
  await p.show(tray([five, old]));
  assert.deepEqual([p.text('people-wrote'), mark() === bubble], ['5 people wroteAna, Luis, Marta, Dr. Soto (when last read)', false]);
  await p.show(tray([old], { open: false }));
  assert.equal(p.text('needs-you-toggle'), 'No decision waits.1 person wrote, when last read', 'the head names nobody and says it whole');
  await p.show(tray([five, calendar], {}, [asks]));
  assert.equal(mark(), bubble);
  // Folded beside the canvas none of the line is in sight: the head says it, as narrow as a count.
  await p.show(tray([five], { open: false }));
  assert.deepEqual([p.text('needs-you-toggle'), p.text('people-wrote')], ['No decision waits.5 people wrote', null]);
  // A phone's folded sheet shows one thing: the line where nothing else waits, else the first card, and the line once it is opened.
  await p.show(tray([five], { open: false, sheet: true }));
  assert.equal(p.text('people-wrote'), '5 people wroteAna, Luis, Marta, Dr. Soto');
  await p.show(tray([five, calendar], { open: false, sheet: true }));
  assert.deepEqual([p.text('people-wrote'), cards(p)], [null, 1]);
  await p.show(tray([five, calendar], { open: true, sheet: true }));
  assert.ok(p.text('needs-you')!.endsWith('5 people wroteAna, Luis, Marta, Dr. Soto'));
  await p.show(tray([]));
  assert.equal(p.text('needs-you'), null, 'nobody wrote and nothing waits: no tray');
  await p.close();
});

test('H-22 AC-3: a tap on that line opens the messages with their answers, none of them amber; one answered there is the plugin\'s to run; a second tap folds them', async () => {
  const p = await draw(tray([five]));
  assert.deepEqual([cards(p), p.props('people-wrote')['aria-expanded']], [0, false]);
  await p.tap('people-wrote');
  assert.deepEqual([cards(p), p.props('people-wrote')['aria-expanded']], [4, true], 'a card\'s first three, and one line for the rest');
  assert.match(p.text('need-slack') ?? '', /^Ana .*Ana asksWorkSeen$/, 'who, when, their words, the account, the answer');
  assert.match(p.text('need-more') ?? '', /2 more/);
  for (const id of ['need-slack', 'need-more']) assert.match(classOf(p, id), /decision-quiet/, id);
  assert.ok(p.text('needs-you')!.indexOf('5 people wrote') < p.text('needs-you')!.indexOf('Ana asks'), 'under the line');
  // One that was answered and is taken back stands where it was: beside the canvas the hub's order holds while the owner is not at the tray.
  await p.show(tray([plugin('slack', [chat('c1', NAMES.slice(1).map((name, i) => wrote(String(i + 2), name)))])]));
  assert.match(p.text('need-slack') ?? '', /^Luis /);
  await wait(3000);
  await p.show(tray([five]));
  assert.match(p.text('need-slack') ?? '', /^Ana /, 'back in its place');
  await wait(500);
  await p.tap('need-seen');
  assert.deepEqual(pressed, ['waiting:1:seen']);
  await p.tap('people-wrote');
  assert.deepEqual([cards(p), p.props('people-wrote')['aria-expanded']], [0, false]);
  // The tray folded with them open: opened again, it is the one line.
  await p.tap('people-wrote');
  await p.show(tray([five], { open: false }));
  await p.show(tray([five]));
  assert.deepEqual([cards(p), p.props('people-wrote')['aria-expanded']], [0, false]);
  await p.close();
});

test('H-22 AC-3: on a phone the folded line, or the arrow at its end, opens the sheet to the messages; folded again they are gone at once and the line stays', async () => {
  for (const tap of ['people-wrote', 'needs-you-toggle']) {
    let open = false;
    const view = () => tray([five], { sheet: true, open, onOpen: (v) => { open = v; } });
    const p = await draw(view());
    assert.equal(cards(p), 0);
    await p.tap(tap);
    assert.equal(open, true, tap);
    await p.show(view());
    assert.equal(cards(p), 4, tap);
    open = false;
    await p.show(view());
    assert.deepEqual([cards(p), p.text('people-wrote')], [0, '5 people wroteAna, Luis, Marta, Dr. Soto'], tap);
    await p.close();
  }
});

test('H-22 AC-4, AC-5, AC-6: where nothing is counted the head of the tray says what the page may say: that no decision waits, which computer is away, or no claim at all: then it is named by what the tray holds', async () => {
  for (const [calm, says] of [['No decision waits.', 'No decision waits.'], ['Offline: shed.', 'Offline: shed.'], [null, '5 people wrote']] as const) {
    const p = await draw(tray([five], { calm }));
    assert.equal(p.text('needs-you-toggle'), says);
    assert.equal(p.text('people-wrote'), '5 people wroteAna, Luis, Marta, Dr. Soto', 'who wrote is said all the same: the hub told it before it went');
    await p.close();
  }
});

test('H-22 AC-1: with what is counted asked in her conversation, the head of a tray that holds only people who wrote is named by them and drawn quiet, however the tray stands; and the tray is «Needs you» only while it counts something', async () => {
  const head = (p: Awaited<ReturnType<typeof draw>>) => p.node('needs-you-toggle') as { all(): Array<{ attributes: Record<string, string> }> };
  /** As decisions.css draws it: a head with something of `.tray-calm` in it is not amber. */
  const quiet = (p: Awaited<ReturnType<typeof draw>>) => head(p).all().some((n) => /\btray-calm\b/.test(n.attributes.class ?? ''));
  const label = (p: Awaited<ReturnType<typeof draw>>) => (p.node('needs-you') as { attributes: Record<string, string> }).attributes['aria-label'];
  for (const how of [{ open: true }, { open: false }, { open: true, sheet: true }, { open: false, sheet: true }]) {
    // Her decision card stands in her conversation and is counted there: the page claims nothing, and the tray counts nothing.
    const p = await draw(tray([five], { ...how, elsewhere: true, calm: null }));
    assert.deepEqual([p.text('needs-you-toggle'), quiet(p), label(p)], ['5 people wrote', true, 'People who wrote'], JSON.stringify(how));
    await p.show(tray([five, calendar], how));
    assert.deepEqual([p.text('needs-you-toggle'), quiet(p), label(p)], ['1thing needs you', false, 'Needs you'], JSON.stringify(how));
    await p.close();
  }
});
