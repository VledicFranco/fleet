// Test support for the desk's tests (cards.test.ts, telling.test.ts): a desk on a real hub and its file, serving, with a clock
// of the test's and a computer that answers at once. Its .testkit.ts name makes it test support: G-FCA refuses a source file
// that imports it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CARD_LOG, type FleetEvent, type HubToBrowser, type NewDecisionCard, type SessionInfo } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { CardDesk } from './index.ts';

export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;
export const asked: NewDecisionCard = {
  what: 'Put the new page online?', why: 'Its tests pass.',
  options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  recommend: 'now', undo: 'One click puts the old page back.',
};
/** What the session's computer answers a note it will not type, as a node does (node session/note.ts): nothing was typed. */
export const boxHolds = (): never => { throw nodeError('words stand in its prompt box'); };

/**
 * A hub on `dir` with one worker, `s1`, on a computer that has reported, and the desk serving there. `note` answers each note
 * of Fleet's it is asked to type (`session.note`); `typed` holds the words of those it typed, or may have, from the moment it
 * is asked (one it refuses, as a node does with nothing typed, leaves); `offered` counts them all; `sent` is what every page was told.
 */
export function desk(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-cards-')), clock = { t: Date.parse('2027-01-01T12:00:00Z') }) {
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 0, heartbeatMs: 60_000, release: null });
  const sent: HubToBrowser[] = [];
  const w = {
    dir, db, hub, clock, typed: [] as string[], sent, offered: 0,
    note: async (): Promise<{ accepted: boolean; queued?: true }> => ({ accepted: true }),
    cards: new CardDesk(hub, { now: () => clock.t, tickMs: 3_600_000 }),
    session: (over: Partial<SessionInfo> = {}) => { const s = { id: 's1', nodeId: 'n1', accountId: 'a1', role: 'worker', name: 'builder', state: 'idle', createdAt: '2027-01-01T00:00:00Z', ...over } as SessionInfo; hub.sessions.set(s.id, s); },
    /** What the session's own computer reports. */
    reports: (kind: string, data: Record<string, unknown>) => hub.event({ kind, actor: 'system', sessionId: 's1', nodeId: 'n1', data }),
    audits: () => db.auditEvents().map((e: FleetEvent) => e.kind.replace('audit.', '')).reverse(),
    events: (kind: string) => db.recentEvents(200).filter((e: FleetEvent) => e.kind === kind),
    /** What every open page was told of the cards, card by card. */
    told: () => sent.flatMap((m) => (m.t === 'card' ? [m.card] : [])),
    close: () => {
      // All it logged of a card is what @fleet/protocol names (CARD_LOG), which the page has words for (web kit/events.ts).
      const unnamed = db.recentEvents(100_000).map((e: FleetEvent) => e.kind).filter((k: string) => /^(?:audit\.)?card\./.test(k) && !CARD_LOG.includes(k));
      w.cards.standby(); hub.closeAll(); db.close();
      assert.deepEqual(unnamed, [], 'logged of a decision card, and not in CARD_LOG');
    },
    done: () => { w.close(); fs.rmSync(dir, { recursive: true, force: true }); },
    /** The hub is gone, without a word; the next one starts on the same file. */
    restart: () => { w.close(); return desk(dir, clock); },
  };
  // What the pages are sent: the relay's own broadcast, to no socket.
  const relay = hub['relay'] as unknown as { broadcast(m: HubToBrowser): void };
  relay.broadcast = (m) => { sent.push(m); };
  // The wire only: the hub's own rules stay.
  hub['links'].rpc = (async (_node: string, method: string, p: { text: string }) => {
    if (method !== 'session.note') throw new HttpError(400, `the stand-in computer does not answer ${method}`, true);
    w.offered++;
    w.typed.push(p.text);
    try { return await w.note(); } catch (e) {
      if (e instanceof HttpError && e.unsent) w.typed.splice(w.typed.lastIndexOf(p.text), 1);
      throw e;
    }
  }) as never;
  hub.reported.add('n1');
  w.session();
  w.cards.serve();
  return w;
}
export const refused = (f: () => unknown): [number, string] => {
  try { f(); } catch (e) { assert.ok(e instanceof HttpError, String(e)); return [e.status, e.message]; }
  throw new assert.AssertionError({ message: 'it was not refused' });
};
export const other = (o: Partial<NewDecisionCard>) => ({ ...asked, ...o });
