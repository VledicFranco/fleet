// Where everything stands on the canvas: nothing overlaps, and nothing moves because a session started or ended.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, distance, farthest, overlap, viewOf, type Box, type Memory, type Placed, type ZoneIn } from './layout.ts';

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
