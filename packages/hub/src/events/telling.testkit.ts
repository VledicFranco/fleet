// Test support for the tests of who tells Lysica that outside events wait (telling.test.ts): a teller on a real hub and its
// file, with a clock of the test's, and her session on a computer that types a note as she then takes and answers it. Its
// .testkit.ts name makes it test support: G-FCA refuses a source file that imports it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { EventTeller } from './index.ts';

export const SECOND = 1000;
export const MIN = 60 * SECOND;
/** What her computer answers a note it will not type, as a node does (node session/note.ts): nothing was typed. */
export const boxHolds = (): never => { throw nodeError('words stand in its prompt box'); };

/**
 * A hub on `dir` that serves, with Lysica idle as `her` on a computer that has reported. `note` is what becomes of each note
 * that computer is asked to type (as written: she takes it, and her turn on it ends); `notes` holds the words of each it was asked to.
 */
export function world(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-telling-')), clock = { t: Date.parse('2027-01-01T12:00:00Z') }) {
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 60_000, heartbeatMs: 60_000, release: null });
  let keys = db.outside.list({ state: 'waiting', limit: 1000 }).length;
  const w = {
    dir, db, hub, clock, notes: [] as string[],
    note: async (text: string): Promise<{ accepted: boolean; queued?: true }> => { w.takes(text); w.ends(); return { accepted: true }; },
    teller: new EventTeller(hub, { now: () => clock.t, tickMs: 3_600_000 }),
    /** Her session as its computer reports it, `her` unless `over` names another. */
    session: (over: Partial<SessionInfo> = {}) => {
      const s = { id: 'her', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', stateAt: new Date(clock.t).toISOString(), createdAt: '2027-01-01T00:00:00Z', ...over } as SessionInfo;
      hub.sessions.set(s.id, s);
    },
    /** She takes a prompt: her computer reports the hook and her state. */
    takes: (prompt: string, id = 'her') => { hub.event({ kind: 'hook.UserPromptSubmit', actor: 'system', sessionId: id, nodeId: 'n1', data: { prompt } }); w.session({ id, state: 'busy' }); },
    /** Her turn is over: answered, or broken off (`hook.StopFailure`). */
    ends: (kind = 'hook.Stop', id = 'her') => { hub.event({ kind, actor: 'system', sessionId: id, nodeId: 'n1', data: {} }); w.session({ id }); },
    /** An outside event arrives now, and waits. */
    event: (source = 'webhook.ci', over: { kind?: string; key?: string; summary?: string; domain?: string; payload?: string } = {}) =>
      db.outside.add({ source, key: `k${++keys}`, kind: 'event', at: new Date(clock.t).toISOString(), receivedAt: new Date(clock.t).toISOString(), summary: '', payload: null, payloadBytes: 0, ...over })!,
    settle: (id: number) => db.outside.decide(id, { state: 'noted', by: 'supervisor', at: new Date(clock.t).toISOString() }),
    /** So much time goes by, with a look every five seconds, as the hub's own timer has it. */
    pass: async (ms: number) => { for (const end = clock.t + ms; clock.t < end;) { clock.t = Math.min(end, clock.t + 5 * SECOND); await w.teller.tick(); } },
    events: (kind: string) => db.recentEvents(200).filter((e: FleetEvent) => e.kind === kind).map((e: FleetEvent) => e.data),
    closed: false,
    close: () => { if (w.closed) return; w.closed = true; w.teller.standby(); hub.closeAll(); db.close(); },
    done: () => { w.close(); fs.rmSync(dir, { recursive: true, force: true }); },
    /** The hub is gone, without a word; the next one starts on the same file, and her computer reports to it. */
    restart: () => { w.close(); return world(dir, clock); },
  };
  // The wire only: the hub's own rules stay.
  hub['links'].rpc = (async (_node: string, method: string, p: { text: string }) => {
    if (method !== 'session.note') throw new HttpError(400, `the stand-in computer does not answer ${method}`, true);
    w.notes.push(p.text);
    return w.note(p.text);
  }) as never;
  hub.reported.add('n1');
  w.session();
  w.teller.serve();
  return w;
}
export type World = ReturnType<typeof world>;
