// The seam between Fleet and a running browser (ADR-040): what the node needs of one tab and of the browser it attached
// to, and nothing of Playwright's. `playwright.ts` is the real one; tests hand in a stand-in.
import type { Found } from './registry.ts';

/** One picture of a tab: a JPEG, and the page's own size in CSS pixels. */
export interface Frame { jpeg: Uint8Array; width: number; height: number }

export type MouseButton = 'left' | 'middle' | 'right';

/** One tab of the browser. */
export interface Tab {
  url(): string;
  title(): Promise<string>;
  /** What it holds, as an accessibility tree. What it rejects with may quote the page: never passed on (browsers.ts `look`). */
  text(): Promise<string>;
  /** Its page's size in CSS pixels. */
  size(): Promise<{ width: number; height: number }>;
  /** Pictures of it from now on, each at most `max` wide and high; what this gives stops them. */
  cast(max: { width: number; height: number }, onFrame: (f: Frame) => void): Promise<() => Promise<void>>;
  /** The pointer goes to that place of the page (CSS pixels); `down` and `up` press and release there. */
  mouse(k: 'move' | 'down' | 'up', x: number, y: number, button: MouseButton): Promise<void>;
  wheel(dx: number, dy: number): Promise<void>;
  key(down: boolean, key: string): Promise<void>;
  insert(text: string): Promise<void>;
  go(to: 'back' | 'forward' | 'reload'): Promise<void>;
}

/**
 * What the browser tells by itself. A tab that opened or went to another address is the one in front from then on,
 * unless the owner holds the browser: then the tab they work in stays in front (browsers.ts).
 */
export interface TabEvents {
  /** `opener`: the tab whose page opened it (a link to a new tab, a popup), if one did. */
  opened(tab: Tab, opener?: Tab): void;
  moved(tab: Tab): void;
  closed(tab: Tab): void;
  /** The browser ended, or the link to it broke. */
  gone(): void;
}

/** A browser the node is attached to, beside the session that works in it. */
export interface Attached {
  /** Its open tabs now, the same object for the same tab every time. */
  tabs(): Tab[];
  /** Lets go of it. The browser and its session's tools go on. */
  close(): Promise<void>;
  /** Closes the browser itself, as its own server does one nobody used: its pages and what it was logged in to end; the session's next browser tool opens a new one. */
  end(): Promise<void>;
}

export type Attach = (found: Found, on: TabEvents) => Promise<Attached>;
