// The owner's objectives on the map (H-13): which cards and ties the hub's words become, what a card says and how many lines that is, and where the zone stands. How a
// tie looks and how soon a change is on the page: e2e, objectives.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { DomainBrief, NodeInfo, SessionInfo, TaskInfo, Workstream } from '@fleet/protocol';
import { draw, newPage, withoutStylesheets } from '../page.testkit.ts';
import { arrange, boxOf, firstLook, overlap, tieCorners, viewOf, type Box, type Memory, type Room, type Shape, type ZoneIn } from './layout.ts';
import { countTones, sceneOf, tiesOf, type SceneIn } from './scene.ts';

withoutStylesheets();
const { CardView } = await import('./cards.tsx');

const at = '1970-01-01T00:00:00Z', said = { by: 'lysica', at } as const;
const stream = (id: number, more: Partial<Workstream> = {}): Workstream => ({ id, objective: `Objective ${id}`, done: 'done', by: 'lysica', createdAt: at, updatedAt: at, ...more });
const node = (name: string, online = true) => ({ id: name, name, online }) as unknown as NodeInfo;
const session = (id: string, state: SessionInfo['state'] = 'busy', domain?: string) => ({ id, name: id, nodeId: 'desk', accountId: 'a', role: 'worker', state, cwd: `/w/${id}`, createdAt: at, updatedAt: at, domain }) as unknown as SessionInfo;
const task = (id: number, status: TaskInfo['status'], sessionId: string | null = null, domain?: string) => ({ id, objective: `task ${id}`, status, sessionId, nodeId: 'desk', cwd: '/w', attempts: 1, maxAttempts: 2, deadlineAt: at, updatedAt: at, domain }) as unknown as TaskInfo;
const DOMAINS: DomainBrief[] = [{ id: 'home', name: 'Home' }, { id: 'bakery', name: 'The bakery' }];
const scene = (o: Partial<SceneIn>) => sceneOf({ nodes: [node('desk')], accounts: [], hub: null, plugins: [], tasks: [], work: [], her: null, logins: [], suggestions: new Map(), ...o });
const objectives = (o: Partial<SceneIn>) => scene(o).find((z) => z.kind === 'objectives');
const ties = (o: Partial<SceneIn>) => tiesOf(scene(o), null, []).map((t) => `${t.from} ${t.to}`).filter((t) => t.includes('w:'));

test('H-13 AC-1: every open objective is a card that names its domain, tied to the card of each session that works on it, and to its task\'s own where that has none', async () => {
  const o = {
    domains: DOMAINS, work: [session('movers'), session('prices', 'idle'), session('notes')], tasks: [task(1, 'working', 'movers'), task(2, 'verifying', 'prices'), task(3, 'queued'), task(4, 'solved', 'notes'), task(5, 'working', 'movers')],
    workstreams: [stream(1, { domain: 'home', tasks: [1, 5] }), stream(2, { domain: 'bakery', tasks: [2, 3, 4] }), stream(3), stream(4, { todo: 'owner', tasks: [1] }), stream(5, { closed: { lesson: 'l', by: 'owner', at } })],
  };
  const zone = objectives(o)!;
  assert.deepEqual([zone.title, zone.side, zone.cards.map((c) => c.id)], ['Objectives', 'beyond', ['w:1', 'w:2', 'w:3']]);
  assert.deepEqual(zone.cards.map((c) => c.kind === 'objective' && [c.domain?.name ?? null, c.workers]), [['Home', ['movers']], ['The bakery', ['prices']], [null, []]]);
  assert.deepEqual(ties(o), ['s:movers w:1', 's:prices w:2', 't:3 w:2'], 'one line for two tasks of one session, and none for a task that ended or a to-do');
  assert.deepEqual(objectives({ ...o, domains: undefined })!.cards.map((c) => c.kind === 'objective' && c.domain), [null, null, null], 'before the owner has domains nothing names one');
  // A task that goes on says its domain on its own card too.
  const own = scene({ ...o, tasks: [task(3, 'queued', null, 'bakery')] }).flatMap((z) => z.cards).find((c) => c.id === 't:3')!;
  newPage();
  const p = await draw(createElement(CardView, { card: own }));
  assert.match(p.text('task-card')!, /The bakery/);
  await p.close();
});

test('H-13 AC-1: who works on a to-do of an objective works on that, for the to-do has no card: its card says who, turns, and is tied to theirs', () => {
  const o = { work: [session('movers'), session('keys', 'idle')], tasks: [task(1, 'working', 'movers'), task(2, 'verifying', 'keys'), task(3, 'queued')] };
  const card = (...more: Workstream[]) => { const all = { ...o, workstreams: [stream(1), ...more] }, c = objectives(all)!.cards[0]; return [c.tone, c.kind === 'objective' && c.workers, ties(all)]; };
  assert.deepEqual(card(stream(2, { parent: 1, todo: 'lysica', tasks: [1] })), ['working', ['movers'], ['s:movers w:1']]);
  assert.deepEqual(card(stream(2, { parent: 1, todo: 'owner', tasks: [2, 3] })), ['quiet', ['keys'], ['s:keys w:1', 't:3 w:1']]);
  assert.deepEqual(card(stream(2, { todo: 'lysica', tasks: [1] })), ['quiet', [], []], 'one that is part of nothing is nowhere on the map');
});

test('H-13 AC-3: an objective that is part of another says so on its card and is tied to it, while both are open', async () => {
  const parts = [stream(1, { objective: 'Move house' }), stream(2, { parent: 1 }), stream(3, { parent: 2 })];
  assert.deepEqual(ties({ workstreams: parts }), ['w:2 w:1', 'w:3 w:2']);
  const closed = [{ ...parts[0], closed: { lesson: 'l', by: 'owner' as const, at } }, ...parts.slice(1)];
  assert.deepEqual(ties({ workstreams: closed }), ['w:3 w:2']);
  newPage();
  const says = async (all: Workstream[]) => { const p = await draw(createElement(CardView, { card: objectives({ workstreams: all })!.cards.find((c) => c.id === 'w:2')! })), r = [p.text('objective-card')!, String(p.props('card-open')['aria-label'])]; await p.close(); return r; };
  for (const words of await says(parts)) assert.match(words, /part of Move house/);
  for (const words of await says(closed)) assert.doesNotMatch(words, /part of/);
});

test('H-13: an objective works while what is tied to it does, never asks the owner itself, and is in no count; its zone is there only while one is open', () => {
  const tones = (state: SessionInfo['state'], status: TaskInfo['status'] = 'working', online = true) => {
    const zones = scene({ nodes: [node('desk', online)], work: [session('s', state)], tasks: [task(1, status, 's')], workstreams: [stream(1, { tasks: [1] }), stream(2)] });
    return zones.find((z) => z.kind === 'objectives')!.cards.map((c) => c.tone);
  };
  assert.deepEqual([tones('busy'), tones('idle'), tones('awaiting-permission'), tones('busy', 'working', false)], [['working', 'quiet'], ['quiet', 'quiet'], ['quiet', 'quiet'], ['quiet', 'quiet']]);
  const quiet = scene({ work: [session('s')] }), more = scene({ work: [session('s')], tasks: [task(1, 'working', 's')], workstreams: [stream(1, { tasks: [1] }), stream(2)] });
  assert.deepEqual(countTones(more), countTones(quiet));
  assert.equal(objectives({ workstreams: [stream(1, { todo: 'owner' })] }), undefined);
});

test('H-13: a guard, green before too: with no open objective the map is what it was', () => {
  const o = { work: [session('s')], tasks: [task(1, 'queued')] };
  assert.deepEqual(scene({ ...o, workstreams: [] }), scene(o));
});

interface Piece { attributes: Record<string, string>; textContent: string; children: Piece[]; all(): Piece[] }

test('H-13 AC-1: from near an objective\'s card has four lines at most, all that a card holds, whatever there is to say', async () => {
  newPage();
  const full = stream(2, { parent: 1, domain: 'home', tasks: [1, 2, 3], next: { step: 'Book one', ...said }, waits: { kind: 'person', what: 'the second mover', ...said } });
  const lines = async (w: Workstream, o: Partial<SceneIn> = {}) => {
    const p = await draw(createElement(CardView, { card: objectives({ ...o, workstreams: [stream(1), w] })!.cards.find((c) => c.id === `w:${w.id}`)! }));
    const near = (p.node('objective-card') as Piece).all().find((n) => n.attributes.class === 'mc-near')!;
    const said = near.children.map((n) => n.textContent.trim()), heard = String(p.props('card-open')['aria-label']);
    await p.close();
    return { said, heard };
  };
  const all = await lines(full, { domains: DOMAINS, work: [session('movers'), session('prices'), session('site')], tasks: [task(1, 'working', 'movers'), task(2, 'working', 'prices'), task(3, 'working', 'site')] });
  assert.deepEqual(all.said, ['Objective 2working', 'Homemovers, prices, sitepart of Objective 1', 'Next: Book one', 'Waits for the second mover']);
  assert.equal(all.heard, 'Objective 2: working. Home. part of Objective 1. movers, prices, site at work. Next: Book one. Waits for the second mover. Open');
  assert.deepEqual((await lines(stream(3))).said, ['Objective 3quiet', 'No next step yet'], 'no line for what there is nothing to say of');
});

/** A made-up fleet with `n` objectives. */
const fleet = (n: number, workers = [5, 2], acc = 7): ZoneIn[] => {
  const cards = (p: string, k: number) => Array.from({ length: k }, (_, i) => ({ id: `${p}${i}`, rows: 1 }));
  return [
    { id: 'board', side: 'north', cards: [{ id: 'b0', rows: 2 }] }, ...workers.map((k, i): ZoneIn => ({ id: `n${i}`, side: 'east', cards: cards(`s${i}.`, k) })), { id: 'life', side: 'west', cards: [{ id: 'day', rows: 3 }, ...cards('l', 3)] },
    { id: 'machine', side: 'south', cards: cards('a', acc) }, ...(n ? [{ id: 'objectives', side: 'beyond' as const, cards: cards('w', n) }] : []),
  ];
};

test('H-13: the objectives stand beyond the computers and move nothing that was there; on a tall screen, last in the left column, they only push the engine room down', () => {
  for (const shape of ['wide', 'tall', 'low'] as const) for (const workers of [[1], [5, 2], [14, 3, 1]]) for (const n of [1, 5, 8, 12, 30]) {
    const was = arrange(fleet(0, workers), shape, new Map()), now = arrange(fleet(n, workers), shape, new Map()), of = `${shape}, ${workers} at work, ${n} objectives`;
    const z = now.zones.find((x) => x.id === 'objectives')!;
    for (const b of was.zones) if (shape !== 'tall' || b.id !== 'machine') assert.deepEqual(now.zones.find((x) => x.id === b.id), b, `${of}: ${b.id}`);
    for (const b of [now.lysica, ...now.zones.filter((x) => x !== z)]) assert.equal(overlap(z, b), false, of);
    if (shape === 'wide') assert.ok(now.zones.filter((x) => x.side === 'east').every((x) => x.x + x.w < z.x), `${of}: beyond them all`);
    else assert.ok(z.x + z.w < 0, `${of}: on her left`);
  }
});

test('H-13: the first look shows everything, the objectives too, while that is readable; where it is not, beside her, it is the look it was, and they are one drag away', () => {
  const desk = { width: 1440, height: 900, top: 64, right: 492, bottom: 20, left: 20 }, side = { width: 740, height: 360, top: 64, right: 20, bottom: 120, left: 20 };
  const look = (n: number, room: Room, shape: Shape, ...of: [workers?: number[], acc?: number]) => firstLook(arrange(fleet(n, ...of), shape, new Map()), room, shape);
  for (const n of [1, 5, 8]) { const v = look(n, desk, 'wide'); assert.ok(v.whole && v.zoom > 0.5, `${n}: ${v.zoom}`); }
  // Three screens that have no room for them: a fleet that does not fit by itself, one that does on a larger phone, and one that does beside the open tray.
  const rooms = [[side, 'low', false, [5, 2], 7], [{ ...side, width: 932, height: 430, bottom: 100 }, 'low', true, [1], 2], [{ ...desk, right: 772 }, 'wide', true, [5, 2], 7]] as const;
  for (const [room, shape, fits, workers, acc] of rooms) for (const n of [1, 5, 12]) {
    const { whole, ...now } = look(n, room, shape, [...workers], acc), { whole: was, ...today } = look(0, room, shape, [...workers], acc), of = `${n} at ${room.width}x${room.height}, ${shape}`;
    assert.deepEqual([now, was, whole], [today, fits, false], `${of}: the look it was, and it says that something is left out`);
    assert.notDeepEqual(now, (({ whole: _, ...all }) => all)(viewOf(arrange(fleet(n, [...workers], acc), shape, new Map()).bounds, room)), `${of}: another one than round all of them`);
  }
});

test('H-13: under her, on a tall screen, the first look keeps them: on a phone its letters are at most a tenth smaller, and only where all of it fitted before (a seventh where she has no «Life» beside the computers); on an upright tablet, which has the room, they stay large', () => {
  const phone = { width: 390, height: 844, top: 64, right: 8, bottom: 105, left: 8 }, tablet = { width: 768, height: 1024, top: 64, right: 20, bottom: 105, left: 20 };
  /** As the page has it on a phone: every card is one row. */
  const compact = (life: number, ...of: Parameters<typeof fleet>) => fleet(...of).filter((z) => z.id !== 'board' && (life || z.id !== 'life')).map((z) => ({ ...z, cards: z.cards.map((c) => ({ ...c, rows: 1 })).slice(0, z.id === 'life' ? life : undefined) }));
  let smaller = 0;
  for (const workers of [[1], [5], [5, 2], [14, 3, 1]]) for (const life of [0, 1, 2, 4]) for (const accounts of [2, 4, 7]) for (const n of [1, 3, 5, 12]) {
    const at = (k: number) => arrange(compact(life, k, workers, accounts), 'tall', new Map()), zoom = (k: number, room: Room) => firstLook(at(k), room, 'tall'), was = zoom(0, phone), now = zoom(n, phone), of = `${workers} at work, ${life} in Life, ${accounts} accounts, ${n} objectives`;
    assert.ok(now.zoom >= (!life ? 6 / 7 : was.whole ? 0.9 : 1) * was.zoom, `${of}: ${was.zoom} to ${now.zoom}`);
    assert.ok(zoom(n, tablet).zoom > 0.6, `${of}, on a tablet: ${zoom(n, tablet).zoom}`);
    const z = at(n).zones.find((x) => x.id === 'objectives')!;
    assert.ok(now.x + z.x * now.zoom >= 0 && now.x + (z.x + z.w) * now.zoom <= phone.width, `${of}: their column is wholly on the screen`);
    if (now.zoom < was.zoom) smaller++;
  }
  assert.ok(smaller > 0, 'some are');
});

test('H-13: eight objectives are one column, so the first of them costs the first look what the eighth does; and each keeps its place as another ends', () => {
  const zone = (n: number) => arrange(fleet(n), 'wide', new Map()).zones.find((z) => z.id === 'objectives')!;
  assert.deepEqual([1, 8, 9].map((n) => zone(n).w), [296, 296, 572]);
  const memory: Memory = new Map(), all = fleet(5);
  const before = arrange(all, 'wide', memory), after = arrange(all.map((z) => (z.id === 'objectives' ? { ...z, cards: z.cards.filter((c) => c.id !== 'w1') } : z)), 'wide', memory);
  for (const id of ['w0', 'w2', 'w4']) assert.deepEqual(boxOf(after, id), boxOf(before, id));
});

/** What a line through these corners passes over. */
const over = (corners: Array<[number, number]>, all: Array<readonly [string, Box]>): string[] => all.filter(([, b]) => corners.slice(1).some(([bx, by], i) => {
  const [ax, ay] = corners[i];
  return Math.min(ax, bx) < b.x + b.w - 1 && Math.max(ax, bx) > b.x + 1 && Math.min(ay, by) < b.y + b.h - 1 && Math.max(ay, by) > b.y + 1;
})).map(([id]) => id);

test('H-13 AC-1, AC-3: the line from what works to its objective, and from an objective to the one it is part of, goes from edge to edge and crosses no card and not her, whatever the fleet and the screen', () => {
  let seed = 29, ties = 0;
  const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (const shape of ['wide', 'tall', 'low'] as const) for (let k = 0; k < 150; k++) {
    const p = arrange(fleet(1 + upTo(20), Array.from({ length: 1 + upTo(3) }, () => 1 + upTo(14)), 1 + upTo(9)), shape, new Map());
    const all = [...p.zones.flatMap((z) => z.cards.map((c) => [c.id, boxOf(p, c.id)!] as const)), ['lysica', p.lysica] as const], ids = all.map(([id]) => id), to = ids.filter((id) => id.startsWith('w'));
    for (const from of ids.filter((id) => /^[sw]/.test(id))) {
      const end = to[upTo(to.length)], what = `${shape} ${k}: ${from} to ${end}`;
      if (from === end) continue;
      const corners = tieCorners(p, shape, { from, to: end })!;
      ties++;
      for (let i = 1; i < corners.length; i++) assert.ok(corners[i][0] === corners[i - 1][0] || corners[i][1] === corners[i - 1][1], `${what}: straight`);
      assert.deepEqual(over(corners, all), [], what);
      const zone = p.zones.find((z) => z.id === 'objectives')!;
      if (from.startsWith('w')) assert.ok(corners.every(([x, y]) => x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h), `${what}: never out of their zone`);
      for (const [[x, y], b] of [[corners[0], boxOf(p, from)!], [corners.at(-1)!, boxOf(p, end)!]] as const) assert.ok((x === b.x || x === b.x + b.w) && y === b.y + b.h / 2, `${what}: from the middle of an edge to the middle of one`);
    }
  }
  assert.ok(ties > 3000, `${ties} ties`);
});
