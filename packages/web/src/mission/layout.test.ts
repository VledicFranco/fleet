// Where everything stands on the canvas: nothing overlaps, and nothing moves because a session started or ended.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, boxOf, distance, farthest, heldTo, overlap, tieCorners, tiePath, viewOf, type Box, type Memory, type Origins, type Placed, type Room, type Shape, type View, type ZoneIn } from './layout.ts';

const cards = (prefix: string, n: number, rows = 1) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, rows }));
const FLEET: ZoneIn[] = [
  { id: 'board', side: 'north', cards: [{ id: 'b0', rows: 1 }, { id: 'b1', rows: 2 }, { id: 'b2', rows: 1 }] },
  { id: 'one', side: 'east', cards: cards('one', 7) }, { id: 'two', side: 'east', cards: cards('two', 2) },
  { id: 'life', side: 'west', cards: [{ id: 'cal', rows: 3 }, { id: 'sl', rows: 2 }, { id: 'wa', rows: 2 }, { id: 'gh', rows: 2 }] },
  { id: 'system', side: 'south', cards: cards('acc', 5) },
];
const boxes = (p: Placed): Array<Box & { id: string }> => [{ id: 'lysica', ...p.lysica }, ...p.zones];
const absolute = (p: Placed) => new Map(p.zones.flatMap((z) => z.cards.map((c) => [c.id, { x: z.x + c.x, y: z.y + c.y, w: c.w, h: c.h }] as const)));

function nothingOverlaps(p: Placed, what: string): void {
  const all = boxes(p);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.equal(overlap(all[i], all[j]), false, `${what}: ${all[i].id} and ${all[j].id}`);
  for (const z of p.zones) {
    for (const c of z.cards) assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= z.w && c.y + c.h <= z.h, `${what}: ${c.id} is inside ${z.id}`);
    for (let i = 0; i < z.cards.length; i++) for (let j = i + 1; j < z.cards.length; j++) assert.equal(overlap(z.cards[i], z.cards[j]), false, `${what}: ${z.cards[i].id} and ${z.cards[j].id}`);
  }
}

test('Lysica in the middle, the work east, life west, her board north, the machine south, and nothing on top of anything', () => {
  const p = arrange(FLEET, 'wide', new Map());
  nothingOverlaps(p, 'wide');
  const z = new Map(p.zones.map((x) => [x.id, x]));
  assert.deepEqual([p.lysica.x + p.lysica.w / 2, p.lysica.y + p.lysica.h / 2], [0, 0]);
  assert.ok(z.get('one')!.x > 0 && z.get('two')!.x > 0 && z.get('life')!.x + z.get('life')!.w < 0);
  assert.ok(z.get('board')!.y + z.get('board')!.h < 0 && z.get('system')!.y > 0);
  // West of her a zone grows away from her too: its first card is in the column beside her.
  const life = absolute(p);
  assert.ok(life.get('cal')!.x > life.get('gh')!.x);
});

test('on a tall screen the same zones stand in two columns under her: life left, work right, the machine under both', () => {
  const p = arrange(FLEET, 'tall', new Map());
  nothingOverlaps(p, 'tall');
  const z = new Map(p.zones.map((x) => [x.id, x]));
  for (const x of p.zones) assert.ok(x.y >= p.lysica.y + p.lysica.h, `${x.id} is under her`);
  assert.ok(z.get('life')!.x < 0 && z.get('one')!.x > 0);
  assert.ok(z.get('system')!.y >= Math.max(...['life', 'two'].map((i) => z.get(i)!.y + z.get(i)!.h)));
  assert.ok(p.bounds.w < 700, 'two cards wide, so names can be read on a phone');
});

test('on a low screen, a phone on its side, they stand in one row: life and her board left, the work and the machine right', () => {
  const p = arrange(FLEET, 'low', new Map());
  nothingOverlaps(p, 'low');
  const z = new Map(p.zones.map((x) => [x.id, x]));
  for (const id of ['life', 'board']) assert.ok(z.get(id)!.x + z.get(id)!.w < p.lysica.x, `${id} is left of her`);
  for (const id of ['one', 'two', 'system']) assert.ok(z.get(id)!.x > p.lysica.x + p.lysica.w, `${id} is right of her`);
  assert.ok(p.bounds.h <= 384, 'three cards high, so names can be read with the room a low screen has');
});

test('sessions come and go for a long time and nobody else moves, unless a zone outgrows the largest it has been', () => {
  for (const shape of ['wide', 'tall', 'low'] as const) {
    const memory: Memory = new Map();
    const live = new Map([['one', new Set<string>()], ['two', new Set<string>()]]);
    let seed = 7, next = 0, moves = 0;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let before: Placed | null = null;
    for (let i = 0; i < 400; i++) {
      const set = live.get(random() < 0.6 ? 'one' : 'two')!;
      if (set.size && random() < set.size / 12) set.delete([...set][Math.floor(random() * set.size)]); else set.add(`s${next++}`);
      const zones: ZoneIn[] = FLEET.map((z) => (live.has(z.id) ? { ...z, cards: [...live.get(z.id)!].map((id) => ({ id, rows: 1 })) } : z));
      const p = arrange(zones, shape, memory);
      nothingOverlaps(p, `${shape} ${i}`);
      if (before) {
        const was = absolute(before), now = absolute(p);
        const grew = p.zones.some((z) => { const b = before!.zones.find((x) => x.id === z.id); return !b || b.w !== z.w || b.h !== z.h; });
        const moved = [...now].filter(([id, b]) => was.has(id) && (was.get(id)!.x !== b.x || was.get(id)!.y !== b.y));
        if (!grew) assert.deepEqual(moved, [], `${shape} ${i}: a card moved though no zone grew`);
        moves += moved.length ? 1 : 0;
      }
      before = p;
    }
    assert.ok(moves <= 16, `${shape}: cards moved in ${moves} of 400 changes`);
  }
});

test('a card that takes more room moves alone, and a slot that is free is used again', () => {
  const memory: Memory = new Map();
  const zone = (c: ZoneIn['cards']): ZoneIn[] => [{ id: 'life', side: 'west', cards: c }];
  const a = arrange(zone([{ id: 'x', rows: 1 }, { id: 'y', rows: 1 }, { id: 'z', rows: 1 }]), 'wide', memory);
  const b = arrange(zone([{ id: 'x', rows: 2 }, { id: 'y', rows: 1 }, { id: 'z', rows: 1 }]), 'wide', memory);
  const at = (p: Placed, id: string) => p.zones[0].cards.find((c) => c.id === id)!;
  assert.equal(at(a, 'y').y, at(b, 'y').y);
  assert.ok(at(b, 'x').y > at(b, 'z').y);
  const c = arrange(zone([{ id: 'x', rows: 2 }, { id: 'y', rows: 1 }, { id: 'z', rows: 1 }, { id: 'w', rows: 1 }]), 'wide', memory);
  assert.equal(at(c, 'w').y, at(a, 'x').y);
});

test('where the owner put a zone it stays, the others make room, and it grows away from Lysica', () => {
  const memory: Memory = new Map();
  const first = arrange(FLEET, 'wide', memory);
  const two = first.zones.find((z) => z.id === 'two')!;
  const p = arrange(FLEET, 'wide', memory, { one: { x: two.x, y: two.y }, life: { x: -400, y: -900 } });
  nothingOverlaps(p, 'moved');
  const z = new Map(p.zones.map((x) => [x.id, x]));
  assert.deepEqual([z.get('one')!.x, z.get('one')!.y], [two.x, two.y]);
  assert.deepEqual([z.get('life')!.x + z.get('life')!.w, z.get('life')!.y], [-400, -900], 'a zone west of her is held by its near corner');
});

/** What a line through these corners passes over. */
const over = (corners: Array<[number, number]>, all: Iterable<readonly [string, Box]>): string[] => [...all].filter(([, b]) => corners.slice(1).some(([bx, by], i) => {
  const [ax, ay] = corners[i];
  return Math.min(ax, bx) < b.x + b.w - 1 && Math.max(ax, bx) > b.x + 1 && Math.min(ay, by) < b.y + b.h - 1 && Math.max(ay, by) > b.y + 1;
})).map(([id]) => id);

test('H-14 AC-1: a tie runs from the edge of its session, or of Lysica, to the edge of its account, and crosses no card and not her, whatever the fleet and the screen, with the zones where Fleet puts them', () => {
  let seed = 23, ties = 0;
  const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (const shape of ['wide', 'tall', 'low'] as const) for (let k = 0; k < 150; k++) {
    const some = (prefix: string, n: number, tall = false) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, rows: tall && shape === 'wide' ? 1 + upTo(3) : 1 }));
    const zones: ZoneIn[] = [
      ...(upTo(2) ? [{ id: 'board', side: 'north' as const, cards: some('b', 1 + upTo(5), true) }] : []),
      ...Array.from({ length: 1 + upTo(3) }, (_, c) => ({ id: `n${c}`, side: 'east' as const, cards: some(`s${c}.`, 1 + upTo(14)) })),
      ...(upTo(2) ? [{ id: 'life', side: 'west' as const, cards: some('l', 1 + upTo(8), true) }] : []),
      { id: 'machine', side: 'south', cards: some('a', 1 + upTo(9)) },
    ];
    const p = arrange(zones, shape, new Map()), all = [...absolute(p), ['lysica', p.lysica] as const];
    const accounts = all.filter(([id]) => /^a/.test(id));
    for (const [from, box] of all.filter(([id]) => /^(s|lysica)/.test(id))) for (const [to, end] of from === 'lysica' ? accounts : [accounts[upTo(accounts.length)]]) {
      const corners = tieCorners(p, shape, { from, to })!, what = `${shape} ${k}: ${from} to ${to}`;
      ties++;
      for (let i = 1; i < corners.length; i++) {
        const [a, b] = [corners[i - 1], corners[i]];
        assert.ok(a[0] === b[0] || a[1] === b[1], `${what}: straight`);
      }
      assert.deepEqual(over(corners, all), [], what);
      const [x, y] = corners[0], last = corners.at(-1)!;
      assert.ok(from === 'lysica' ? x > box.x && x < box.x + box.w && (y === box.y || y === box.y + box.h) : x === box.x && y === box.y + box.h / 2, `${what}: where it starts`);
      assert.deepEqual(last, [end.x, end.y + end.h / 2], `${what}: where it ends`);
    }
  }
  assert.ok(ties > 5000, `${ties} ties`);
});

test('H-14 AC-1: with a computer where the owner put it, beside the engine room at any height, above or below it, its ties still cross no card, and hers not her', () => {
  const seen = { beside: 0, above: 0, below: 0 };
  for (const [sessions, accounts] of [[1, 1], [5, 3], [8, 2], [14, 9]]) for (const x of [-2000, -640, 420, 1500]) for (let y = -1200; y <= 1500; y += 50) {
    const p = arrange([{ id: 'pc', side: 'east', cards: cards('s', sessions) }, { id: 'machine', side: 'south', cards: cards('a', accounts) }], 'wide', new Map(), { pc: { x, y } });
    const [pc, machine] = p.zones, all = absolute(p);
    if (overlap(pc, machine)) continue;
    seen[pc.y > machine.y + machine.h ? 'below' : pc.y + pc.h < machine.y ? 'above' : 'beside']++;
    for (let a = 0; a < accounts; a++) {
      for (let s = 0; s < sessions; s++) assert.deepEqual(over(tieCorners(p, 'wide', { from: `s${s}`, to: `a${a}` })!, all), [], `${sessions} sessions at ${x},${y}: s${s} to a${a}`);
      assert.deepEqual(over(tieCorners(p, 'wide', { from: 'lysica', to: `a${a}` })!, [['lysica', p.lysica]]), [], `from her to a${a}, at ${x},${y}`);
    }
  }
  assert.ok(Math.min(...Object.values(seen)) > 50, JSON.stringify(seen));
  // Both where the owner put them, the computer touching the engine room's foot or its head.
  for (const [sessions, accounts] of [[4, 9], [1, 1], [8, 2], [14, 9]]) for (const x of [-2000, -900, -640, -300, 0, 420]) for (const end of ['foot', 'head']) {
    const at = (y: number) => arrange([{ id: 'pc', side: 'east', cards: cards('s', sessions) }, { id: 'machine', side: 'south', cards: cards('a', accounts) }], 'wide', new Map(), { pc: { x, y }, machine: { x: -700, y: 172 } });
    const [up, room] = at(-2000).zones, p = at(end === 'foot' ? room.y + room.h : room.y - up.h), [pc, machine] = p.zones;
    assert.equal(end === 'foot' ? pc.y - machine.y - machine.h : machine.y - pc.y - pc.h, 0, 'they touch');
    for (let a = 0; a < accounts; a++) for (let s = 0; s < sessions; s++) assert.deepEqual(over(tieCorners(p, 'wide', { from: `s${s}`, to: `a${a}` })!, absolute(p)), [], `${sessions} sessions at ${x}, at the ${end} of ${accounts} accounts: s${s} to a${a}`);
  }
  // The engine room level with her, on either side: hers leaves by that side.
  for (const x of [-900, 400]) {
    const p = arrange([{ id: 'machine', side: 'south', cards: cards('a', 3) }], 'wide', new Map(), { machine: { x, y: -60 } });
    assert.deepEqual(over(tieCorners(p, 'wide', { from: 'lysica', to: 'a0' })!, [...absolute(p), ['lysica', p.lysica]]), [], `the engine room at ${x}`);
  }
});

test('H-14 AC-1: a tie to a computer below the engine room runs along the engine room\'s foot, not round its head', () => {
  const p = arrange([{ id: 'pc', side: 'east', cards: cards('s', 2) }, { id: 'machine', side: 'south', cards: cards('a', 3) }], 'wide', new Map(), { pc: { x: 0, y: 900 } });
  const machine = p.zones[1], corners = tieCorners(p, 'wide', { from: 's0', to: 'a0' })!;
  assert.deepEqual(corners.filter(([, y]) => y > machine.y + machine.h && y < 900).map(([, y]) => y), [machine.y + machine.h + 14, machine.y + machine.h + 14]);
  assert.ok(corners.every(([, y]) => y > machine.y), 'never over its head');
});

test('H-14 AC-1: a tie is one line through its corners, and there is none to what has no place', () => {
  const p = arrange(FLEET, 'wide', new Map());
  assert.equal(tieCorners(p, 'wide', { from: 'one0', to: 'gone' }), null);
  assert.equal(tiePath([[0, 0], [100, 0], [100, 50], [110, 50]]), 'M0,0L90,0Q100,0 100,10L100,40Q100,50 105,50L110,50', 'round, and less so where there is no room');
  assert.deepEqual([boxOf(p, 'lysica'), boxOf(p, 'acc0'), boxOf(p, 'gone')], [p.lysica, absolute(p).get('acc0'), null]);
});

test('three distances, each left later than it is entered', () => {
  assert.deepEqual([distance(0.3, 'near'), distance(0.6, 'near'), distance(1, 'far')], ['far', 'mid', 'near']);
  for (const z of [0.42, 0.44]) { assert.equal(distance(z, 'far'), 'far'); assert.equal(distance(z, 'mid'), 'mid'); }
  for (const z of [0.75, 0.79]) { assert.equal(distance(z, 'near'), 'near'); assert.equal(distance(z, 'mid'), 'mid'); }
});

test('the first view shows everything in the room the controls leave; too much for a phone stays readable, from the top', () => {
  const room = { width: 1440, height: 900, top: 70, right: 20, bottom: 100, left: 20 };
  const v = viewOf({ x: -500, y: -400, w: 1000, h: 800 }, room);
  assert.ok(v.zoom < 1 && Math.abs((-500 * v.zoom + v.x) - (1440 - (500 * v.zoom + v.x))) < 1, 'in the middle');
  assert.ok(-400 * v.zoom + v.y >= 70 - 0.001 && 400 * v.zoom + v.y <= 800 + 0.001);
  const phone = viewOf({ x: -310, y: -116, w: 620, h: 3000 }, { width: 390, height: 844, top: 60, right: 10, bottom: 120, left: 10 });
  assert.ok(phone.zoom >= 0.46);
  assert.equal(Math.round(-116 * phone.zoom + phone.y), 60, 'it starts with her');
  assert.equal(viewOf({ x: 0, y: 0, w: 10, h: 10 }, room).zoom, 1.1, 'a small fleet is not blown up');
});

test('as far as one can go everything is in view as tiles, however large the fleet, and no farther', () => {
  const room = { width: 390, height: 844, top: 64, right: 20, bottom: 88, left: 20 };
  for (const [w, h] of [[900, 700], [3000, 2400], [700, 9000]]) {
    const zoom = farthest({ x: 0, y: 0, w, h }, room);
    assert.equal(distance(zoom, 'mid'), 'far');
    assert.ok(w * zoom <= 350 && h * zoom <= 692, `${w}x${h} fits at ${zoom}`);
  }
  assert.ok(farthest({ x: 0, y: 0, w: 900, h: 700 }, { ...room, width: 2560, height: 1440 }) > 0.3, 'a small fleet never becomes a speck');
});

test('two computers on one side fill four rows each, so both can be read from the first look; one alone fills six', () => {
  const desk = { width: 1440, height: 900, top: 64, right: 368, bottom: 88, left: 20 };
  const fleet = (...sizes: number[]): ZoneIn[] => [
    ...sizes.map((n, i): ZoneIn => ({ id: `pc${i}`, side: 'east', cards: cards(`pc${i}-`, n) })), FLEET[3], { id: 'system', side: 'south', cards: cards('acc', 3) },
  ];
  const high = (p: Placed) => p.zones.filter((z) => z.side === 'east').map((z) => new Set(z.cards.map((c) => c.y)).size);
  for (const [a, b] of [[7, 7], [12, 2], [12, 12], [10, 3]]) {
    const p = arrange(fleet(a, b), 'wide', new Map());
    nothingOverlaps(p, `${a} and ${b}`);
    assert.ok(Math.max(...high(p)) <= 4);
    const { zoom, whole } = viewOf(p.bounds, desk);
    assert.ok(whole && zoom >= 0.55, `${a} and ${b}: ${zoom}`);
  }
  assert.deepEqual(high(arrange(fleet(7), 'wide', new Map())), [6]);
  // A second one comes, and goes again: the first takes the form it would have had, and keeps nothing of the other.
  const memory: Memory = new Map();
  for (const sizes of [[7], [7, 7], [7]]) assert.deepEqual(arrange(fleet(...sizes), 'wide', memory), arrange(fleet(...sizes), 'wide', new Map()), sizes.join());
});

test('over a folder to trust a phone opens on names no smaller than a shorter phone does: it takes the width there is, and the rest is one drag away; all of it is worth names a tenth smaller', () => {
  // One session, five plugins and the engine room, over a sheet of three lines and its button.
  const { bounds } = arrange([{ id: 'desk', side: 'east', cards: cards('s', 1) }, { id: 'life', side: 'west', cards: cards('p', 5) }, { id: 'system', side: 'south', cards: cards('a', 2) }], 'tall', new Map());
  const first = (width: number, height: number) => viewOf(bounds, { width, height, top: 64, right: 20, bottom: 88 + 192, left: 20 }, { fill: true });
  assert.ok(first(390, 844).zoom >= first(360, 640).zoom, `${first(390, 844).zoom} and ${first(360, 640).zoom}`);
  assert.ok(Math.abs(bounds.w * first(390, 844).zoom - 350) < 0.01 && !first(390, 844).whole);
  // Two computers and nothing that waits, on the short phone: names of 91 % of what the width gives.
  const quiet = viewOf({ x: -310, y: -116, w: 620, h: 1042 }, { width: 360, height: 640, top: 64, right: 20, bottom: 88, left: 20 }, { fill: true });
  assert.ok(quiet.whole && quiet.zoom > 0.46, `${quiet.zoom}`);
});

test('what a phone cannot show whole takes the width there is; what fits is not blown up for it, and a tablet not past what two columns need', () => {
  const phone = { width: 390, height: 844, top: 64, right: 20, bottom: 88, left: 20 };
  const tall = viewOf({ x: -310, y: -116, w: 620, h: 3000 }, phone, { fill: true });
  assert.ok(tall.zoom > 0.55 && Math.abs(620 * tall.zoom - 350) < 0.01 && !tall.whole, `${tall.zoom}`);
  assert.equal(Math.round(-116 * tall.zoom + tall.y), 64, 'it starts with her');
  const small = { x: -310, y: -116, w: 620, h: 1300 };
  assert.deepEqual(viewOf(small, phone, { fill: true }), viewOf(small, phone));
  assert.equal(viewOf(small, phone).whole, true);
  assert.equal(viewOf({ x: -310, y: -116, w: 620, h: 3000 }, { ...phone, width: 820, height: 1180 }, { fill: true }).zoom, 0.7);
});

/** The windows the owner moves the map in, and what the page covers of each. */
const ROOMS: Array<[Shape, Room]> = [
  ['wide', { width: 1440, height: 900, top: 64, right: 368, bottom: 88, left: 20 }], ['wide', { width: 1180, height: 820, top: 64, right: 20, bottom: 20, left: 20 }],
  ['tall', { width: 390, height: 844, top: 64, right: 20, bottom: 380, left: 20 }], ['tall', { width: 360, height: 640, top: 64, right: 20, bottom: 88, left: 20 }], ['low', { width: 844, height: 390, top: 64, right: 340, bottom: 60, left: 20 }],
];
const freeOf = (r: Room): Box => ({ x: r.left, y: r.top, w: r.width - r.left - r.right, h: r.height - r.top - r.bottom });
const onScreen = (b: Box, v: View): Box => ({ x: b.x * v.zoom + v.x, y: b.y * v.zoom + v.y, w: b.w * v.zoom, h: b.h * v.zoom });
const middle = (b: Box, room: Room, zoom: number): View => { const f = freeOf(room); return { zoom, x: f.x + f.w / 2 - (b.x + b.w / 2) * zoom, y: f.y + f.h / 2 - (b.y + b.h / 2) * zoom }; };
/** Whether a quarter of the free area each way, or all of a smaller box, shows a part of her or a zone. */
const inSight = (p: Placed, room: Room, v: View): boolean => boxes(p).some((b) => {
  const f = freeOf(room), s = onScreen(b, v);
  const seen = (at: number, side: number, from: number, all: number) => Math.min(at + side, from + all) - Math.max(at, from) >= Math.min(side, all / 4) - 0.01;
  return seen(s.x, s.w, f.x, f.w) && seen(s.y, s.h, f.y, f.h);
});
const WAYS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
/** The same small drag again and again: where it ends, and that no step of it was a jump. */
function drag(p: Placed, room: Room, from: View, [dx, dy]: readonly [number, number], steps: number): View {
  let v = from;
  for (let i = 0; i < steps; i++) {
    const to = heldTo(p, room, v, { ...v, x: v.x + dx, y: v.y + dy });
    assert.ok(Math.hypot(to.x - v.x, to.y - v.y) <= 2 * Math.hypot(dx, dy) + 0.01 && to.zoom === v.zoom, `a jump from ${JSON.stringify(v)} to ${JSON.stringify(to)}`);
    v = to;
  }
  return v;
}

test('however far the owner drags a small fleet away from her, at any zoom and in any window, a part of it stays in the room the controls leave, and there it stops', () => {
  for (const [shape, room] of ROOMS) for (const fleet of [FLEET, FLEET.slice(2)]) {
    const p = arrange(fleet, shape, new Map());
    for (const zoom of [farthest(p.bounds, room), 0.46, 1, 2]) for (const [x, y] of WAYS) {
      const end = drag(p, room, middle(p.lysica, room, zoom), [x * 120, y * 120], 80), what = `${shape} ${room.width}, zoom ${zoom}, ${x}:${y}`;
      assert.ok(inSight(p, room, end), what);
      const more = drag(p, room, end, [x * 120, y * 120], 5);
      assert.ok(Math.hypot(more.x - end.x, more.y - end.y) < 0.5, `${what}: it still moves`);
      const flung = heldTo(p, room, middle(p.lysica, room, zoom), { zoom, x: x * 1e6, y: y * 1e6 });
      assert.ok(inSight(p, room, flung), `${what}, in one move`);
    }
  }
});

test('with one or two computers where Fleet puts them, a drag comes nowhere, between the zones either, from where no part of her or a zone shows', () => {
  const pick = (...ids: string[]) => FLEET.filter((z) => ids.includes(z.id));
  for (const [shape, room] of ROOMS) for (const fleet of [FLEET, pick('two', 'system'), pick('one', 'two', 'system'), pick('two', 'life', 'system')]) {
    const p = arrange(fleet, shape, new Map()), f = freeOf(room);
    for (const zoom of [0.46, 1, 2]) for (let x = p.bounds.x - 300; x < p.bounds.x + p.bounds.w + 300; x += 45) for (let y = p.bounds.y - 300; y < p.bounds.y + p.bounds.h + 300; y += 45) {
      const v = middle({ x, y, w: 0, h: 0 }, room, zoom), to = heldTo(p, room, middle(p.lysica, room, zoom), v);
      if (to === v) assert.ok(boxes(p).some((b) => overlap(onScreen(b, v), { x: f.x + 10, y: f.y + 10, w: f.w - 20, h: f.h - 20 })), `${shape} ${room.width}, ${fleet.length} zones, zoom ${zoom}: ${x}:${y}`);
    }
  }
});

test('every card can be brought to the middle at every zoom, also one of a zone the owner placed far away; the way there has no jump', () => {
  for (const [shape, room] of ROOMS) for (const origins of [{}, { two: { x: 5000, y: -4000 }, life: { x: -3000, y: 2500 } }] as Origins[]) {
    const p = arrange(FLEET, shape, new Map(), origins);
    for (const zoom of [farthest(p.bounds, room), 1, 2]) for (const card of p.zones.map((z) => boxOf(p, z.cards.at(-1)!.id)!)) {
      const there = middle(card, room, zoom);
      assert.deepEqual(heldTo(p, room, there, there), there);
      const start = middle(p.lysica, room, zoom), far = Math.ceil(Math.hypot(there.x - start.x, there.y - start.y) / 90) || 1;
      let v = start;
      // A hand that goes on toward the card: it may slide along an edge, and gets there.
      for (let i = 0; i < 4 * far && Math.hypot(there.x - v.x, there.y - v.y) > 1; i++) {
        const left = Math.hypot(there.x - v.x, there.y - v.y), step = Math.min(90, left) / left;
        v = drag(p, room, v, [(there.x - v.x) * step, (there.y - v.y) * step], 1);
      }
      assert.ok(Math.hypot(there.x - v.x, there.y - v.y) <= 1, `${shape} ${room.width}, zoom ${zoom}: ${JSON.stringify(v)}, not ${JSON.stringify(there)}`);
    }
  }
});

test('a view that is outside already, because zones went or the window changed, is not pulled back: a move goes no farther out, and freely in', () => {
  const [, room] = ROOMS[0], many = arrange(FLEET, 'wide', new Map()), few = arrange(FLEET.slice(3, 4), 'wide', new Map());
  const v = middle(boxOf(many, 'one6')!, room, 2);
  assert.equal(inSight(few, room, v), false, 'nothing of what is left is in sight');
  for (const [x, y] of WAYS) {
    const to = heldTo(few, room, v, { ...v, x: v.x + x, y: v.y + y });
    assert.ok(Math.hypot(to.x - v.x, to.y - v.y) <= 2 * Math.SQRT2, `${x}:${y}`);
  }
  const back = drag(few, room, v, [30, 0], 1);
  assert.equal(back.x, v.x + 30, 'toward it as far as the hand goes');
  const away = drag(few, room, v, [-30, 0], 100);
  assert.ok(away.x > v.x - 60, 'away from it no farther');
  assert.ok(inSight(few, room, drag(few, room, v, [30, 0], 200)));
});

test('nearer and farther about a point of her or a zone keeps it under the fingers, wherever the owner placed the zones, while they are in the room the controls leave; about bare ground it still ends with a part of the map in sight, and no drag after it jumps', () => {
  // The three the review found it with, then others by chance, the same each time.
  let seed = 7;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const home = arrange(FLEET, 'wide', new Map()).zones;
  const placed: Origins[] = [{ two: { x: 1621, y: -1261 }, life: { x: 810, y: -375 }, system: { x: 1051, y: 678 } }];
  for (const far of [500, 1000, 2500]) for (let i = 0; i < 12; i++) {
    placed.push(Object.fromEntries(home.filter(() => chance() < 0.6).map((z) => { const way = chance() * 2 * Math.PI; return [z.id, { x: z.x + Math.cos(way) * far, y: z.y + Math.sin(way) * far }]; })));
  }
  const [, room] = ROOMS[0], f = freeOf(room), about = (v: View, zoom: number, [x, y]: readonly [number, number]): View => ({ zoom, x: x + (v.x - x) * zoom / v.zoom, y: y + (v.y - y) * zoom / v.zoom });
  const shows = (p: Placed, v: View) => boxes(p).some((b) => overlap(onScreen(b, v), f));
  for (const origins of placed) {
    const p = arrange(FLEET, 'wide', new Map(), origins), whole = viewOf(p.bounds, room), start: View = whole.whole ? whole : viewOf(p.bounds, room, { min: 0.16, max: 0.34 });
    const nearer = (at: readonly [number, number]) => { let v = start; while (v.zoom < 2) v = heldTo(p, room, v, about(v, Math.min(2, v.zoom * 1.15), at), at); return v; };
    for (const card of absolute(p).values()) {
      const s = onScreen(card, start), at = [s.x + s.w / 2, s.y + s.h / 2] as const;
      if (!overlap({ x: at[0], y: at[1], w: 0, h: 0 }, f)) continue;
      const v = nearer(at), now = onScreen(card, v);
      assert.ok(Math.hypot(now.x + now.w / 2 - at[0], now.y + now.h / 2 - at[1]) < 0.01, `the card under the pointer at ${at} moved, zones at ${JSON.stringify(origins)}`);
      for (const [x, y] of WAYS) drag(p, room, v, [x * 90, y * 90], 3);
    }
    for (let x = f.x; x <= f.x + f.w; x += 88) for (let y = f.y; y <= f.y + f.h; y += 83) assert.ok(shows(p, nearer([x, y])), `nothing shows, nearer about ${x}:${y}, zones at ${JSON.stringify(origins)}`);
  }
});

test('fingers that go down over the conversation as they open do not take the map with them out of the room it leaves, and no drag after it does', () => {
  const room: Room = { width: 390, height: 844, top: 64, right: 20, bottom: 371, left: 20 }, p = arrange(FLEET, 'tall', new Map()), f = freeOf(room);
  const shows = (v: View) => boxes(p).some((b) => overlap(onScreen(b, v), f));
  for (const by of [1.004, 1 / 1.004]) for (const step of [6, 60, 500]) for (const x of [60, 195, 330]) {
    let v: View = viewOf(p.bounds, room, { fill: true }), at = [x, onScreen(p.lysica, v).y + 60] as const;
    while (at[1] < 820) {
      const to = [x, at[1] + step] as const, zoom = v.zoom * by;
      v = heldTo(p, room, v, { zoom, x: to[0] - (at[0] - v.x) * by, y: to[1] - (at[1] - v.y) * by }, to);
      at = to;
      assert.ok(shows(v), `the fingers at ${at}, ${step} px at a time`);
    }
    for (const [dx, dy] of WAYS) assert.ok(shows(drag(p, room, v, [dx * 30, dy * 30], 20)), `then a drag ${dx}:${dy}`);
  }
});

test('a zoom that begins half-way to a zone placed far away, where none shows, does not pull the view to either', () => {
  for (const [shape, room] of ROOMS) {
    const p = arrange(FLEET, shape, new Map(), { two: { x: 2500, y: -1800 } }), far = p.zones.find((z) => z.id === 'two')!;
    const half = { x: (p.lysica.x + p.lysica.w / 2 + far.x + far.w / 2) / 2, y: (p.lysica.y + p.lysica.h / 2 + far.y + far.h / 2) / 2, w: 0, h: 0 };
    for (const zoom of [0.8, 1, 1.5]) for (const by of [1.25, 1 / 1.25]) {
      // As the keys do it: about the middle of the window, which is not the middle of the room.
      const v = middle(half, room, zoom), x = room.width / 2, y = room.height / 2, free = { zoom: zoom * by, x: x + (v.x - x) * by, y: y + (v.y - y) * by };
      assert.equal(boxes(p).some((b) => overlap(onScreen(b, v), freeOf(room))), false, 'nothing shows there');
      assert.deepEqual(heldTo(p, room, v, free), free, `${shape} ${room.width}, zoom ${zoom} by ${by}`);
    }
  }
});

test('nearer and farther about any point is as smooth as the fingers, and never loses the map where Fleet puts the zones', () => {
  for (const [shape, room] of ROOMS) {
    const p = arrange(FLEET, shape, new Map()), least = farthest(p.bounds, room);
    for (const [px, py] of [[0, 0], [room.width, room.height], [room.width / 2, room.height / 2]]) for (const [x, y] of WAYS.slice(4)) {
      let v = drag(p, room, middle(p.lysica, room, 1), [x * 120, y * 120], 60);
      for (const by of [...Array(18).fill(1.04), ...Array(90).fill(1 / 1.04), ...Array(90).fill(1.04)]) {
        const zoom = Math.min(2, Math.max(least, v.zoom * by)), about = (at: number, s: number) => s + (at - s) * zoom / v.zoom;
        const free = { zoom, x: about(v.x, px), y: about(v.y, py) }, to = heldTo(p, room, v, free);
        const reach = 0.04 * 2 * Math.hypot(room.width, room.height);
        assert.ok(Math.hypot(to.x - free.x, to.y - free.y) <= reach, `${shape}: moved by ${Math.hypot(to.x - free.x, to.y - free.y)} at ${zoom}`);
        assert.ok(inSight(p, room, to), `${shape} at ${zoom}`);
        v = to;
      }
    }
  }
});
