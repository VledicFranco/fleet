// The task routes (RFC 002 A-4): file a task (owner or Lysica), list and read tasks, cancel one, and the owner's word
// on a task whose check is the owner (owner only). Who filed or changed a task is decided by the credential; every
// write is audited, and Lysica's pass the provenance gate.
import type { TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { ROUTINE_KEY } from '../rules/index.ts';
import type { TaskRunner } from '../tasks/index.ts';
import { Answers } from './answers.ts';
import { limitParam, shadowGate, supervisorsWords } from './common.ts';
import type { Router } from './router.ts';

function need(t: TaskRunner | null): TaskRunner {
  if (!t) throw new HttpError(503, 'tasks are not running on this hub');
  return t;
}

function idOf(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'a task id is a whole number');
  return n;
}

export function taskRoutes(r: Router, hub: Hub, tasks: TaskRunner | null): void {
  const answers = new Answers(hub);
  const read = (raw: string) => {
    const t = need(tasks).store.get(idOf(raw));
    if (!t) throw new HttpError(404, `there is no task ${raw}`);
    return t;
  };
  /** Its session's domain while Fleet has that session, else the one the owner's file gives its folder: worked out for who reads it, never kept. */
  const inDomain = (t: TaskInfo): TaskInfo => ({ ...t, domain: (t.sessionId ? hub.sessions.get(t.sessionId)?.domain : undefined) ?? hub.domains.ofFolder(t.nodeId, t.cwd) });
  r.route('POST', '/api/tasks', async (c) => {
    const runner = need(tasks);
    const known = typeof c.body.key === 'string' ? runner.store.byKey(c.body.key.trim()) : null;
    if (known) return { task: known, existing: true };
    if (typeof c.body.key === 'string' && c.body.key.trim().startsWith(ROUTINE_KEY)) throw new HttpError(400, `a key that begins with ${ROUTINE_KEY} is Fleet's own, for a routine's run`); // nobody would be told of its end
    // The gate sees a supervisor's filing before it lands, as it sees a spawn before the node is asked.
    if (c.actor === 'supervisor') shadowGate(hub, c, 'task', { sessionId: null, nodeId: typeof c.body.nodeId === 'string' ? c.body.nodeId : null });
    // A filing is a start in the supervisor's budget (V-4), and holds a worker's place until its worker runs; taken back
    // if the task is refused or turns out to be one already filed.
    const spent = hub.budget.start(c.actor, 'task');
    let out;
    try { out = await runner.create(c.body, c.actor, supervisorsWords(hub, c)); } catch (e) { spent?.refused(); throw e; }
    if (out.existing) { spent?.refused(); return out; }
    spent?.done();
    hub.audit(c.actor, 'task', { nodeId: out.task.nodeId }, { task: out.task.id, cwd: out.task.cwd, done: out.task.done.kind });
    return out;
  });

  // `unseen`: those whose end the owner has yet to see (A-25), by the last reply of hers they saw; with `active`, both.
  r.route('GET', '/api/tasks', (c) => ({
    tasks: need(tasks).store.list({ active: c.url.searchParams.get('active') === '1', unseen: c.url.searchParams.get('unseen') === '1' ? hub.db.ownerSaw() : undefined, limit: limitParam(c, 50) }).map(inDomain),
  }));

  r.route('GET', '/api/tasks/:id', (c) => inDomain(read(c.params[0])));

  r.route('POST', '/api/tasks/:id/cancel', (c) => {
    const runner = need(tasks);
    const before = runner.store.get(idOf(c.params[0]));
    if (c.actor === 'supervisor' && before) shadowGate(hub, c, 'task.cancel', { sessionId: before.sessionId, nodeId: before.nodeId });
    const t = runner.cancel(idOf(c.params[0]), c.actor);
    hub.audit(c.actor, 'task.cancel', { sessionId: t.sessionId, nodeId: t.nodeId }, { task: t.id });
    return t;
  });

  r.route('POST', '/api/tasks/:id/confirm', (c) => answers.once(c, () => {
    if (typeof c.body.ok !== 'boolean') throw new HttpError(400, 'ok must be true or false');
    const t = need(tasks).confirm(idOf(c.params[0]), c.body.ok);
    hub.audit(c.actor, 'task.confirm', { sessionId: t.sessionId, nodeId: t.nodeId }, { task: t.id, ok: c.body.ok });
    return t;
  }, () => read(c.params[0])), true);
}
