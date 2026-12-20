// The workstream records (A-21) on the hub's state door (ADR-016), the only place they live: a record per workstream in
// `workstreams`, and each timeline in a collection of its own (`workstream.<id>`), a value per entry, so adding an entry
// never touches an earlier one. A value is checked when read and kept whole: what a newer release added to it survives
// this one writing it back after a rollback.
import { Workstream, WorkstreamEntry, type Actor, type TaskInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { FINAL } from '../rules/index.ts';
import type { Db, FeatureState } from '../store/index.ts';
import { checkClose, checkParent, kindOf, lessonOf, planText, sourceOf, textOf, waitsOf, WORKSTREAM_LIMITS as MAX } from './rules.ts';

/** What a request gave, unchecked. */
export type Input = Record<string, unknown>;

const whole = <T>(schema: { parse(v: unknown): T }) => (v: unknown): T => { schema.parse(v); return v as T; };
const given = (v: unknown): boolean => v !== undefined && v !== null;

export class Workstreams {
  private readonly records: FeatureState<Workstream>;

  constructor(private readonly db: Pick<Db, 'state' | 'tasks'>, private readonly now: () => number = Date.now) {
    this.records = db.state('workstreams', whole(Workstream));
  }

  /** Open ones, or with `closed` those that ended; the latest touched first. `total` counts them all. */
  list(o: { closed?: boolean; limit?: number } = {}): { workstreams: Workstream[]; total: number } {
    const found = [...this.all().values()].filter((w) => Boolean(w.closed) === Boolean(o.closed))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
    return { workstreams: found.slice(0, Math.min(o.limit ?? MAX.list.default, MAX.list.max)), total: found.length };
  }

  get(id: number): Workstream {
    const w = this.records.get(String(id));
    if (!w) throw new HttpError(404, `there is no workstream ${id}`);
    return w;
  }

  /** The latest entries of a timeline, oldest first; `total` counts them all. */
  timeline(id: number, limit: number = MAX.timeline.default): { entries: WorkstreamEntry[]; total: number } {
    this.get(id);
    const all = [...this.entries(id).all().values()];
    return { entries: all.slice(-Math.min(limit, MAX.timeline.max)), total: all.length };
  }

  open(input: Input, actor: Actor): Workstream {
    const all = this.all();
    const at = this.iso();
    const w: Workstream = {
      // Nothing is ever deleted, so the count, values this release cannot read included, is the last id given.
      id: this.records.count() + 1,
      objective: textOf(input.objective, 'objective', MAX.objective),
      done: textOf(input.done, 'done', MAX.done),
      by: sourceOf(actor), createdAt: at, updatedAt: at,
    };
    if (given(input.domain)) w.domain = textOf(input.domain, 'domain', MAX.domain);
    if (given(input.parent)) { w.parent = idOf(input.parent, 'parent'); checkParent(all, null, w.parent); }
    if ([...all.values()].filter((x) => !x.closed).length >= MAX.open) throw new HttpError(409, `${MAX.open} workstreams are open already, the most there can be: close one first`);
    this.save(w);
    return w;
  }

  add(id: number, input: Input, actor: Actor): WorkstreamEntry {
    const w = this.mustOpen(id);
    const kind = kindOf(input.kind);
    // Only a plain true or false: a mark that does not read must not pass someone else's words off as the caller's.
    if (given(input.outside) && typeof input.outside !== 'boolean') throw new HttpError(400, 'outside is true or false');
    if ((kind === 'task_started') !== given(input.task)) throw new HttpError(400, 'task_started names its task by id, and no other kind does');
    const task = given(input.task) ? this.task(idOf(input.task, 'task')) : null;
    const e = this.entry(actor, kind, textOf(input.text, 'text', MAX.entry));
    if (input.outside) e.outside = true;
    if (!task) { this.append(w, e); return e; }
    e.task = task.id;
    this.append({ ...w, tasks: [...new Set([...(w.tasks ?? []), task.id])] }, e);
    this.finished(task.id); // one that ended before it was linked
    return e;
  }

  /**
   * Changes the plan or the parent. A new next step replaces what it waited for too (nothing, unless given with it);
   * `null` clears. The timeline keeps every plan.
   */
  update(id: number, input: Input, actor: Actor): Workstream {
    const w = { ...this.mustOpen(id) };
    const { next, waits, parent } = input;
    if (next === undefined && waits === undefined && parent === undefined) throw new HttpError(400, 'give next, waits or parent');
    const said = { by: sourceOf(actor), at: this.iso() };
    if (next !== undefined) w.next = next === null ? undefined : { step: textOf(next, 'next', MAX.next), ...said };
    if (next !== undefined || waits !== undefined) w.waits = given(waits) ? { ...waitsOf(waits), ...said } : undefined;
    if (parent !== undefined) {
      w.parent = parent === null ? undefined : idOf(parent, 'parent');
      if (w.parent !== undefined) checkParent(this.all(), id, w.parent);
    }
    if (next === undefined && waits === undefined) return this.save({ ...w, updatedAt: said.at });
    return this.append(w, this.entry(actor, 'plan', planText(w)));
  }

  /** Ends it with what was learned; it stays readable and takes nothing more. */
  close(id: number, lesson: unknown, actor: Actor): Workstream {
    const w = this.mustOpen(id);
    checkClose(this.all(), id);
    const at = this.iso();
    return this.save({ ...w, next: undefined, waits: undefined, updatedAt: at, closed: { lesson: lessonOf(lesson), by: sourceOf(actor), at } });
  }

  /** Writes the end of a task on every open workstream it is linked to, once, from the task's own record. */
  finished(taskId: number): void {
    const t = this.db.tasks.get(taskId);
    if (!t || !FINAL.includes(t.status)) return;
    for (const w of this.all().values()) {
      if (w.closed || !w.tasks?.includes(t.id)) continue;
      if ([...this.entries(w.id).all().values()].some((e) => e.kind === 'task_finished' && e.task === t.id)) continue;
      this.append(w, { ...this.entry('system', 'task_finished', `Task ${t.id} ended: ${t.status}${t.reason && t.reason !== t.status ? ` (${t.reason})` : ''}`), task: t.id });
    }
  }

  private append(w: Workstream, e: WorkstreamEntry): Workstream {
    const timeline = this.entries(w.id);
    const n = timeline.count() + 1;
    // The hub's own entries are few (one per linked task) and are never refused.
    if (n > MAX.entries && e.source !== 'fleet') throw new HttpError(409, `workstream ${w.id} has ${MAX.entries} entries, the most there can be: close it, or go on in a new one`);
    // In the order they came. With the process in the key, two hubs on the file during a release never take the same one.
    timeline.set(`${String(n).padStart(6, '0')}-${process.pid}`, e);
    return this.save({ ...w, updatedAt: e.at, last: e.outside || e.kind === 'plan' ? w.last : e });
  }

  private entry(actor: Actor, kind: WorkstreamEntry['kind'], text: string): WorkstreamEntry {
    return { at: this.iso(), kind, source: sourceOf(actor), text };
  }

  private save(w: Workstream): Workstream { this.records.set(String(w.id), w); return w; }
  private entries(id: number): FeatureState<WorkstreamEntry> { return this.db.state(`workstream.${id}`, whole(WorkstreamEntry)); }
  private all(): Map<number, Workstream> { return new Map([...this.records.all().values()].map((w) => [w.id, w])); }
  private iso(): string { return new Date(this.now()).toISOString(); }

  private mustOpen(id: number): Workstream {
    const w = this.get(id);
    if (w.closed) throw new HttpError(409, `workstream ${id} is closed`);
    return w;
  }

  private task(id: number): TaskInfo {
    const t = this.db.tasks.get(id);
    if (!t) throw new HttpError(404, `there is no task ${id}`);
    return t;
  }
}

/** An id as a request gives it: a whole number from 1. */
export function idOf(v: unknown, name: string): number {
  const n = typeof v === 'number' || (typeof v === 'string' && v !== '') ? Number(v) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, `${name} is an id: a whole number from 1`);
  return n;
}
