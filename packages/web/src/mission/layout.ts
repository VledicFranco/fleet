// Where everything stands on the canvas (ADR-017, UX.md rule 13). Pure, so it is tested without a browser.
// Lysica is the middle. Around her stand zones, each on its own side: the work (the owner's computers) east, their life
// (the plugins) west, her board north, the machine itself south, and beyond the computers what the work is for (the
// objectives); on a tall screen the same in two columns under her, and on a low one (a phone on its side) in one row to her
// left and right.
// A zone is a grid of slots: a card keeps its slot for as long as it is there, and a zone keeps the largest size it has
// had, so most of what starts or ends moves nothing and the owner learns where things are. When a zone outgrows that
// size, its side is centred again and the zones of that side move to make room. What is placed here never overlaps; the
// zones the owner placed themselves may.

export type Side = 'north' | 'south' | 'east' | 'west' | 'beyond';
export type Shape = 'wide' | 'tall' | 'low';

/** Sizes in canvas pixels. mission.css draws to them: a change here moves there too. */
export const CARD = { w: 264, h: 96, gap: 12 } as const;
export const FRAME = { side: 16, top: 56, bottom: 16 } as const;
export const LYSICA = { w: 220, h: 232 } as const;
const GAP = { lysica: 72, above: 56, zones: 30, columns: 28 } as const;
const STEP = 20;

export interface Box { x: number; y: number; w: number; h: number }
export interface ZoneIn { id: string; side: Side; cards: Array<{ id: string; rows: number }> }
/** A card's box is relative to its zone's corner. */
export interface PlacedZone extends Box { id: string; side: Side; cards: Array<Box & { id: string }> }
/** `first`: what the first look (`firstLook`) holds to when everything would be too small to read. */
export interface Placed { lysica: Box; zones: PlacedZone[]; bounds: Box; first: Box }

interface Slot { col: number; row: number; rows: number }
interface Kept { slots: Map<string, Slot>; cols: number; rows: number; flow: Flow }
/** What a zone remembers from one drawing to the next: whose slot is whose, and how large it has been. */
export type Memory = Map<string, Kept>;
/** Where the owner put a zone: its top corner nearest to Lysica's side, so it grows away from her. */
export type Origins = Record<string, { x: number; y: number }>;

/** A zone fills `rows` downwards and then grows sideways, or fills `cols` across and then grows down. */
type Flow = { rows: number } | { cols: number };
/** `beside`: how many zones that side holds. Two computers of six rows each, one under the other, are too high to read: there each fills four. What stands beyond them all
 *  is one column for as long as that is no higher than the rest: a second one costs the first look more than its height does. */
const flowOf = (side: Side, shape: Shape, beside: number): Flow => {
  if (shape === 'low') return { rows: 3 };
  if (shape === 'tall') return { cols: side === 'south' ? 2 : 1 };
  return { rows: side === 'north' || side === 'south' ? 2 : side === 'beyond' ? 8 : beside > 1 ? 4 : 6 };
};
const sameFlow = (a: Flow, b: Flow): boolean => ('rows' in a && 'rows' in b ? a.rows === b.rows : 'cols' in a && 'cols' in b && a.cols === b.cols);

const height = (rows: number) => rows * CARD.h + (rows - 1) * CARD.gap;
const width = (cols: number) => cols * CARD.w + (cols - 1) * CARD.gap;

function seat(zone: ZoneIn, flow: Flow, kept: Kept | undefined): Kept {
  // Another computer came, or went: the zone has another form now, and what it was in the old one says nothing.
  const before = kept && sameFlow(kept.flow, flow) ? kept : undefined;
  const tallest = Math.max(1, ...zone.cards.map((c) => c.rows));
  const maxRows = 'rows' in flow ? Math.max(flow.rows, tallest) : Infinity;
  const maxCols = 'cols' in flow ? flow.cols : Infinity;
  const taken = new Set<string>();
  const cells = (s: Slot) => Array.from({ length: s.rows }, (_, i) => `${s.col}:${s.row + i}`);
  const fits = (s: Slot) => s.row + s.rows <= maxRows && s.col < maxCols && cells(s).every((c) => !taken.has(c));
  const slots = new Map<string, Slot>();
  const take = (id: string, s: Slot) => { slots.set(id, s); for (const c of cells(s)) taken.add(c); };
  for (const c of zone.cards) {
    const own = before?.slots.get(c.id);
    if (own && own.rows === c.rows && fits(own)) take(c.id, own);
  }
  for (const c of zone.cards) {
    if (slots.has(c.id)) continue;
    for (let i = 0; ; i++) {
      const s: Slot = 'rows' in flow
        ? { col: Math.floor(i / maxRows), row: i % maxRows, rows: c.rows }
        : { col: i % maxCols, row: Math.floor(i / maxCols), rows: c.rows };
      if (fits(s)) { take(c.id, s); break; }
    }
  }
  const all = [...slots.values()];
  return {
    slots, flow,
    cols: Math.max(1, before?.cols ?? 0, ...all.map((s) => s.col + 1)),
    rows: Math.max(1, before?.rows ?? 0, ...all.map((s) => s.row + s.rows)),
  };
}

export const overlap = (a: Box, b: Box, apart = 0): boolean => a.x < b.x + b.w + apart && b.x < a.x + a.w + apart && a.y < b.y + b.h + apart && b.y < a.y + a.h + apart;

/** The side of her a zone is found on: what is beyond the computers lies where they do. A low screen has room only beside her, a tall one in two columns under her. */
export function standsOn(side: Side, shape: Shape): Exclude<Side, 'beyond'> {
  if (shape === 'wide') return side === 'beyond' ? 'east' : side;
  if (side === 'north' || side === 'beyond') return 'west';
  return shape === 'low' && side === 'south' ? 'east' : side;
}

const OUT = { east: [1, 0], west: [-1, 0], north: [0, -1], south: [0, 1] } as const;

/** `memory` is read and written: hand the same one in for the next drawing of the same shape. */
export function arrange(given: ZoneIn[], shape: Shape, memory: Memory, origins: Origins = {}): Placed {
  const zones = shape === 'low' ? given.map((z) => ({ ...z, side: standsOn(z.side, shape) })) : given;
  const lysica: Box = { x: -LYSICA.w / 2, y: -LYSICA.h / 2, w: LYSICA.w, h: LYSICA.h };
  for (const id of memory.keys()) if (!zones.some((z) => z.id === id)) memory.delete(id);
  const sized = zones.map((zone) => {
    const kept = seat(zone, flowOf(zone.side, shape, zones.filter((z) => z.side === zone.side).length), memory.get(zone.id));
    memory.set(zone.id, kept);
    return { zone, kept, w: width(kept.cols) + 2 * FRAME.side, h: FRAME.top + height(kept.rows) + FRAME.bottom };
  });
  type Sized = (typeof sized)[number];
  const at = new Map<string, Box>();
  const placed: Box[] = [lysica];
  const put = (s: Sized, box: Box) => { at.set(s.zone.id, box); placed.push(box); };
  /** Moves away from Lysica until nothing is near. */
  const clear = (box: Box, [dx, dy]: readonly [number, number]): Box => {
    const b = { ...box };
    while (placed.some((p) => overlap(b, p, GAP.columns - 1))) { b.x += dx * STEP; b.y += dy * STEP; }
    return b;
  };
  const on = (side: Side) => sized.filter((s) => s.zone.side === side && !at.has(s.zone.id));

  for (const s of sized) {
    const o = origins[s.zone.id];
    if (o) put(s, { x: s.zone.side === 'west' ? o.x - s.w : o.x, y: o.y, w: s.w, h: s.h });
  }
  const near = LYSICA.w / 2 + GAP.lysica;
  if (shape === 'low') {
    for (const side of ['east', 'west'] as const) for (const s of on(side)) put(s, clear({ x: side === 'east' ? near : -near - s.w, y: -s.h / 2, w: s.w, h: s.h }, OUT[side]));
  } else if (shape === 'tall') {
    const top = lysica.y + lysica.h + GAP.zones;
    const stack = (all: Sized[], x: (s: Sized) => number) => {
      let y = top;
      for (const s of all) { const b = clear({ x: x(s), y, w: s.w, h: s.h }, OUT.south); put(s, b); y = b.y + b.h + GAP.zones; }
      return y;
    };
    const left = stack([...on('north'), ...on('west'), ...on('beyond')], (s) => -GAP.columns / 2 - s.w);
    const right = stack(on('east'), () => GAP.columns / 2);
    for (const s of on('south')) put(s, clear({ x: -s.w / 2, y: Math.max(left, right), w: s.w, h: s.h }, OUT.south));
  } else {
    for (const side of ['east', 'west'] as const) {
      const all = on(side);
      let y = -(all.reduce((sum, s) => sum + s.h, 0) + (all.length - 1) * GAP.zones) / 2;
      for (const s of all) { put(s, clear({ x: side === 'east' ? near : -near - s.w, y, w: s.w, h: s.h }, OUT[side])); y += s.h + GAP.zones; }
    }
    for (const s of on('north')) put(s, clear({ x: -s.w / 2, y: lysica.y - GAP.above - s.h, w: s.w, h: s.h }, OUT.north));
    for (const s of on('south')) put(s, clear({ x: -s.w / 2, y: lysica.y + lysica.h + GAP.above, w: s.w, h: s.h }, OUT.south));
    // Last, so that it moves no other zone; clear of every computer that Fleet placed, so that the way before it is free from top to bottom.
    const past = Math.max(near, ...sized.filter((s) => s.zone.side === 'east' && !origins[s.zone.id]).map((s) => { const b = at.get(s.zone.id)!; return b.x + b.w + GAP.columns; }));
    for (const s of on('beyond')) put(s, clear({ x: past, y: -s.h / 2, w: s.w, h: s.h }, OUT.east));
  }

  const out = sized.map(({ zone, kept }): PlacedZone => {
    const box = at.get(zone.id)!;
    return {
      ...box, id: zone.id, side: zone.side,
      cards: zone.cards.map((c) => {
        const s = kept.slots.get(c.id)!;
        // West of Lysica a zone grows to the left: its first column is the one beside her.
        const col = zone.side === 'west' ? kept.cols - 1 - s.col : s.col;
        return { id: c.id, x: FRAME.side + col * (CARD.w + CARD.gap), y: FRAME.top + s.row * (CARD.h + CARD.gap), w: CARD.w, h: height(s.rows) };
      }),
    };
  });
  const bounds = around([lysica, ...out]);
  // Beside her a first look that is too small would show less of the work for each objective there is. Under her, on a tall screen, it reads from the top, and
  // they are below: what they take from it is little (UX.md, «A window taller than wide»).
  return { lysica, zones: out, bounds, first: shape === 'tall' ? bounds : around([lysica, ...out.filter((_, i) => given[i].side !== 'beyond')]) };
}

export function around(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

const zoneOf = (placed: Placed, id: string) => placed.zones.find((z) => z.id === id || z.cards.some((c) => c.id === id));

/** Where one thing stands on the canvas: Lysica (`lysica`), a zone or a card. */
export function boxOf(placed: Placed, id: string): Box | null {
  if (id === 'lysica') return placed.lysica;
  const zone = zoneOf(placed, id), card = zone?.cards.find((c) => c.id === id);
  return zone && card ? { x: zone.x + card.x, y: zone.y + card.y, w: card.w, h: card.h } : zone ?? null;
}

/** How far a tie runs from a zone's edge, from a card and from the accounts' zone; where it leaves Lysica, clear of her own line; how round it turns. */
const TIE = { side: 8, gap: CARD.gap / 2, lane: 14, hers: -22, bend: 10 } as const;

/**
 * The way to what stands beyond the computers from a card beside it: down the gap that is free between the two (between the two columns, on a tall screen), and at either
 * end round the cards that stand between that gap and its own. Null: the owner put one over or under the other, and the way is the one to an account.
 */
function across(from: Box, here: Box, to: Box, there: Box): Array<[number, number]> | null {
  const right = there.x >= here.x + here.w;
  if (!right && there.x + there.w > here.x) return null;
  const way = right ? there.x - TIE.lane : there.x + there.w + TIE.lane;
  /** From a card's side that faces the gap to the gap, from a zone whose edge there is `edge`; `out`: which way the gap is. */
  const reach = (card: Box, edge: number, out: 1 | -1): Array<[number, number]> => {
    const side = out > 0 ? card.x + card.w : card.x, y = card.y + card.h / 2, above = card.y - TIE.gap, aside = side + out * TIE.gap;
    return Math.abs(edge - side) <= FRAME.side ? [[side, y], [way, y]] : [[side, y], [aside, y], [aside, above], [way, above]];
  };
  return [...reach(from, right ? here.x + here.w : here.x, right ? 1 : -1), ...reach(to, right ? there.x : there.x + there.w, right ? -1 : 1).reverse()];
}

/**
 * The corners of the line between two cards (or from Lysica to one), in the gaps between the cards: from a session to its account, from what works to its objective, from
 * an objective to the one it is part of. To an account: out of the session to its left, down the edge of its zone, along the accounts' zone and down the gap beside the
 * account. So those of one computer share their way, and part only at their ends. To what stands beside its zone it goes `across`, and within one zone round the cards
 * between the two, never out of it. With the zones where `arrange` puts them it crosses no card. Where the owner put them it still goes round the cards of its own two
 * zones, unless these overlap, but not round a third zone or Lysica: it passes behind.
 */
export function tieCorners(placed: Placed, shape: Shape, tie: { from: string; to: string }): Array<[number, number]> | null {
  const from = boxOf(placed, tie.from), to = boxOf(placed, tie.to), there = zoneOf(placed, tie.to), here = zoneOf(placed, tie.from) ?? from;
  if (!from || !to || !there || !here) return null;
  const lane = shape === 'low' ? placed.bounds.y - TIE.lane : here.y >= there.y + there.h ? there.y + there.h + TIE.lane : there.y - TIE.lane;
  const first = (card: Box, zone: Box) => card.x - zone.x <= FRAME.side;
  const beside = to.x - (first(to, there) ? TIE.side : TIE.gap), middle = to.y + to.h / 2;
  if (here === there) {
    const out = from.x - (first(from, here) ? TIE.side : TIE.gap), y = from.y + from.h / 2, above = from.y - TIE.gap;
    return [[from.x, y], [out, y], ...(out === beside ? [] : [[out, above], [beside, above]]) as Array<[number, number]>, [beside, middle], [to.x, middle]];
  }
  const direct = there.side === 'beyond' && here !== from && across(from, here, to, there);
  if (direct) return direct;
  const end: Array<[number, number]> = [[beside, lane], [beside, middle], [to.x, middle]];
  // Level with it, as the owner may put them side by side: it leaves by the side the account is on.
  const level = lane > here.y && lane < here.y + here.h, right = level && beside > here.x + here.w;
  const hers: Array<[number, number]> = level ? [[right ? from.x + from.w : from.x, lane]] : [[TIE.hers, lane > 0 ? from.y + from.h : from.y], [TIE.hers, lane]];
  if (here === from) return [...hers, ...end];
  const edge = right ? here.x + here.w - TIE.side : here.x + TIE.side, y = from.y + from.h / 2, above = from.y - TIE.gap;
  return [[from.x, y], ...(first(from, here) && !right ? [[edge, y]] : [[from.x - TIE.gap, y], [from.x - TIE.gap, above], [edge, above]]) as Array<[number, number]>, [edge, lane], ...end];
}

/** The line through `corners`, each of them round. */
export function tiePath(corners: ReadonlyArray<readonly [number, number]>): string {
  const turns = corners.slice(1, -1).map(([x, y], i) => {
    const toward = ([a, b]: readonly [number, number]) => { const far = Math.hypot(a - x, b - y) || 1, k = Math.min(TIE.bend, far / 2) / far; return `${x + (a - x) * k},${y + (b - y) * k}`; };
    return `L${toward(corners[i])}Q${x},${y} ${toward(corners[i + 2])}`;
  });
  return `M${corners[0]}${turns.join('')}L${corners.at(-1)}`;
}

/** How near the owner is: `far` (zones as tiles), `mid` (names and states), `near` (everything). Each is left a little later than it is entered, so a slow pinch never flickers. */
export type Distance = 'far' | 'mid' | 'near';
export const READABLE = 0.46;
export function distance(zoom: number, before: Distance): Distance {
  if (before === 'near') return zoom < 0.4 ? 'far' : zoom < 0.74 ? 'mid' : 'near';
  if (before === 'far') return zoom > 0.8 ? 'near' : zoom > 0.45 ? 'mid' : 'far';
  return zoom < 0.4 ? 'far' : zoom > 0.8 ? 'near' : 'mid';
}

export interface Room { width: number; height: number; top: number; right: number; bottom: number; left: number }
const roomIn = (room: Room) => ({ w: Math.max(1, room.width - room.left - room.right), h: Math.max(1, room.height - room.top - room.bottom) });
/** How far away is far enough: everything in view as tiles, with a little around it. Farther there is nothing to see. */
export function farthest(box: Box, room: Room): number {
  const { w, h } = roomIn(room);
  return Math.max(0.04, Math.min(0.34, 0.85 * Math.min(w / box.w, h / box.h)));
}

/** No nearer than this for the width's sake: a tablet has room for more than two columns of large letters. */
const WIDEST = 0.7;
/** Everything in view is worth names a tenth smaller than the width would give, and no more. */
const NEARLY = 0.9;

/**
 * The view that shows `box` whole in the room the page's own controls leave. When it would be too small to read names,
 * it stays readable and starts at the top, in the middle: the rest is one drag away. `fill`: on a tall screen, where the
 * rest is below, it takes the width there is, for larger names, unless all of it fits nearly as large. `whole`: nothing is
 * left out.
 */
export function viewOf(box: Box, room: Room, o: { min?: number; max?: number; fill?: boolean } = {}): { x: number; y: number; zoom: number; whole: boolean } {
  const { w, h } = roomIn(room);
  const fits = Math.min(w / box.w, h / box.h);
  const wide = Math.min(WIDEST, w / box.w);
  const least = o.min ?? (o.fill && fits < NEARLY * wide ? Math.max(READABLE, wide) : READABLE);
  const zoom = Math.min(o.max ?? 1.1, Math.max(least, fits));
  const spareX = w - box.w * zoom, spareY = h - box.h * zoom;
  return { whole: zoom <= fits, zoom, x: room.left + spareX / 2 - box.x * zoom, y: room.top + Math.max(0, spareY / 2) - box.y * zoom };
}

/**
 * The first look: everything, for as long as that can be read. Where it cannot, beside her, it is the look there would be without the objectives, so that the
 * owner's sessions stay as readable as they were: the objectives are one drag away then, and `whole` says that something is left out.
 */
export function firstLook(placed: Placed, room: Room, shape: Shape): ReturnType<typeof viewOf> {
  const fill = shape === 'tall', v = viewOf(placed.bounds, room, { fill });
  return v.whole ? v : { ...viewOf(placed.first, room, { fill }), whole: false };
}

export interface View { x: number; y: number; zoom: number }
type Point = readonly [x: number, y: number];
const clamp = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The point of `b`, made larger by `reach` on every side, that is nearest to `p`. */
const nearest = (b: Box, [x, y]: Point, [rx, ry]: Point = [0, 0]): Point => [clamp(x, b.x - rx, b.x + b.w + rx), clamp(y, b.y - ry, b.y + b.h + ry)];
/** The point of the straight line between the middles of `a` and `b` that is nearest to `p`. */
function nearestOnWay(a: Box, b: Box, p: Point): Point {
  const x = a.x + a.w / 2, y = a.y + a.h / 2, dx = b.x + b.w / 2 - x, dy = b.y + b.h / 2 - y;
  const t = clamp(((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return [x + dx * t, y + dy * t];
}

/** How far the middle of the room may be from the map, as a share of the room: the other quarter still shows it. */
const REACH = 0.25;
const middleOf = (room: Room, v: View): Point => { const { w, h } = roomIn(room); return [(room.left + w / 2 - v.x) / v.zoom, (room.top + h / 2 - v.y) / v.zoom]; };

/** How far it is, by the side it is farther on; from the way to a zone, by the room's shorter side. */
function away(placed: Placed, ways: PlacedZone[], room: Room, v: View): number {
  const p = middleOf(room, v), { w, h } = roomIn(room);
  return v.zoom * Math.min(...[placed.lysica, ...placed.zones].map((b) => { const q = nearest(b, p); return Math.max(Math.abs(p[0] - q[0]) / w, Math.abs(p[1] - q[1]) / h); }),
    ...ways.map((z) => apart(nearestOnWay(placed.lysica, z, p), p) / Math.min(w, h)));
}

/**
 * The view the owner's move from `before` to `v` comes to, so that the map is not lost. (The corners of `bounds` may be empty, so
 * it is not the bounds that hold it.) The middle of the room stays no farther than a quarter of the room from Lysica or a zone.
 * A drag may also go along the straight way from her to a zone, so every card can be brought to the middle; where that way is
 * longer than the room, no zone may show until its end, and a zoom that begins where none shows stays on the way too. A view that
 * is farther out already, because a zone went or the room changed, is not pulled back by a drag: it only goes no farther.
 * `at`: where on the screen the fingers or the pointer are. While they are in the room, on her or on a zone, nearer and farther
 * is held by nothing: the map is in sight under them, and that point stays there. Over what the page covers it is held.
 */
export function heldTo(placed: Placed, room: Room, before: View, v: View, at?: Point): View {
  const boxes = [placed.lysica, ...placed.zones], zooms = v.zoom !== before.zoom;
  if (at && zooms && at[0] >= room.left && at[0] <= room.width - room.right && at[1] >= room.top && at[1] <= room.height - room.bottom) {
    const on: Point = [(at[0] - v.x) / v.zoom, (at[1] - v.y) / v.zoom];
    if (boxes.some((b) => apart(nearest(b, on), on) === 0)) return v;
  }
  // Half the room away none of them shows. As long as one does, a zoom does not leave them for the way.
  const ways = zooms && away(placed, [], room, before) < 0.5 ? [] : placed.zones;
  const reach = Math.max(REACH, away(placed, ways, room, before));
  if (away(placed, ways, room, v) <= reach) return v;
  const p = middleOf(room, v), { w, h } = roomIn(room), r = reach / v.zoom, wide = r * Math.min(w, h);
  const all = [...boxes.map((b) => nearest(b, p, [w * r, h * r])), ...ways.map((z): Point => {
    const on = nearestOnWay(placed.lysica, z, p), k = Math.min(1, wide / (apart(on, p) || 1));
    return [on[0] + (p[0] - on[0]) * k, on[1] + (p[1] - on[1]) * k];
  })];
  const to = all.reduce((best, q) => (apart(q, p) < apart(best, p) ? q : best));
  return { zoom: v.zoom, x: v.x + (p[0] - to[0]) * v.zoom, y: v.y + (p[1] - to[1]) * v.zoom };
}
