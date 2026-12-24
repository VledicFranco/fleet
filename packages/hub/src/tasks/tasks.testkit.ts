// What the task runner's tests share: a hub that is only what the runner asks of one, with a computer whose answers a
// test decides, and the brief of a task.
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { Actor, FleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { TaskStore } from '../store/index.ts';
import { TaskRunner } from './index.ts';

/** `ms`: how long the hub waits for its answer, where it says so. */
type Call = { method: string; params: Record<string, unknown>; ms?: number };

/** A hub with one computer and one ready account; `check` answers the done-check, `spawnFails` fails spawns, `refuses` is the node's refusal of one, `says` the one in its last reading, `lost` what a lost link gives, `unprompted` its refusal of a prompt, the error a submit fails with, or why nothing says that one it typed was sent (`reason`); `slowSubmit` holds a submit's answer, or a note's; `took` gives the nth note's, or fails it; `stops` says how the nth stop asked of it goes: it fails with this error, is answered yes while the session runs on (`runs`), is answered once a promise says how, or ends it (null, and without `stops`). */
export function world(o: { check?: (n: number) => unknown; spawnFails?: boolean; refuses?: () => string | null; says?: () => string | null; lost?: () => HttpError | null; unprompted?: () => string | HttpError | { reason: string } | null; slowSubmit?: () => Promise<void> | null; took?: (n: number) => unknown; slowSpawn?: Promise<void>; stops?: (n: number) => Error | 'runs' | null | Promise<Error | 'runs' | null>; full?: string[]; pick?: string | null; budget?: { full: boolean; holds: string[] } } = {}) {
  let clock = Date.UTC(2026, 11, 14, 10, 0);
  const calls: Call[] = [];
  const events: FleetEvent[] = [];
  const sessions = new Map<string, SessionInfo>();
  const reported = new Set(['n1']);
  /** The sessions its computer lists and the hub cannot read. */
  const unread = new Set<string>();
  const nodes = new Map([['n1', { id: 'n1', name: 'laptop', online: true }]]);
  let spawned = 0;
  let checks = 0;
  let stops = 0;
  let notes = 0;
  const settings = new Map<string, string>();
  const humans = new Set<string>();
  const suggestions: Array<{ id: number; sessionId: string; text: string; status: string; integrity?: string }> = [];
  const bus = new EventEmitter();
  const hub = {
    bus, sessions, nodes, reported, unread: { running: () => [...unread].map((id) => ({ id })), has: (id: string) => unread.has(id), told: (id: string) => (unread.has(id) ? { id } : undefined) }, telling: new Map(),
    humanIsActive: (id: string) => humans.has(id),
    db: {
      setting: (k: string) => settings.get(k) ?? null,
      addSuggestion: (sessionId: string, text: string, integrity?: string) => { const x = { id: suggestions.length + 1, sessionId, text, status: 'pending', integrity }; suggestions.push(x); return x; },
      suggestion: (id: number) => suggestions.find((x) => x.id === id) ?? null,
      withdrawSuggestion: (id: number) => { const x = suggestions.find((y) => y.id === id && (y.status === 'pending' || y.status === 'sending')); if (x) x.status = 'dismissed'; return x ?? null; },
      resolveSuggestion: (id: number, status: string) => { const x = suggestions.find((y) => y.id === id && y.status === (status === 'accepted' ? 'sending' : 'pending')); if (x) x.status = status; return x ?? null; },
    },
    suggestionChanged: () => {},
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', status: 'ready' }], ['a2', { id: 'a2', nodeId: 'n1', status: 'ready' }]]),
    pickAccount: () => (o.pick === null ? null : { id: o.pick ?? 'a1' }),
    fullAccounts: () => new Set(o.full ?? []),
    resources: { refuses: () => o.says?.() ?? null },
    // The supervisor's budget (V-4): `full` refuses her tasks' workers; each one let through is recorded by spawn id.
    budget: { taskWorker: (t: { createdBy: string }) => {
      if (!o.budget || t.createdBy !== 'supervisor') return null;
      if (o.budget.full) throw new HttpError(429, 'the supervisor\'s budget is spent');
      const spawnId = `sp-${o.budget.holds.length + 1}`;
      o.budget.holds.push(spawnId);
      return spawnId;
    }, started: (s: { id: string }) => o.budget?.holds.push(`started ${s.id}`), unsure: (id: string) => o.budget?.holds.push(`unsure ${id}`), notStarted: (id: string) => o.budget?.holds.push(`not ${id}`) },
    event: (e: FleetEvent) => { events.push(e); return e; },
    audit: (actor: Actor, action: string, refs: object, data: Record<string, unknown> = {}) => { events.push({ kind: `audit.${action}`, actor, ...refs, data } as unknown as FleetEvent); },
    rpc: async (_node: string, method: string, params: Record<string, unknown>, ms?: number) => {
      calls.push({ method, params, ...(ms === undefined ? {} : { ms }) });
      if (method === 'session.spawn') {
        if (o.spawnFails) throw new Error('node said no');
        const refused = o.refuses?.();
        if (refused) throw nodeError(refused);
        const lost = o.lost?.();
        if (lost) throw lost;
        if (o.slowSpawn && spawned >= 1) await o.slowSpawn;
        const s = { id: `w${++spawned}`, nodeId: 'n1', name: params.name, cwd: params.cwd, role: 'worker', grant: params.grant, state: 'busy' } as SessionInfo;
        sessions.set(s.id, s);
        return s;
      }
      if (method === 'workdirs.resolve') return { cwd: String(params.cwd).replace(/\/\.\//g, '/').replace(/\/+$/, '') };
      if (method === 'session.check') { const a = o.check?.(++checks); if (a instanceof Error) throw a; return a; }
      if (method === 'session.submit') { await o.slowSubmit?.(); const refused = o.unprompted?.(); if (refused instanceof HttpError) throw refused; if (typeof refused === 'string') throw nodeError(refused); if (refused) return { accepted: false, ...refused }; }
      if (method === 'session.kill') {
        const how = await (o.stops?.(++stops) ?? null);
        if (how instanceof Error) throw how;
        const s = sessions.get(String(params.sessionId));
        if (how === null && s) s.state = 'exited';
        return { ok: true };
      }
      if (method === 'session.note') { await o.slowSubmit?.(); const a = o.took?.(++notes); if (a instanceof Error) throw a; if (a) return a; }
      return { accepted: true };
    },
  } as unknown as Hub;
  const db = new DatabaseSync(':memory:');
  const store = new TaskStore(db);
  /** A hub's runner on what the store holds: it listens for Stop hooks; its own timer is an hour away (ticks are driven by hand). */
  const start = (timer: { tickMs?: number } = { tickMs: 3_600_000 }) => { const r = new TaskRunner(hub, store, { now: () => clock, log: () => {}, ...timer }); r.start(); return r; };
  const runner = start();
  /** Files a task while its computer has not reported, so that nothing claims it before the test's next tick. */
  const filed = async (more: Record<string, unknown>) => {
    reported.delete('n1');
    const { task } = await runner.create({ ...brief, ...more }, 'owner');
    await runner.tick();
    reported.add('n1');
    return task;
  };
  const stop = async (sessionId: string) => { bus.emit('event', { kind: 'hook.Stop', sessionId } as FleetEvent); await new Promise((r) => setTimeout(r, 0)); };
  return {
    hub, store, runner, calls, events, sessions, reported, unread, nodes, stop, filed, humans, suggestions, settings,
    /** Leaves its tasks as a release before A-24 would, which knows neither column: they are empty. */
    olderRelease: () => { db.exec('UPDATE tasks SET stop_owed = NULL, owner_wrote = NULL'); },
    /** `dead`'s hub is gone, whatever it was waiting for: the next one's runner. `{}`: on the timer a real one has. */
    nextHub: (dead: TaskRunner, timer?: { tickMs?: number }) => { dead.stop(); return start(timer); },
    advance: (ms: number) => { clock += ms; },
    kinds: () => events.map((e) => e.kind),
  };
}

export const brief = { objective: 'Write the release notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w/app', done: { kind: 'file', path: 'NOTES.md', contains: 'v1.2' } };
