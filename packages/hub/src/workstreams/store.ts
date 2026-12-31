// The workstream records (A-21) on the hub's state door (ADR-016), the only place they live: a record per workstream in
// `workstreams`, and each timeline in a collection of its own (`workstream.<id>`), a value per entry, so adding an entry
// never touches an earlier one. A value is checked when read and kept whole: what a newer release added to it survives
// this one writing it back after a rollback.
import { Workstream, WorkstreamEntry, type Actor, type OutsideEvent, type TaskInfo, type WrittenWith } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { idOf, textOf } from '../given.ts';
import { FINAL, trustOfWords } from '../rules/index.ts';
import type { Db, FeatureState } from '../store/index.ts';
import { checkClose, checkDay, checkParent, COMES_BACK, doerOf, domainText, kindOf, lessonOf, ownWords, planText, sourceOf, waitsOf, WORKSTREAM_LIMITS as MAX } from './rules.ts';

/** What a request gave, unchecked. */
export type Input = Record<string, unknown>;

const whole = <T>(schema: { parse(v: unknown): T }) => (v: unknown): T => { schema.parse(v); return v as T; };
const given = (v: unknown): boolean => v !== undefined && v !== null;
const DAY_MS = 86_400_000;
/** Entries about the record itself: never `last`, which is something that happened. */
const OF_THE_RECORD: readonly WorkstreamEntry['kind'][] = ['plan', 'closed', 'reopened'];
/** Lysica wrote it while her conversation held outside text, or on a hub from before that was recorded; or it names a label she wrote so. */
const doubted = (by: WorkstreamEntry['source'], integrity?: WrittenWith): boolean => (by === 'lysica' ? trustOfWords(false, integrity) : integrity) === 'untrusted';

export class Workstreams {
  private readonly records: FeatureState<Workstream>;
  /** The ends known to be on a timeline, as `<workstream>:<task>`: catchUp looks for each once. */
  private readonly ended = new Set<string>();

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

  /** Which of these take nothing more: those that are closed, and those that are not there. */
  notOpen(ids: readonly number[]): { closed: number[]; missing: number[] } {
    const all = this.all();
    return { closed: ids.filter((id) => all.get(id)?.closed), missing: ids.filter((id) => !all.has(id)) };
  }

  /** Which open ones wait for something outside Fleet (`waits.on`), by what they wait for, the lowest id first (V-17). */
  awaited(): ReadonlyMap<string, readonly number[]> {
    const by = new Map<string, number[]>();
    for (const w of [...this.all().values()].sort((a, b) => a.id - b.id)) if (!w.closed && w.waits?.on) by.set(w.waits.on, [...(by.get(w.waits.on) ?? []), w.id]);
    return by;
  }

  /** The latest entries of a timeline, oldest first; `total` counts them all. */
  timeline(id: number, limit: number = MAX.timeline.default): { entries: WorkstreamEntry[]; total: number } {
    this.get(id);
    const all = [...this.entries(id).all().values()];
    return { entries: all.slice(-Math.min(limit, MAX.timeline.max)), total: all.length };
  }

  /**
   * The texts in one that are outside text: the entries marked so, and those that are `doubted`, the objective too. That one was
   * taken up again is said in words of Fleet's own.
   */
  outsideWords(id: number): string[] {
    const w = this.get(id);
    return [...(doubted(w.by, w.integrity) ? [w.objective, w.done] : []),
      ...[...this.entries(id).all().values()].filter((e) => e.outside || (e.kind !== 'reopened' && doubted(e.source, e.integrity))).map((e) => e.text)];
  }

  /** Every decision on the open ones' timelines, newest first; never one whose words are somebody else's (`outside`). */
  decisions(): Array<{ workstream: number; entry: WorkstreamEntry }> {
    return [...this.all().values()].filter((w) => !w.closed)
      .flatMap((w) => [...this.entries(w.id).all().values()].filter((e) => e.kind === 'decision' && !e.outside).map((entry) => ({ workstream: w.id, entry })))
      .reverse().sort((a, b) => b.entry.at.localeCompare(a.entry.at)); // reversed first: of two written in one millisecond, the later one too
  }

  /** `integrity`, here and in every write below: how far Lysica could be trusted when she wrote it, kept with her words (A-17). */
  open(input: Input, actor: Actor, integrity?: WrittenWith): Workstream {
    ownWords(input.outside);
    const all = this.all();
    const at = this.iso();
    const w: Workstream = {
      // Nothing is ever deleted, so the count, values this release cannot read included, is the last id given.
      id: this.records.count() + 1,
      objective: textOf(input.objective, 'objective', MAX.objective),
      done: textOf(input.done, 'done', MAX.done),
      by: sourceOf(actor), ...(integrity ? { integrity } : {}), createdAt: at, updatedAt: at,
    };
    if (given(input.domain)) w.domain = textOf(input.domain, 'domain', MAX.domain);
    if (given(input.todo)) w.todo = doerOf(input.todo);
    if (given(input.waits)) w.waits = { ...waitsOf(input.waits), by: w.by, at, ...(integrity ? { integrity } : {}) };
    if (w.todo && w.waits) checkDay(w.waits, this.now());
    if (given(input.parent)) { w.parent = idOf(input.parent, 'parent'); checkParent(all, null, w.parent); }
    checkRoom(all);
    const dayAgo = new Date(Date.parse(at) - DAY_MS).toISOString();
    if ([...all.values()].filter((x) => x.createdAt > dayAgo).length >= MAX.perDay) throw new HttpError(429, `at most ${MAX.perDay} workstreams a day`);
    this.save(w); // first: a timeline is only ever one of a workstream there is
    return w.waits ? this.append(w, this.entry(actor, 'plan', planText(w), integrity)) : w;
  }

  add(id: number, input: Input, actor: Actor, integrity?: WrittenWith): WorkstreamEntry {
    const w = this.mustOpen(id);
    const kind = kindOf(input.kind);
    // Only a plain true or false: a mark that does not read must not pass someone else's words off as the caller's.
    if (given(input.outside) && typeof input.outside !== 'boolean') throw new HttpError(400, 'outside is true or false');
    if ((kind === 'task_started') !== given(input.task)) throw new HttpError(400, 'task_started names its task by id, and no other kind does');
    const task = given(input.task) ? this.task(idOf(input.task, 'task')) : null;
    const e = this.entry(actor, kind, textOf(input.text, 'text', MAX.entry), integrity);
    if (input.outside) e.outside = true;
    if (!task) { this.append(w, e); return e; }
    e.task = task.id;
    this.append({ ...w, tasks: [...new Set([...(w.tasks ?? []), task.id])] }, e);
    this.finished(task.id); // one that ended before it was linked
    return e;
  }

  /**
   * Writes an outside event that was attached to it on its timeline, once (V-17), in the hub's own hand: its source and its summary, as outside text. It ends no wait: what the event is worth is Lysica's to say.
   * False, with nothing written, for one that is there already and for one by which a workstream came back, which says nothing it does not hold.
   */
  attach(id: number, e: Pick<OutsideEvent, 'id' | 'source' | 'summary'>): boolean {
    const w = this.mustOpen(id);
    if (e.source.startsWith(`${COMES_BACK}.`) || [...this.entries(id).all().values()].some((x) => x.event === e.id)) return false;
    this.append(w, { ...this.entry('system', 'event', `${e.source}: ${e.summary}`), outside: true, event: e.id }, this.key(id, `e${e.id}`));
    return true;
  }

  /**
   * Changes the plan, the parent, the domain or who does a to-do. A new next step replaces what it waited for too (nothing, unless
   * given with it), but the day of a to-do, which nothing else would bring back (what else it waited for beside it, `on`, is over); `null` clears, and makes a to-do a workstream. The
   * timeline keeps every plan and every domain. Whether a domain is one of the owner's is the route's to say.
   */
  update(id: number, input: Input, actor: Actor, integrity?: WrittenWith): Workstream {
    ownWords(input.outside);
    const w = { ...this.mustOpen(id) };
    const was = w.domain;
    const { next, waits, parent, domain, todo } = input;
    if ([next, waits, parent, domain, todo].every((v) => v === undefined)) throw new HttpError(400, 'give next, waits, parent, domain or todo');
    const said = { by: sourceOf(actor), at: this.iso(), ...(integrity ? { integrity } : {}) };
    if (domain !== undefined) w.domain = domain === null ? undefined : textOf(domain, 'domain', MAX.domain);
    if (todo !== undefined) w.todo = todo === null ? undefined : doerOf(todo);
    if (next !== undefined) w.next = next === null ? undefined : { step: textOf(next, 'next', MAX.next), ...said };
    if (waits !== undefined || (next !== undefined && !(w.todo && w.waits?.kind === 'date'))) w.waits = given(waits) ? { ...waitsOf(waits), ...said } : undefined;
    else if (next !== undefined && w.waits?.on) { const { on: _over, ...day } = w.waits; w.waits = day; }
    if (w.todo && w.waits && (todo !== undefined || waits !== undefined)) checkDay(w.waits, this.now());
    if (parent !== undefined) {
      w.parent = parent === null ? undefined : idOf(parent, 'parent');
      if (w.parent !== undefined) checkParent(this.all(), id, w.parent);
    }
    const moved = w.domain !== was;
    const lines = [...(next !== undefined || waits !== undefined ? [planText(w)] : []), ...(moved ? [domainText(was, w.domain)] : [])];
    if (!lines.length) return this.save({ ...w, updatedAt: said.at });
    // The one it was in may be a label in the words of whoever opened it: the line is trusted no further than those.
    return this.append(w, this.entry(actor, 'plan', lines.join('; '), moved && was !== undefined && doubted(w.by, w.integrity) ? 'untrusted' : integrity));
  }

  /** Ends it with what was learned; it stays readable and takes nothing more until it is taken up again. */
  close(id: number, input: Input, actor: Actor, integrity?: WrittenWith): Workstream {
    ownWords(input.outside);
    const w = this.mustOpen(id);
    checkClose(this.all(), id);
    const e = this.entry(actor, 'closed', lessonOf(input.lesson), integrity);
    return this.append({ ...w, next: undefined, waits: undefined, closed: { lesson: e.text, by: e.source, at: e.at, ...(integrity ? { integrity } : {}) } }, e);
  }

  /** Takes a closed one up again, under the parent it had. The timeline keeps the close, its lesson and the plan it had. */
  reopen(id: number, actor: Actor): Workstream {
    const w = this.get(id);
    if (!w.closed) throw new HttpError(409, `workstream ${id} is open`);
    const all = this.all();
    if (w.parent !== undefined) checkParent(all, id, w.parent);
    checkRoom(all);
    return this.append({ ...w, closed: undefined }, this.entry(actor, 'reopened', 'Open again'));
  }

  /** Writes the end of a task on every open workstream it is linked to, once, from the task's own record. */
  finished(taskId: number): void {
    const t = this.db.tasks.get(taskId);
    if (!t || !FINAL.includes(t.status)) return;
    for (const w of this.all().values()) if (!w.closed && w.tasks?.includes(t.id)) this.end(w, t);
  }

  /**
   * Writes every end nobody wrote: the task ended on a hub already replaced, or while its workstream was closed, or the
   * write failed.
   */
  catchUp(): void {
    for (const w of this.all().values()) {
      if (w.closed) continue;
      for (const id of w.tasks ?? []) {
        const t = this.ended.has(`${w.id}:${id}`) ? null : this.db.tasks.get(id);
        if (t && FINAL.includes(t.status)) this.end(w, t);
      }
    }
  }

  private end(w: Workstream, t: TaskInfo): void {
    // Its place is taken before the look, and named after the task: another hub on the file that writes the same end in
    // between, during a release, takes the same key, and there is still one entry.
    const key = this.key(w.id, `t${t.id}`);
    if (![...this.entries(w.id).all().values()].some((e) => e.kind === 'task_finished' && e.task === t.id)) {
      this.append(w, { ...this.entry('system', 'task_finished', `Task ${t.id} ended: ${t.status}${t.reason && t.reason !== t.status ? ` (${t.reason})` : ''}`), task: t.id }, key);
    }
    this.ended.add(`${w.id}:${t.id}`);
  }

  private append(w: Workstream, e: WorkstreamEntry, key = this.key(w.id)): Workstream {
    // Never refused: the end of a linked task, one for each, and the close, which is how a full one ends.
    if (Number.parseInt(key, 10) > MAX.entries && e.kind !== 'task_finished' && e.kind !== 'closed') throw new HttpError(409, `workstream ${w.id} has ${MAX.entries} entries, the most there can be: go on in a new one`);
    this.entries(w.id).set(key, e);
    return this.save({ ...w, updatedAt: e.at, last: e.outside || OF_THE_RECORD.includes(e.kind) ? w.last : e });
  }

  /**
   * The next place in a timeline, in the order they came. With the process in it, two hubs on the file during a release
   * never take the same one.
   */
  private key(id: number, by: string | number = process.pid): string {
    return `${String(this.entries(id).count() + 1).padStart(6, '0')}-${by}`;
  }

  private entry(actor: Actor, kind: WorkstreamEntry['kind'], text: string, integrity?: WrittenWith): WorkstreamEntry {
    return { at: this.iso(), kind, source: sourceOf(actor), text, ...(integrity ? { integrity } : {}) };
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

/** Refuses one more open workstream when there are as many as there can be. */
function checkRoom(all: ReadonlyMap<number, Workstream>): void {
  if ([...all.values()].filter((w) => !w.closed).length >= MAX.open) throw new HttpError(409, `${MAX.open} workstreams are open already, the most there can be: close one first`);
}
