// The owner's hand in the picture of a session's browser (W-2 AC-3), pure: where a pointer is as a share of the page,
// which key a press means, what a finger does (a tap is a click, a drag scrolls), and how a burst of moves becomes one
// per drawing of the page.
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
const turn = (v: number): number => Math.min(WHEEL_MAX, Math.max(-WHEEL_MAX, Math.round(v)));

/** A turn of the wheel, in pixels of the watched page: a mouse that counts lines or pages is told in those. */
export function wheelOf(e: { deltaX: number; deltaY: number; deltaMode?: number }, at: { x: number; y: number }): ViewInput {
  const by = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  return { k: 'wheel', ...at, dx: turn(e.deltaX * by), dy: turn(e.deltaY * by) };
}

/** A finger that moved less than this, and was up again within TAP_MS, tapped. */
export const TAP_SLOP = 10, TAP_MS = 600;

/**
 * One finger on the picture: a tap is a click where it went down, a drag scrolls the page under it, as far as the finger
 * went (`scale`: pixels of the watched page per pixel of the picture as drawn). A finger that dragged clicks nothing.
 */
export class Finger {
  private from: { clientX: number; clientY: number; at: number } | null = null;
  private last = { clientX: 0, clientY: 0 };
  private dragged = false;

  down(at: { clientX: number; clientY: number }, now: number): void {
    this.from = { ...at, at: now };
    this.last = { clientX: at.clientX, clientY: at.clientY };
    this.dragged = false;
  }

  move(at: { clientX: number; clientY: number }, box: Box, scale: number): ViewInput | null {
    if (!this.from) return null;
    if (!this.dragged && Math.hypot(at.clientX - this.from.clientX, at.clientY - this.from.clientY) < TAP_SLOP) return null;
    this.dragged = true;
    const dx = (this.last.clientX - at.clientX) * scale, dy = (this.last.clientY - at.clientY) * scale;
    this.last = { clientX: at.clientX, clientY: at.clientY };
    return { k: 'wheel', ...placeOf(this.from, box), dx: turn(dx), dy: turn(dy) };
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
