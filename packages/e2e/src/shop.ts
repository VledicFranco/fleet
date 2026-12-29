// A Fleet with one worker, «shop», whose browser is open at a page of its own, and what a spec says of that browser on top of what the hub says.
import type { Page } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from './harness.ts';

export interface Shop { fleet: Fleet; s: SessionInfo; stop(): Promise<void> }

/** The page a session's browser is sent to. */
export async function openSite(): Promise<{ at: string; close(): void }> {
  const site = http.createServer((_q, a) => { a.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>The shop</title><body style="background:#1478dc"><h1>Open today</h1>'); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  return { at: `http://127.0.0.1:${(site.address() as AddressInfo).port}/`, close: () => { site.close(); site.closeAllConnections(); } };
}

export async function openShop(): Promise<Shop> {
  const { at, close } = await openSite();
  let fleet: Fleet | undefined;
  try {
    fleet = await Fleet.start({ nodes: ['alpha'] });
    await fleet.loggedInAccount('alpha', 'main');
    const { id } = await fleet.readyWorker('alpha', 'shop');
    await fleet.typeLine(id, `browse ${at}`);
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && x.state === 'idle' && !!x.browsing && !!x.lastMessage?.startsWith('Opened')), 60_000, 'its browser is open');
    const its = fleet;
    return { fleet: its, s: await its.session('shop'), stop: async () => { await its.stop(); close(); } };
  } catch (e) { await fleet?.stop(); close(); throw e; }
}

/** What the page hears of a session is what the hub says and `say` on top: its browser gone and back in a moment, which no real one does when a test asks. `sent`: what the page says to the hub. */
export async function hears(page: Page, sent: string[] = []): Promise<(of: SessionInfo, more: Partial<SessionInfo>) => void> {
  const over = new Map<string, Partial<SessionInfo>>(), as = (x: SessionInfo) => ({ ...x, ...over.get(x.id) });
  let send!: (m: string) => void;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    send = (m) => ws.send(m);
    ws.onMessage((m) => { sent.push(String(m)); hub.send(m); });
    hub.onMessage((m) => {
      if (typeof m !== 'string') { ws.send(m); return; }
      const said = JSON.parse(m) as { session?: SessionInfo; sessions?: SessionInfo[] };
      if (said.session) said.session = as(said.session);
      if (said.sessions) said.sessions = said.sessions.map(as);
      ws.send(JSON.stringify(said));
    });
  });
  return (of, more) => { over.set(of.id, more); send(JSON.stringify({ t: 'session', session: as(of) })); };
}
export const gone = { browsing: null }, there = { browsing: { site: 'shop.example', held: false } };
export const PHONE = { reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const;
