// The owner's hand in the picture of a session's browser (W-2 AC-3), pure: where a pointer is as a share of the page,
// which key a press means, what a finger does (a tap is a click, a drag scrolls), what two do (the picture larger, and
// moved), and how a burst of moves becomes one per drawing of the page.
import type { ViewInput } from '@fleet/protocol';
import { VIEW_KEY_MAX, VIEW_TEXT_MAX } from '@fleet/protocol/browser';

export interface Box { left: number; top: number; width: number; height: number }

const share = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Where a pointer is in the picture, as a share of its width and height: the same spot at whatever size it is drawn. */
export function placeOf(at: { clientX: number; clientY: number }, box: Box): { x: number; y: number } {
  return { x: share((at.clientX - box.left) / box.width), y: share((at.clientY - box.top) / box.height) };
}

/** A mouse's button as the page is told it: left, middle, right; any other counts as the left one. */
export const buttonOf = (button: number): 0 | 1 | 2 => (button === 1 || button === 2 ? button : 0);

/** The key that leaves the picture for the page's own buttons, as it leaves a terminal. Every other key is the watched page's. */
export const LEAVE = 'F6';

/**
 * The key a press means for the watched page, by its name; null for what is none: a word a keyboard is still putting
 * together, a key without a name, and the key that leaves.
 */
export function keyOf(e: { key: string; isComposing?: boolean; keyCode?: number }): string | null {
  if (e.isComposing || e.keyCode === 229) return null;
  const { key } = e;
  if (!key || key === LEAVE || key === 'Unidentified' || key === 'Process' || key === 'Dead' || key.length > VIEW_KEY_MAX) return null;
  return key;
}

/** Text for the page, as a phone's keyboard or a paste gives it: in pieces the hub takes, none empty. */
export function textOf(text: string): ViewInput[] {
  const out: ViewInput[] = [];
  for (let i = 0; i < text.length; i += VIEW_TEXT_MAX) out.push({ k: 'text', text: text.slice(i, i + VIEW_TEXT_MAX) });
  return out;
}

const WHEEL_MAX = 10_000;
/** Whole pixels, and a plain nought for what rounds to none (never -0, which a list of what was sent would tell apart). */
const turn = (v: number): number => Math.min(WHEEL_MAX, Math.max(-WHEEL_MAX, Math.round(v))) || 0;

/** A turn of the wheel, in pixels of the watched page: a mouse that counts lines or pages is told in those. */
export function wheelOf(e: { deltaX: number; deltaY: number; deltaMode?: number }, at: { x: number; y: number }): ViewInput {
  const by = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  return { k: 'wheel', ...at, dx: turn(e.deltaX * by), dy: turn(e.deltaY * by) };
}

/** A finger that moved less than this, and was up again within TAP_MS, tapped. */
export const TAP_SLOP = 10, TAP_MS = 600;

/**
 * One finger on the picture: a tap is a click where it went down, a drag scrolls the page under it, as far as the finger
 * went (`scale`: pixels of the watched page per pixel of the picture as drawn), however small its steps: what a step leaves
 * over of a pixel is told with the next. A finger that dragged clicks nothing.
 */
export class Finger {
  private from: { clientX: number; clientY: number; at: number } | null = null;
  private last = { clientX: 0, clientY: 0 };
  private dragged = false;
  /** How far the page has yet to be told the finger went: less than a pixel each way after each telling. */
  private owed = { x: 0, y: 0 };

  down(at: { clientX: number; clientY: number }, now: number): void {
    this.from = { ...at, at: now };
    this.last = { clientX: at.clientX, clientY: at.clientY };
    this.dragged = false;
    this.owed = { x: 0, y: 0 };
  }

  move(at: { clientX: number; clientY: number }, box: Box, scale: number): ViewInput | null {
    if (!this.from) return null;
    if (!this.dragged && Math.hypot(at.clientX - this.from.clientX, at.clientY - this.from.clientY) < TAP_SLOP) return null;
    this.dragged = true;
    this.owed.x += (this.last.clientX - at.clientX) * scale;
    this.owed.y += (this.last.clientY - at.clientY) * scale;
    this.last = { clientX: at.clientX, clientY: at.clientY };
    const dx = turn(this.owed.x), dy = turn(this.owed.y);
    if (dx === 0 && dy === 0) return null;
    this.owed.x -= dx;
    this.owed.y -= dy;
    return { k: 'wheel', ...placeOf(this.from, box), dx, dy };
  }

  /** The finger is up: the click it made, or nothing. */
  up(box: Box, now: number): ViewInput[] {
    const from = this.from;
    this.from = null;
    if (!from || this.dragged || now - from.at > TAP_MS) return [];
    const at = placeOf(from, box);
    return [{ k: 'move', ...at }, { k: 'down', ...at, button: 0 }, { k: 'up', ...at, button: 0 }];
  }

  /** The browser took the finger away (a scroll of its own, a call): nothing is clicked. */
  cancel(): void { this.from = null; }
}

/** How the picture stands in its place: `z` times as large, moved by `x` and `y`, shares of its own width and height (so it holds at any size of its place). */
export interface Zoom { z: number; x: number; y: number }
export const FIT: Zoom = { z: 1, x: 0, y: 0 };
/** As large as it gets, and what its button makes it. */
export const ZOOM_MAX = 4, ZOOM_STEP = 2.5;
type Spot = { x: number; y: number };
const size = (z: number): number => Math.min(ZOOM_MAX, Math.max(1, Number.isFinite(z) ? z : 1));

/**
 * Never smaller than its place nor past ZOOM_MAX, and never pulled off an edge of its place, but up past its lower edge by
 * `past` of its place's height: the room of what lies over the picture there, so that nothing of the page stays under it.
 * Next to its own size it is its own size.
 */
export function settled(v: Zoom, past = 0): Zoom {
  const z = size(v.z);
  if (z < 1.05) return FIT;
  const kept = (t: number, more = 0) => Math.min(0, Math.max(1 - z - more, Number.isFinite(t) ? t : 0));
  return { z, x: kept(v.x), y: kept(v.y, past) };
}

/** `by` times as large, with the spot of the picture that stood at `from` now at `to` (shares of its place, from its top left). */
export function zoomed(v: Zoom, by: number, from: Spot, to: Spot, past = 0): Zoom {
  const z = size(v.z * by), k = z / v.z;
  return settled({ z, x: to.x - (from.x - v.x) * k, y: to.y - (from.y - v.y) * k }, past);
}

/** Where a pointer is in the picture's place, as a share of it, by the box the picture is drawn in now: outside its place too. */
export function spotIn(at: { clientX: number; clientY: number }, box: Box, v: Zoom): Spot {
  return { x: ((at.clientX - box.left) / (box.width || 1)) * v.z + v.x, y: ((at.clientY - box.top) / (box.height || 1)) * v.z + v.y };
}

/**
 * The fingers on the picture. Two hold the picture itself: they spread to make it larger and move to move it. One alone
 * on the screen is the caller's: the page's while the owner drives, the picture's to move otherwise. A third is not counted.
 */
export class Fingers {
  private at = new Map<number, { clientX: number; clientY: number }>();
  private from: { mid: Spot; spread: number; zoom: Zoom } | null = null;

/**
   * A finger went down on the picture; `first` where the browser says no other is on the screen. True when it is no finger
   * alone: two hold the picture, it is one too many, or the other is down beside the picture (two that missed it are a pinch
   * all the same, never a tap or a drag). With `first`, one whose lifting never arrived is forgotten, and takes no later
   * tap for the second of two.
   */
  down(id: number, at: { clientX: number; clientY: number }, box: Box, zoom: Zoom, first: boolean): boolean {
    if (first) this.at.clear();
    if (this.at.size >= 2 && !this.at.has(id)) return true;
    this.at.set(id, { clientX: at.clientX, clientY: at.clientY });
    if (this.at.size !== 2) return !first;
    this.from = { ...this.span(box, zoom), zoom };
    return true;
  }

  /** The picture as two fingers have it now (`past`: as `settled` takes it); null while fewer are down. */
  move(id: number, at: { clientX: number; clientY: number }, box: Box, zoom: Zoom, past = 0): Zoom | null {
    if (!this.at.has(id)) return null;
    this.at.set(id, { clientX: at.clientX, clientY: at.clientY });
    if (this.at.size !== 2 || !this.from) return null;
    const now = this.span(box, zoom);
    return zoomed(this.from.zoom, now.spread / this.from.spread, this.from.mid, now.mid, past);
  }

  /** A finger is up, or was taken away. */
  up(id: number): void {
    this.at.delete(id);
  }

  /** The middle between the two, as a share of the picture's place, and how far apart they are on the screen. */
  private span(box: Box, zoom: Zoom): { mid: Spot; spread: number } {
    const [a, b] = [...this.at.values()] as [{ clientX: number; clientY: number }, { clientX: number; clientY: number }];
    return { mid: spotIn({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }, box, zoom), spread: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) };
  }
}

/**
 * Moves and turns of the wheel wait for the next drawing of the page, the newest move alone and the turns summed; a
 * press, a key or text goes at once, after what waited, so the page hears them in the order they were made.
 */
export class Burst {
  private move: ViewInput | null = null;
  private wheel: Extract<ViewInput, { k: 'wheel' }> | null = null;

  /** What goes now. Something waits after it when `waits`. */
  push(ev: ViewInput): ViewInput[] {
    if (ev.k === 'move') { this.move = ev; return []; }
    if (ev.k === 'wheel') {
      this.wheel = this.wheel ? { ...ev, dx: turn(this.wheel.dx + ev.dx), dy: turn(this.wheel.dy + ev.dy) } : ev;
      return [];
    }
    return [...this.flush(), ev];
  }

  get waits(): boolean { return this.move !== null || this.wheel !== null; }

  /** What waited, the move first: the wheel turns where the pointer is. */
  flush(): ViewInput[] {
    const out = [this.move, this.wheel].filter((x): x is ViewInput => x !== null);
    this.move = this.wheel = null;
    return out;
  }
}
