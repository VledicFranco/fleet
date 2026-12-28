// What the tests of her conversation share (pane.test.ts, said.test.ts): the page's connection to a hub that says what a test tells it to, her
// session, and her conversation drawn with it.
import type { TestContext } from 'node:test';
import { act, createElement } from 'react';
import { EVENTS_NOTE } from '@fleet/protocol/browser';
import { loadSaved, wsManager } from '../data/index.ts';
import { calls, draw, hub, microphone, newPage, put, wait, type Drawn } from '../page.testkit.ts';
import { LysicaView } from './LysicaView.tsx';
import { recorder } from './talk.ts';

export let socket: Socket;
class Socket {
  static OPEN = 1;
  readyState = 1;
  onopen = () => undefined as void;
  onclose = (_: { code: number }) => undefined as void;
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { socket = this; }
  /** Whether it greeted: what it is asked before that is answered after it, for the hub answers in order. */
  greeted = false;
  send(data: string) { if (this.greeted && (JSON.parse(data) as { t: string }).t === 'ping') queueMicrotask(() => { void says({ t: 'pong' }); }); }
  close() { /* closed */ }
}
put('WebSocket', Socket);
microphone();

export const her = { id: 'l', name: 'Lysica', role: 'supervisor', nodeId: 'n', state: 'idle', createdAt: '2026-01-01T00:00:00Z' };
export const says = (msg: object) => act(async () => { socket.onmessage({ data: JSON.stringify(msg) }); });
/** All a hub greets a page with: its fleet, and then its answer to what the page asked as the connection opened. */
export const fleet = async (events: object[] = []) => {
  await says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true }], accounts: [], sessions: [her], events, suggestions: [], hub: null });
  socket.greeted = true;
  await says({ t: 'pong' });
};
export const stop = (id: number, lastMessage: string) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'hook.Stop', sessionId: 'l', data: { lastMessage } });
/** Her newest answer, as the hub's database has it. */
export const remembers = (id: number, text: string) => hub.set('/api/lysica', () => ({ session: her, gemini: true, retired: [], keeper: { state: 'awake' }, lastReply: { id, at: '', text } }));
/** The page with the hub, and her conversation in it, with nothing said before. As the app draws it (App.tsx): once the hub told what the owner saw elsewhere, or did not answer. */
export const open = async (props: { alone?: boolean; covered?: boolean; behind?: boolean } = {}) => {
  if (!hub.has('/api/sessions/l/events')) hub.set('/api/sessions/l/events', () => ({ events: [] }));
  await loadSaved();
  calls.length = 0;
  wsManager.start(); await act(async () => { socket.onopen(); }); await fleet();
  return draw(createElement(LysicaView, props));
};
/** Her session took these words, by the hub's record of who sent them. */
export const takes = (id: number, prompt: string, sentBy: string) => says({ t: 'event', event: { id, at: '2026-01-01T00:00:00Z', kind: 'hook.UserPromptSubmit', sessionId: 'l', data: { prompt, sentBy } } });
/** Fleet's note that something outside waits: what she answers to it nobody asked for (E-12). */
export const OUTSIDE = `${EVENTS_NOTE.begins}\n1 outside event waits, up to event 7: 1 from webhook.ci.\n${EVENTS_NOTE.ends}`;
export const OFFER = 'Shall I delete the stale branches?\n```ui-choices\nYes\nNo\n```';
/** A press on what stands over her line, once it has stood there long enough to be meant (kit/moved.ts). */
export const press = async (p: Drawn, what: string) => { await wait(500); await p.tap(what); };
/** Before each test: no connection, no microphone, an empty page, and a hub that holds the reply seen last which this browser holds. */
export const fresh = (): void => {
  wsManager.stop(); recorder.cancel(); newPage();
  hub.set('/api/state', () => ({ values: { 'lysica.seen': Number(localStorage.getItem('fleet.lysica.seen')) || undefined } }));
};

/** For a test longer than the time between two blinks of hers: a reader who asked for less motion sees none. */
export const still = (t: TestContext) => {
  const was = matchMedia;
  put('matchMedia', (q: string) => ({ ...was(q), matches: q.includes('reduced-motion') }));
  t.after(() => put('matchMedia', was));
};
