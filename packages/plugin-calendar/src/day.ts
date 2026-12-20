// The day as the hub half hands it to the page half (the card's `data`), read back with a guard, and how a timeline of it
// is laid out: which blocks stand side by side, and where the hours are. Pure, and loaded by the page: no zod, no Node.
import { MINUTE_MS } from './zone.ts';

/** A meeting as a block on the timeline. `id` is its line's on the card, where its buttons are. `by`: the accounts that hold it. */
export interface DayBlock { id: string; start: string; end: string; title: string; by: number[]; clash?: boolean; tentative?: boolean }
/** A whole day or several, both ends included. */
export interface DayBanner { id: string; from: string; to: string; title: string; by: number[] }
export interface DayFace {
  /** `known` false: some of its days are not known, so an empty hour may not be free. */
  accounts: Array<{ id: string; title: string; known: boolean }>;
  /** Today's and tomorrow's. */
  blocks: DayBlock[];
  banners: DayBanner[];
  /** The first of the next day that has any, and how many more of that day are in neither list. */
  later: DayBlock[];
  laterMore?: number;
}

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : null);
const text = (v: unknown): v is string => typeof v === 'string';
const accounts = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every((n) => Number.isInteger(n) && n >= 0);
const instant = (v: unknown): v is string => text(v) && !Number.isNaN(Date.parse(v));

const isBlock = (v: unknown): boolean => {
  const b = bag(v);
  return b !== null && text(b.id) && text(b.title) && instant(b.start) && instant(b.end) && accounts(b.by);
};
const isBanner = (v: unknown): boolean => {
  const b = bag(v);
  return b !== null && text(b.id) && text(b.title) && text(b.from) && text(b.to) && accounts(b.by);
};

/** `v` when it is a day this page can draw; null for any other shape, and then the card's own blocks are drawn. */
export function dayFace(v: unknown): DayFace | null {
  const d = bag(v);
  if (!d || ![d.accounts, d.blocks, d.banners, d.later].every(Array.isArray)) return null;
  const ok = (d.accounts as unknown[]).every((a) => text(bag(a)?.id) && text(bag(a)?.title) && typeof bag(a)?.known === 'boolean')
    && [...(d.blocks as unknown[]), ...(d.later as unknown[])].every(isBlock) && (d.banners as unknown[]).every(isBanner);
  return ok ? (d as unknown as DayFace) : null;
}

export interface Placed { block: DayBlock; from: number; to: number; /** Its column, and of how many. */ lane: number; of: number }

/** The blocks that touch [from, to), cut to it, those that overlap side by side. One shorter than `least` takes that much room. */
export function placed(blocks: readonly DayBlock[], from: number, to: number, least = 20 * MINUTE_MS): Placed[] {
  const out: Placed[] = [];
  let group: Placed[] = [], ends: number[] = [], until = -Infinity;
  const close = () => { for (const p of group) p.of = ends.length; group = []; ends = []; };
  const seen = blocks.map((block) => ({ block, start: Date.parse(block.start), end: Date.parse(block.end) }))
    .filter((b) => b.start < to && Math.max(b.end, b.start + 1) > from)
    .sort((a, b) => a.start - b.start || b.end - a.end || a.block.id.localeCompare(b.block.id));
  for (const b of seen) {
    const top = Math.max(b.start, from), bottom = Math.min(Math.max(b.end, top + least), to);
    if (top >= until) close();
    const free = ends.findIndex((e) => e <= top);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = bottom;
    until = Math.max(until, bottom);
    const p = { block: b.block, from: top, to: bottom, lane, of: 1 };
    group.push(p);
    out.push(p);
  }
  close();
  return out;
}

/** The whole hours in [from, to], counted from `origin` (a local midnight), so a day of 23 or 25 hours has that many. */
export function hours(origin: number, from: number, to: number): number[] {
  const HOUR = 60 * MINUTE_MS;
  const out: number[] = [];
  for (let t = origin + Math.ceil((from - origin) / HOUR) * HOUR; t <= to; t += HOUR) out.push(t);
  return out;
}
