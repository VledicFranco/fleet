// The real browser behind port.ts: Playwright's own client, the copy `@playwright/mcp` brings (a client and the server
// in the session's MCP must be one version), connected to the pipe the session's browser answers on. Typed here by the
// handful of methods used. Closing this client ends nothing of the session's.
import { createRequire } from 'node:module';
import type { Attach, Attached, Frame, Tab, TabEvents } from './port.ts';

interface PwFrame { parentFrame(): PwFrame | null }
interface PwPage {
  url(): string;
  title(): Promise<string>;
  isClosed(): boolean;
  opener(): Promise<PwPage | null>;
  ariaSnapshot(o?: { timeout?: number }): Promise<string>;
  viewportSize(): { width: number; height: number } | null;
  evaluate(expression: string): Promise<unknown>;
  on(event: 'framenavigated', fn: (frame: PwFrame) => void): void;
  on(event: 'close', fn: () => void): void;
  screencast: {
    start(o: { onFrame(f: { data: Uint8Array; viewportWidth: number; viewportHeight: number }): void; size: { width: number; height: number } }): Promise<unknown>;
    stop(): Promise<void>;
  };
  mouse: { move(x: number, y: number): Promise<void>; down(o: { button: string }): Promise<void>; up(o: { button: string }): Promise<void>; wheel(dx: number, dy: number): Promise<void> };
  keyboard: { down(key: string): Promise<void>; up(key: string): Promise<void>; insertText(text: string): Promise<void> };
  goBack(o?: { timeout?: number }): Promise<unknown>;
  goForward(o?: { timeout?: number }): Promise<unknown>;
  reload(o?: { timeout?: number }): Promise<unknown>;
}
interface PwContext { pages(): PwPage[]; on(event: 'page', fn: (page: PwPage) => void): void; close(): Promise<void> }
interface PwBrowser { contexts(): PwContext[]; on(event: 'disconnected', fn: () => void): void; close(): Promise<void> }
type PwTypes = Record<'chromium' | 'firefox' | 'webkit', { connect(endpoint: string, o?: { timeout?: number }): Promise<PwBrowser> }>;

let pw: PwTypes | null = null;
/** `playwright-core` as `@playwright/mcp` resolves it: its own dependency, whatever else is installed beside it. */
function playwright(): PwTypes {
  pw ??= createRequire(import.meta.resolve('@playwright/mcp/package.json'))('playwright-core') as PwTypes;
  return pw;
}

/** How long one look at a page may take: a page that hangs must not hold the node. */
const LOOK_MS = 10_000;

function tabOf(page: PwPage): Tab {
  return {
    url: () => page.url(),
    title: () => page.title(),
    // The page's own snapshot, of its main frame whatever it holds: a locator would refuse a page with two bodies, in words that quote it.
    text: () => page.ariaSnapshot({ timeout: LOOK_MS }),
    async size() {
      const v = page.viewportSize() ?? await page.evaluate('({ width: innerWidth, height: innerHeight })') as { width?: unknown; height?: unknown } | null;
      const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 65535;
      if (!v || !ok(v.width) || !ok(v.height)) throw new Error('the page does not say its size');
      return { width: v.width, height: v.height };
    },
    async cast(max, onFrame) {
      await page.screencast.start({ size: max, onFrame: (f) => { onFrame({ jpeg: f.data, width: f.viewportWidth, height: f.viewportHeight } satisfies Frame); } });
      return () => page.screencast.stop();
    },
    async mouse(k, x, y, button) {
      await page.mouse.move(x, y);
      if (k === 'down') await page.mouse.down({ button }); else if (k === 'up') await page.mouse.up({ button });
    },
    wheel: (dx, dy) => page.mouse.wheel(dx, dy),
    key: (down, key) => (down ? page.keyboard.down(key) : page.keyboard.up(key)),
    insert: (text) => page.keyboard.insertText(text),
    async go(to) { await (to === 'back' ? page.goBack({ timeout: LOOK_MS }) : to === 'forward' ? page.goForward({ timeout: LOOK_MS }) : page.reload({ timeout: LOOK_MS })); },
  };
}

export const attachPlaywright: Attach = async (found, on: TabEvents): Promise<Attached> => {
  const browser = await playwright()[found.kind].connect(found.endpoint, { timeout: LOOK_MS });
  const tabs = new Map<PwPage, Tab>(), contexts = new Set<PwContext>();
  /** A page seen for the first time is followed from then on. */
  const seen = (page: PwPage, opened: boolean): Tab => {
    let tab = tabs.get(page);
    if (tab) return tab;
    tab = tabOf(page);
    const t = tab;
    tabs.set(page, t);
    page.on('framenavigated', (f) => { if (!f.parentFrame()) on.moved(t); });
    page.on('close', () => { tabs.delete(page); on.closed(t); });
    // Who opened it is asked of the browser: until that is known, a hold does not follow it.
    if (opened) void page.opener().catch(() => null).then((o) => { if (tabs.get(page) === t) on.opened(t, o ? tabs.get(o) : undefined); });
    return t;
  };
  const open = (): Tab[] => browser.contexts().flatMap((c) => {
    if (!contexts.has(c)) { contexts.add(c); c.on('page', (p) => { seen(p, true); }); }
    return c.pages().filter((p) => !p.isClosed()).map((p) => seen(p, false));
  });
  browser.on('disconnected', () => on.gone());
  open();
  // Closing the context its server works in is what that server's own idle timer does: the server then ends the browser, and starts one at its next tool call.
  return { tabs: open, close: () => browser.close(), end: async () => { await Promise.all(browser.contexts().map((c) => c.close())); } };
};
