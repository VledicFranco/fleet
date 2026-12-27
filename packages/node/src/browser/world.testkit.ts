// A stand-in browser behind port.ts, and the sessions around it, for the tests of browsers.ts: tabs that remember what
// was done in them, a file in the session's folder that says a browser runs, and what the node told of it all.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionBrowser, SessionInfo, ViewState } from '@fleet/protocol';
import { SessionBrowsers } from './browsers.ts';
import type { Frame, Tab, TabEvents } from './port.ts';
import { bindName, registryDir, socketsDir } from './registry.ts';

export interface FakeTab extends Tab {
  at: string;
  named: string;
  holds: string;
  /** What was done in it, in order. */
  did: string[];
  /** While it is pictured: gives one picture. */
  shows: ((f: Frame) => void) | null;
  casts: number;
}

/** Keys the stand-in browser has a name for, as Playwright has for those of a US keyboard. */
const KEYS = /^([ -~]|[A-Z][A-Za-z0-9]+)$/;

export function tab(at: string, named = 'a page', holds = '- heading "hello"'): FakeTab {
  const t: FakeTab = {
    at, named, holds, did: [], shows: null, casts: 0,
    url: () => t.at,
    title: async () => t.named,
    text: async () => t.holds,
    size: async () => ({ width: 1000, height: 500 }),
    cast: async (_max, onFrame) => { t.casts++; t.shows = onFrame; return async () => { t.shows = null; }; },
    mouse: async (k, x, y, button) => { t.did.push(`${k} ${x},${y} ${button}`); },
    wheel: async (dx, dy) => { t.did.push(`wheel ${dx},${dy}`); },
    key: async (down, key) => { if (!KEYS.test(key)) throw new Error(`Unknown key: "${key}"`); t.did.push(`${down ? 'down' : 'up'} ${key}`); },
    insert: async (text) => { t.did.push(`text ${text}`); },
    go: async (to) => { t.did.push(`go ${to}`); },
  };
  return t;
}

export const jpeg = (n = 4): Uint8Array => new Uint8Array(n).fill(7);
/** Lets what was started without a wait come to its end. */
export const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r)); };

/** `viewEveryMs`: the least time between two pictures; none unless a test asks, so that each picture is sent as it comes. */
export function world(o: { viewEveryMs?: number; now?: () => number } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-browsers-'));
  const sessions: Array<{ info: SessionInfo; running: boolean }> = [];
  const browsers = new Map<string, { tabs: FakeTab[]; on: TabEvents; closed: boolean; ended: number }>();
  const states: ViewState[] = [], frames: Uint8Array[] = [], told: Array<[string, SessionInfo['browsing']]> = [];
  const link = { waiting: 0, up: true };
  let attaches = 0;
  const b = new SessionBrowsers({
    dataDir, viewEveryMs: o.viewEveryMs ?? 0, ...(o.now ? { now: o.now } : {}),
    attachBrowser: async (found, on) => {
      attaches++;
      const br = [...browsers.entries()].find(([id]) => found.endpoint.includes(id));
      if (!br) throw new Error('no such pipe');
      br[1].on = on;
      return { tabs: () => [...br[1].tabs], close: async () => { br[1].closed = true; }, end: async () => { br[1].ended++; } };
    },
  }, {
    sessions: () => sessions,
    browsing: (id, browsing) => { told.push([id, browsing]); const s = sessions.find((x) => x.info.id === id); if (s) s.info = { ...s.info, browsing }; },
    send: (m) => states.push(m),
    link: () => (link.up ? { sendBinary: (f) => frames.push(f), buffered: () => link.waiting } : null),
  });
  return {
    b, dataDir, sessions, states, frames, told, link,
    attaches: () => attaches,
    /** A session of this node, running, with that browser. */
    session(id: string, browser: SessionBrowser | null = { profile: null }, role: SessionInfo['role'] = 'worker') {
      const s = { info: { id, name: `name-${id}`, role, browser } as SessionInfo, running: true };
      sessions.push(s);
      return s;
    },
    info: (id: string) => sessions.find((s) => s.info.id === id)!.info,
    /** That session's browser runs from now on, with these tabs: its file is in its folder, as `@playwright/mcp` writes it. */
    open(id: string, ...tabs: FakeTab[]) {
      const dir = registryDir(dataDir, id);
      fs.mkdirSync(dir, { recursive: true });
      const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\pw-${id}` : path.posix.join(socketsDir(dataDir)!, 'browser', `pw-${id}.sock`);
      fs.writeFileSync(path.join(dir, 'browser@1'), JSON.stringify({ title: bindName(id), endpoint, browser: { browserName: 'chromium' } }));
      const br = { tabs, on: null as unknown as TabEvents, closed: false, ended: 0 };
      browsers.set(id, br);
      return {
        /** `from`: the tab whose page opened it. */
        opens(t: FakeTab, from?: FakeTab) { br.tabs.push(t); br.on.opened(t, from); },
        moves(t: FakeTab, to: string) { t.at = to; br.on.moved(t); },
        closes(t: FakeTab) { br.tabs.splice(br.tabs.indexOf(t), 1); br.on.closed(t); },
        /** The node's link to the browser breaks; the browser runs on. */
        drops() { br.on.gone(); },
        /** The browser ends, and its file with it. */
        ends() { fs.rmSync(dir, { recursive: true, force: true }); browsers.delete(id); br.on.gone(); },
        get closed() { return br.closed; },
        /** How often the node closed the browser itself, for want of use. */
        get ended() { return br.ended; },
      };
    },
    cleanup() { b.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}
