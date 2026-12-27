// Test support for the tests of who tells Lysica that her tasks ended (told.test.ts): the runner and the teller on a real hub and its file, with a
// clock of the test's, workers that end their turns as a test says, and her session on a computer that types a note as she then takes and answers it.
// Its .testkit.ts name makes it test support: G-FCA refuses a source file that imports it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { Hub } from '../fleet/index.ts';
import { HerNotes } from '../notes/index.ts';
import { Db } from '../store/index.ts';
import { TaskRunner, TaskTeller } from './index.ts';

export const SECOND = 1000;
export const MIN = 60 * SECOND;

/** `note` is what becomes of each note her computer is asked to type (as written: she takes it, and says `Said.`); `notes` holds the words of each. */
export function world(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-told-')), clock = { t: Date.parse('2027-01-01T12:00:00Z') }) {
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 60_000, heartbeatMs: 60_000, release: null });
  const now = () => clock.t, iso = () => new Date(clock.t).toISOString();
  const queue = new HerNotes(hub, { now });
  /** What the check of each task's file finds, by its worker. */
  const found = new Map<string, boolean>();
  let folders = db.tasks.list({ limit: 200 }).length;
  const w = {
    dir, db, hub, clock, queue, notes: [] as string[],
    runner: new TaskRunner(hub, db.tasks, { now, tickMs: 3_600_000, log: () => {} }),
    teller: new TaskTeller(hub, queue, { now, tickMs: 3_600_000 }),
    note: async (text: string): Promise<{ accepted: boolean }> => { w.takes(text); w.ends(); return { accepted: true }; },
    log: (kind: string, sessionId: string, data: Record<string, unknown> = {}) => hub.event({ kind, actor: 'system', sessionId, nodeId: 'n1', at: iso(), data }),
    session: (over: Partial<SessionInfo> = {}) => {
      const s = { id: 'her', nodeId: 'n1', accountId: 'a1', role: 'supervisor', name: 'Lysica', state: 'idle', stateAt: iso(), createdAt: '2027-01-01T00:00:00Z', updatedAt: iso(), cwd: '/her', ...over } as SessionInfo;
      hub.sessions.set(s.id, s);
      return s;
    },
    takes: (prompt: string, id = 'her') => { const e = w.log('hook.UserPromptSubmit', id, { prompt }); w.session({ id, state: 'busy' }); return e.id; },
    ends: (kind = 'hook.Stop', id = 'her', lastMessage = 'Said.') => { const e = w.log(kind, id, { lastMessage }); w.session({ id }); return e.id; },
    /** A task at work, as filed: its worker runs. */
    begins: async (over: Record<string, unknown> = {}, by = 'supervisor'): Promise<TaskInfo> => {
      const { task } = await w.runner.create({ objective: 'o', output: 'f', nodeId: 'n1', cwd: `/w/${++folders}`, done: { kind: 'file', path: 'f' }, maxAttempts: 1, ...over }, by);
      await w.runner.tick();
      return db.tasks.get(task.id)!;
    },
    /** Its worker stops, and the check finds its file, or not. */
    finishes: async (t: TaskInfo, solved = true): Promise<TaskInfo> => {
      found.set(t.sessionId!, solved);
      w.log('hook.Stop', t.sessionId!, { lastMessage: 'done' });
      for (let i = 0; i < 20 && !db.tasks.get(t.id)!.finishedAt; i++) await new Promise((r) => setTimeout(r, 0));
      return db.tasks.get(t.id)!;
    },
    ended: async (solved = true, over: Record<string, unknown> = {}) => w.finishes(await w.begins(over), solved),
    toldIn: (...ids: number[]) => ids.map((id) => db.tasks.get(id)!.toldIn),
    /** So much time goes by, with a look every five seconds, as the hub's own timer has it. */
    pass: async (ms: number) => { for (const end = clock.t + ms; clock.t < end;) { clock.t = Math.min(end, clock.t + 5 * SECOND); await w.teller.tick(); } },
    events: (kind: string) => db.recentEvents(500).filter((e) => e.kind === kind),
    closed: false,
    close: () => { if (w.closed) return; w.closed = true; w.teller.standby(); w.runner.stop(); hub.closeAll(); db.close(); },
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
  hub['links'].rpc = (async (_node: string, method: string, p: { text: string; sessionId: string; cwd: string; name: string }) => {
    switch (method) {
      case 'session.note': w.notes.push(p.text); return w.note(p.text);
      case 'workdirs.resolve': return { cwd: p.cwd };
      case 'session.spawn': return w.session({ id: `w-${p.name}`, role: 'worker', name: p.name, cwd: p.cwd, grant: 'observe', state: 'busy' });
      case 'session.check': return { exists: found.get(p.sessionId), bytes: 1, contains: found.get(p.sessionId), fresh: true, refused: null };
      case 'session.kill': w.session({ ...hub.sessions.get(p.sessionId)!, state: 'exited' }); return { ok: true };
      default: throw new HttpError(400, `the stand-in computer does not answer ${method}`, true);
    }
  }) as never;
  hub.nodes.set('n1', { id: 'n1', name: 'n1', online: true } as NodeInfo);
  hub.accounts.set('a1', { id: 'a1', nodeId: 'n1', name: 'a1', status: 'ready' } as AccountInfo);
  hub.reported.add('n1');
  w.session();
  w.runner.start();
  w.teller.serve();
  return w;
}
export type World = ReturnType<typeof world>;
