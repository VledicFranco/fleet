// Where every node of the live map stands, and the line each edge takes. A wide map puts the computers on both sides of
// Lysica (or on one, in a narrower window), each with its accounts and then their sessions in columns; a phone's stacks
// them under her, at full size, as wide as the screen. The whole graph always fits its width, so there is nothing to
// pan; when it would be taller than its room it says less about each session (tree.ts, DENSITIES). Pure.
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { byUrgency, SIZE, type FleetGraph, type Link, type Shape, type Spot } from './layout.ts';
import { atDensity, DENSITIES, fleetTree, type Branch, type Density, type Group, type Item } from './tree.ts';

/** The space the page gives the map. Wider than it needs is left empty; taller than `height` only when nothing more folds. */
export interface Room { width: number; height: number }
const DESK: Room = { width: 1400, height: 600 };

/** Narrower than this, columns on both sides would shrink under nine tenths: one side of her then, and under her on a phone. */
const SIDES_FROM = 1312;
const SIDE_FROM = 740;
const GAP = { column: 34, branch: 28, group: 14, box: 12, row: 6 } as const;

type Point = readonly [number, number];
const at = ([x, y]: Point) => `${x} ${y}`;
/** A flowing line between two boxes side by side. */
export function curve(a: Point, b: Point): string {
  const mid = (a[0] + b[0]) / 2;
  return `M${at(a)} C${at([mid, a[1]])} ${at([mid, b[1]])} ${at(b)}`;
}
/** A line of straight runs with rounded corners, for an edge that must go around something. */
export function bend(points: Point[], radius = 9): string {
  let d = `M${at(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]];
    const toward = (q: Point): Point => {
      const len = Math.hypot(q[0] - c[0], q[1] - c[1]);
      const r = Math.min(radius, len / 2) / (len || 1);
      return [c[0] + (q[0] - c[0]) * r, c[1] + (q[1] - c[1]) * r];
    };
    d += ` L${at(toward(p))} Q${at(c)} ${at(toward(n))}`;
  }
  return `${d} L${at(points[points.length - 1])}`;
}

const itemHeight = (i: Item, density: Density): number => (density !== 'boxes' || i.kind === 'fold' ? SIZE.row.h : i.kind === 'task' ? SIZE.computer.h : SIZE.session.h);
const itemGap = (density: Density) => (density === 'boxes' ? GAP.box : GAP.row);
const column = (heights: number[], gap: number) => heights.reduce((sum, h) => sum + h + gap, 0) - (heights.length ? gap : 0);

function spotOf(i: Item, box: { x: number; y: number; w: number; h: number }): Spot {
  return { ...i, ...box };
}

/** Columns beside Lysica. Computers go right and left of her in turn, by name: one never changes side because a session started. */
function beside(tree: Branch[], density: Density, shape: 'sides' | 'side'): FleetGraph {
  const spots: Spot[] = [{ kind: 'lysica', id: 'lysica', x: -SIZE.lysica.w / 2, y: -SIZE.lysica.h / 2, ...SIZE.lysica }];
  const links: Link[] = [];
  const gap = itemGap(density);
  const groupHeight = (g: Group) => Math.max(g.account ? SIZE.account.h : 0, column(g.items.map((i) => itemHeight(i, density)), gap));
  const branchHeight = (b: Branch) => Math.max(SIZE.computer.h, column(b.groups.map(groupHeight), GAP.group));
  const reach = { computer: SIZE.lysica.w / 2 + GAP.column, account: 0, item: 0 };
  reach.account = reach.computer + SIZE.computer.w + GAP.column;
  reach.item = reach.account + SIZE.account.w + GAP.column;

  for (const dir of [1, -1] as const) {
    const here = tree.filter((_, i) => (shape === 'side' ? dir === 1 : (i % 2 === 0) === (dir === 1)));
    /** A box `from` the centre outwards, mirrored on the left. */
    const box = (from: number, middle: number, w: number, h: number) => ({ x: dir === 1 ? from : -from - w, y: middle - h / 2, w, h });
    let y = -column(here.map(branchHeight), GAP.branch) / 2;
    for (const b of here) {
      const tall = branchHeight(b);
      const id = `n-${b.node.id}`;
      const cy = y + tall / 2;
      spots.push({ kind: 'computer', id, node: b.node, sessions: b.sessions, flow: b.flow, ...box(reach.computer, cy, SIZE.computer.w, SIZE.computer.h) });
      links.push({ id: `l-${b.node.id}`, from: 'lysica', to: id, flow: b.flow, path: curve([dir * SIZE.lysica.w / 2, 0], [dir * reach.computer, cy]) });
      const out: Point = [dir * (reach.computer + SIZE.computer.w), cy];
      let gy = y + (tall - column(b.groups.map(groupHeight), GAP.group)) / 2;
      for (const g of b.groups) {
        const h = groupHeight(g);
        const ay = gy + h / 2;
        if (g.account) {
          spots.push({ kind: 'account', id: g.id, account: g.account, flow: g.flow, ...box(reach.account, ay, SIZE.account.w, SIZE.account.h) });
          links.push({ id: `l-${g.account.id}`, from: id, to: g.id, flow: g.flow, path: curve(out, [dir * reach.account, ay]) });
        }
        let iy = gy + (h - column(g.items.map((i) => itemHeight(i, density)), gap)) / 2;
        for (const i of g.items) {
          const ih = itemHeight(i, density);
          const to: Point = [dir * reach.item, iy + ih / 2];
          spots.push(spotOf(i, box(reach.item, iy + ih / 2, SIZE.session.w, ih)));
          // What hangs straight from the computer turns in the gap before the accounts, so no line runs behind one.
          const turn = out[0] + dir * GAP.column / 2;
          links.push({
            id: `l-${i.id.slice(2)}`, from: g.account ? g.id : id, to: i.id, flow: b.node.online ? i.flow : 'off',
            path: g.account ? curve([dir * (reach.account + SIZE.account.w), ay], to) : to[1] === cy ? curve(out, to) : bend([out, [turn, cy], [turn, to[1]], to]),
          });
          iy += ih + gap;
        }
        gy += h + GAP.group;
      }
      y += tall + GAP.branch;
    }
  }
  return bounded(shape, spots, links);
}

/** The phone's sizes: rows a thumb can hit, a computer and its account side by side, their sessions under them. */
const PHONE = { max: 620, lysica: { w: 220, h: 50 }, head: 42, row: 34, gap: 4, branch: 14, trunk: 6, left: 18, indent: 34, right: 14 } as const;

/** Under Lysica: her line runs down the left edge to each computer; an account's runs down the right edge to its sessions. */
function stacked(tree: Branch[], density: Density, room: number): FleetGraph {
  const width = Math.min(PHONE.max, room);
  const half = (width - PHONE.left - PHONE.right - 18) / 2;
  const accountX = width - PHONE.right - half;
  const edge = width - PHONE.right;
  const herX = (width - PHONE.lysica.w) / 2;
  const spots: Spot[] = [{ kind: 'lysica', id: 'lysica', x: herX, y: 0, ...PHONE.lysica }];
  const links: Link[] = [];
  let y: number = PHONE.lysica.h + PHONE.branch;
  for (const b of tree) {
    const id = `n-${b.node.id}`;
    const cy = y + PHONE.head / 2;
    spots.push({ kind: 'computer', id, node: b.node, sessions: b.sessions, flow: b.flow, x: PHONE.left, y, w: half, h: PHONE.head });
    links.push({ id: `l-${b.node.id}`, from: 'lysica', to: id, flow: b.flow, path: bend([[herX, PHONE.lysica.h / 2], [PHONE.trunk, PHONE.lysica.h / 2], [PHONE.trunk, cy], [PHONE.left, cy]]) });
    const down = (PHONE.left + PHONE.indent) / 2;
    const bottom = y + PHONE.head;
    // The first account stands beside its computer; anything else starts on the row below.
    if (!b.groups[0]?.account) y += PHONE.head + PHONE.gap;
    b.groups.forEach((g, n) => {
      const ay = y + PHONE.head / 2;
      if (g.account) {
        spots.push({ kind: 'account', id: g.id, account: g.account, flow: g.flow, x: accountX, y, w: half, h: PHONE.head });
        links.push({ id: `l-${g.account.id}`, from: id, to: g.id, flow: g.flow, path: n === 0 ? curve([PHONE.left + half, cy], [accountX, ay]) : bend([[down, bottom], [down, ay], [accountX, ay]]) });
        y += PHONE.head + PHONE.gap;
      }
      for (const i of g.items) {
        const h = density === 'boxes' && i.kind !== 'fold' ? itemHeight(i, density) : PHONE.row;
        const iy = y + h / 2;
        const turn = width - PHONE.trunk + 1;
        spots.push(spotOf(i, { x: PHONE.indent, y, w: edge - PHONE.indent, h }));
        links.push({
          id: `l-${i.id.slice(2)}`, from: g.account ? g.id : id, to: i.id, flow: b.node.online ? i.flow : 'off',
          path: g.account ? bend([[edge, ay], [turn, ay], [turn, iy], [edge, iy]], 6) : bend([[down, bottom], [down, iy], [PHONE.indent, iy]], 6),
        });
        y += h + PHONE.gap;
      }
    });
    y += PHONE.branch - PHONE.gap;
  }
  return { shape: 'stack', spots, links: links.sort(byUrgency), x: 0, y: 0, width, height: Math.max(PHONE.lysica.h, y - PHONE.branch) };
}

function bounded(shape: Shape, spots: Spot[], links: Link[]): FleetGraph {
  const x = Math.min(...spots.map((s) => s.x)), y = Math.min(...spots.map((s) => s.y));
  return { shape, spots, links: links.sort(byUrgency), x, y, width: Math.max(...spots.map((s) => s.x + s.w)) - x, height: Math.max(...spots.map((s) => s.y + s.h)) - y };
}

export const shapeFor = (width: number): Shape => (width >= SIDES_FROM ? 'sides' : width >= SIDE_FROM ? 'side' : 'stack');
/** How much the graph is shrunk to fit its room's width: never enlarged, and never shrunk for its height. */
export const scaleFor = (g: FleetGraph, room: Room): number => Math.min(1, room.width / g.width);

/**
 * The map of the fleet in `room`. `open` holds the groups whose folded work the owner asked to see; opening one never
 * folds another, so the density is chosen as if none were.
 */
export function fleetGraph(
  nodes: NodeInfo[], sessions: SessionInfo[], accounts: AccountInfo[], suggestions: ReadonlyMap<string, number>,
  tasks: TaskInfo[] = [], room: Room = DESK, open: ReadonlySet<string> = new Set(),
): FleetGraph {
  const tree = fleetTree(nodes, sessions, accounts, suggestions, tasks);
  const shape = shapeFor(room.width);
  const draw = (density: Density, opened: ReadonlySet<string>) => {
    const shown = atDensity(tree, density, opened);
    return shape === 'stack' ? stacked(shown, density, room.width) : beside(shown, density, shape);
  };
  const none = new Set<string>();
  const density = DENSITIES.find((d) => { const g = draw(d, none); return g.height * scaleFor(g, room) <= room.height; }) ?? DENSITIES[DENSITIES.length - 1];
  return draw(density, open);
}
