// What the tests of a session's browser view draw with: a session with a browser, its fleet, a picture, the view on a
// page, what that page said to the hub, and a pointer and a key as React hands them over.
import { mock } from 'node:test';
import { createElement } from 'react';
import type { BrowserToHub, SessionInfo } from '@fleet/protocol';
import { encodeViewFrame } from '@fleet/protocol/browser';
import { wsManager } from '../data/index.ts';
import { useFleet } from '../kit/index.ts';
import { answered, hubSocket, wait, type Drawn } from '../page.testkit.ts';
import { BrowserView } from './index.ts';

export const HOLD = '/api/sessions/s1/browser/hold';
export const session = (more: object = {}) => ({ id: 's1', name: 'shop', nodeId: 'n1', role: 'worker', state: 'busy', cwd: '/w/shop', createdAt: '2026-01-01T00:00:00Z', browser: { profile: null }, ...more }) as unknown as SessionInfo;
export const BROWSING = { browsing: { site: 'example.com', held: false } };
export const fleetOf = (s: SessionInfo, online = true) => ({ nodes: [{ id: 'n1', name: 'laptop', online, roots: [] }], sessions: [s] });
export const picture = (seq: number) => encodeViewFrame({ sessionId: 's1', seq, width: 1280, height: 800, jpeg: new Uint8Array([0xff, 0xd8]) });
/** The view of the session the fleet has now, as its page draws it. */
export function Page() {
  const s = useFleet().sessions.find((x) => x.id === 's1');
  return s ? createElement(BrowserView, { session: s }) : null;
}
/** What the page said to the hub over its socket. */
export function socketOf() {
  const socket = hubSocket(), sent: BrowserToHub[] = [];
  mock.method(wsManager, 'send', (m: BrowserToHub) => { sent.push(m); return true; });
  wsManager.start();
  return { socket, sent, inputs: () => sent.flatMap((m) => (m.t === 'view.input' ? [m.ev] : [])), stop: () => { wsManager.stop(); mock.restoreAll(); } };
}
/** The view has its place on the page: only then is it in sight. */
export const laidOut = (p: Drawn) => p.lay('browser-view', { clientWidth: 800, clientHeight: 500 } as object);
/** «Take over», once it takes a tap: it takes none for a moment after it came (kit/moved.ts). */
export const takeOver = async (p: Drawn) => { await wait(500); await p.tap('view-take-over'); await answered(); };
/** «Hand back», which stands in its place, as well. */
export const handBack = async (p: Drawn) => { await wait(500); await p.tap('view-hand-back'); await answered(); };
const BOX = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 400 }), setPointerCapture: () => undefined };
/** A pointer as the browser tells of it: the first of its kind on the screen (`isPrimary`) unless said otherwise. */
export const pointer = (clientX: number, clientY: number, more: object = {}) => ({ pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, clientX, clientY, currentTarget: BOX, ...more });
export const key = (k: string, more: object = {}) => {
  const e = { key: k, ctrlKey: false, metaKey: false, stopped: 0, prevented: 0, nativeEvent: { key: k }, stopPropagation() { e.stopped++; }, preventDefault() { e.prevented++; }, ...more };
  return e;
};
