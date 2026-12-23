// Where everything stands on the canvas: nothing overlaps, and nothing moves because a session started or ended.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, boxOf, distance, farthest, overlap, tieCorners, tiePath, viewOf, type Box, type Memory, type Placed, type ZoneIn } from './layout.ts';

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
