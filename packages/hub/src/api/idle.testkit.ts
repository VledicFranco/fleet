// Test support for the tests of who sees that no worker stands still in vain: the desk on a real hub and its file, with a clock of the
// test's, Lysica's session on a computer that types a note as she then takes and answers it, and workers that stop. Its .testkit.ts name
// makes it test support: G-FCA refuses a source file that imports it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { CardDesk } from '../cards/index.ts';
import { HttpError } from '../errors.ts';
import { Hub } from '../fleet/index.ts';
import { HerNotes } from '../notes/index.ts';
import { idlePorts } from '../rule-ports.ts';
import { Db } from '../store/index.ts';
import { IdleDesk } from '../idle/index.ts';

export const SECOND = 1000;
export const MIN = 60 * SECOND;
export const HOUR = 60 * MIN;

/** `note` is what becomes of each note her computer is asked to type; `notes` holds each one's words, and when. `every`: how far the clock moves between two looks. */
export function world(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-idle-')), clock = { t: Date.parse('2027-01-01T12:00:00Z') }) {
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 60_000, heartbeatMs: 60_000, release: null });
  const now = () => clock.t, iso = () => new Date(clock.t).toISOString();
  const cards = new CardDesk(hub, { now, tickMs: 3_600_000 });
  const notes = new HerNotes(hub, { now });
  const cut = new Set<string>();
  const stopped: string[] = [];
  const port = idlePorts(hub, cards, { holds: (id) => cut.has(id) }, { stoppedByHand: () => () => {} }, now);
  const w = {
    dir, db, hub, clock, cards, cut, stopped, notes: [] as Array<{ text: string; at: number }>,
    note: async (text: string): Promise<{ accepted: boolean }> => { w.takes(text); w.ends(); return { accepted: true }; },
    desk: new IdleDesk(hub, port, notes, { now, tickMs: 3_600_000 }),
    log: (kind: string, sessionId: string, actor: 'human' | 'supervisor' | 'system', data: Record<string, unknown> = {}) => hub.event({ kind, actor, sessionId, nodeId: 'n1', at: iso(), data }),
    session: (over: Partial<SessionInfo> = {}) => {
      const s = { id: 'her', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', grant: 'observe', stateAt: iso(), createdAt: '2027-01-01T00:00:00Z', cwd: '/w', ...over } as SessionInfo;
      hub.sessions.set(s.id, s);
      return s;
    },
    takes: (prompt: string) => { w.log('hook.UserPromptSubmit', 'her', 'system', { prompt }); w.session({ state: 'busy' }); },
    ends: (kind = 'hook.Stop') => { w.log(kind, 'her', 'system'); w.session(); },
    /** A worker of hers had a turn, and stands still now. `over.state`: how. */
    stops: (id: string, over: Partial<SessionInfo> = {}) => {
      w.log('hook.UserPromptSubmit', id, 'system', { prompt: 'x' });
      w.log('hook.Stop', id, 'system', { lastMessage: 'x' });
      return w.session({ id, role: 'worker', name: id, ...over });
    },
    works: (id: string) => { w.session({ ...hub.sessions.get(id)!, state: 'busy', stateAt: iso() }); },
    /** So much time goes by, with a look every five seconds, as the hub's own timer has it. */
    pass: async (ms: number, every = 5 * SECOND) => { for (const end = clock.t + ms; clock.t < end;) { clock.t = Math.min(end, clock.t + every); await w.desk.tick(); } },
    asked: () => cards.open().filter((c) => c.by === 'system'),
    answer: (card: string, option: string) => cards.answer(card, option, 'human'),
    events: (kind: string) => db.recentEvents(500).filter((e) => e.kind === kind).map((e) => e.data),
    task: (sessionId: string) => { hub.db.tasks.bySession = (id) => (id === sessionId ? ({ id: 1 } as TaskInfo) : null); },
    closed: false,
    close: () => { if (w.closed) return; w.closed = true; w.desk.standby(); cards.standby(); hub.closeAll(); db.close(); },
    done: () => { w.close(); fs.rmSync(dir, { recursive: true, force: true }); },
    /** The hub is gone, without a word; the next one starts on the same file, and the same sessions are told to it. */
    restart: () => {
      const sessions = [...hub.sessions.values()];
      w.close();
      const next = world(dir, clock);
      for (const s of sessions) next.hub.sessions.set(s.id, s);
      return next;
    },
  };
  // The wire only: the hub's own rules stay.
  hub['links'].rpc = (async (_node: string, method: string, p: { text: string; sessionId: string }) => {
    if (method === 'session.kill') { stopped.push(p.sessionId); w.session({ ...hub.sessions.get(p.sessionId)!, state: 'exited' }); return { ok: true }; }
    if (method !== 'session.note') throw new HttpError(400, `the stand-in computer does not answer ${method}`, true);
    w.notes.push({ text: p.text, at: clock.t });
    return w.note(p.text);
  }) as never;
  hub.nodes.set('n1', { id: 'n1', name: 'n1', online: true } as NodeInfo);
  hub.reported.add('n1');
  w.session();
  cards.serve();
  w.desk.serve();
  return w;
}
export type World = ReturnType<typeof world>;
/** The hub's open question about it. */
export const cardOf = (w: World, id: string) => w.asked().find((c) => c.what.includes(`«${id}»`))!;
/** Told of so often that the owner is asked: five rounds with no word of theirs. */
export async function spent(w: World, id: string) {
  for (let i = 0; i < 5; i++) { w.stops(id); await w.pass(7 * MIN); }
  w.stops(id);
  await w.pass(2 * MIN);
  assert.ok(cardOf(w, id), 'asked after five rounds');
}
/** A second computer, that can go away. */
export const elsewhere = (w: World) => { w.hub.nodes.set('n2', { id: 'n2', name: 'n2', online: true } as NodeInfo); w.hub.reported.add('n2'); };
/** The owner chose to end it, and it was at work by itself for too long. */
export async function chosenInVain(w: World, id: string) {
  await spent(w, id);
  w.works(id);
  w.answer(cardOf(w, id).id, 'end');
  await w.pass(11 * MIN);
  assert.deepEqual([w.stopped, cardOf(w, id)], [[], undefined]);
}
/** Of each that stands still: whether she is told that they chose its end, and whether that is hers. */
export const chosen = (w: World) => w.desk.list().map((x) => [x.session, x.ownerEnds, x.may.end]);
export const on = (run: (w: World) => Promise<void>) => async () => { const w = world(); try { await run(w); } finally { w.done(); } };
