// Tells Lysica that tasks she started ended, solved or not (A-25, ADR-041): one note for all of them, by the queue every such note goes through
// (notes/), once she is between turns. Which ends she is still to be told of is on their own records, written in the same step as the end (runner.ts
// `finish`), and the note on its way on the hub's file (ADR-016), so a hub that dies in between loses none and tells none twice. That she took it is
// read off her session's log: that very event goes on the records (`TaskInfo.toldIn`), and by it her page knows what the owner has yet to hear.
// It acts only between `serve` and `standby` (api/feature.ts): two hubs of a release never both tell her.
import type { EndedWork, SessionInfo, TaskInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { AGAIN_MS, answerTo, GATHER_MS, TYPINGS, type HerNotes } from '../notes/index.ts';
import { residualOf } from '../rules/index.ts';
import type { Db } from '../store/index.ts';
import { endedNote, noteNumber, type TaskEnd } from './words.ts';

/** A note on its way, or in her conversation with her turn on it not over: to which session, its words, the tasks it is about, and by which event she took it. */
interface Typing { her: string; note: string; of: number[]; took?: number }
/**
 * The last note: its number and when it went in. `tries`: of each end this session (`her`) is still to be told of, how many notes on it did not go in: she never took them,
 * or her turn on them broke off. An end that comes later has tries of its own, and so has another session, whose first note on them says that it may be a repeat. `broke`: by which event
 * she took the last one, where her turn on it broke off.
 */
interface Note { no: number; at: number; her?: string; tries: Array<[task: number, times: number]>; broke?: number; typing?: Typing }
const NONE: Note = { no: 0, at: 0, tries: [] };
function readNote(v: unknown): Note {
  const n = v as Note, t = n?.typing, whole = Number.isSafeInteger;
  const ok = whole(n?.no) && whole(n.at) && Array.isArray(n.tries) && n.tries.every((x) => Array.isArray(x) && x.every(whole)) && (n.broke === undefined || whole(n.broke))
    && (!t || (typeof t.her === 'string' && typeof t.note === 'string' && Array.isArray(t.of) && t.of.every(whole)));
  if (!ok) throw new Error('not a note on tasks');
  return n;
}
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

const endOf = (t: TaskInfo): TaskEnd => ({ id: t.id, solved: t.status === 'solved', owner: t.status === 'solved' && t.done.kind === 'owner', tries: t.attempts, why: t.status === 'solved' ? null : residualOf(t.reason) });

export class TaskTeller {
  private timer: NodeJS.Timeout | null = null;
  private readonly now: () => number;
  /** The look under way: two at once would tell her twice. */
  private under: Promise<void> | null = null;
  /** What the last note was refused with, logged once for as long as it is the same. */
  private error: string | null = null;

  constructor(private readonly hub: Hub, private readonly notes: HerNotes, private readonly o: { now?: () => number; tickMs?: number } = {}) { this.now = o.now ?? Date.now; }

  private get last() { return this.hub.db.state('tasks.note', readNote); }

  /** This hub has the port. */
  serve(): void {
    this.notes.serve();
    this.timer ??= setInterval(() => void this.tick(), this.o.tickMs ?? 5_000).unref();
  }

  /** Another hub has the port, or this one stops: it tells nothing more, and writes nothing of a note still on its way. */
  standby(): void {
    this.notes.standby();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Tells her if there is something to tell and nothing is in its way; done when her computer answered. Never throws. */
  tick(): Promise<void> {
    if (!this.serving()) return Promise.resolve();
    return this.under ??= this.look().catch((e) => console.error(`[fleet-hub] telling of ended tasks: ${said(e)}`)).finally(() => { this.under = null; });
  }

  private serving(): boolean { return this.timer !== null && this.notes.serving(); }

  private async look(): Promise<void> {
    this.settle();
    const her = this.notes.rested(), n = this.last.get('lysica') ?? NONE;
    if (!her || n.typing) return; // whether she had the last one is not known yet
    const ended = this.hub.db.tasks.untold(), tries = n.her === her.id ? n.tries : [];
    if (!ended.length || !this.due(her, n, ended, new Map(tries)) || !this.notes.free(her, 'tasks')) return;
    await this.tell(her, n, tries, ended);
  }

  /** Whether one of these is to be told now; the others then go along. It goes by the one with the fewest tries, so none waits for another's. */
  private due(her: SessionInfo, n: Note, ended: readonly TaskInfo[], tries: ReadonlyMap<number, number>): boolean {
    const least = Math.min(...ended.map((t) => tries.get(t.id) ?? 0));
    if (least === 0) return ended.some((t) => !tries.has(t.id) && this.notes.past(Date.parse(t.finishedAt ?? t.updatedAt), GATHER_MS));
    if (least < TYPINGS) return this.notes.past(n.at, AGAIN_MS(least));
    // All are given up. Where her turns broke off, one that ended since says that they no longer do: once more for each such turn. Where nothing says that she took a note, nothing would say it of the next.
    return n.broke !== undefined && this.hub.db.lastOf(her.id, ['hook.Stop'], undefined, n.broke) !== null;
  }

  /** Nothing is awaited between the last look at what is in its way and the typing. Written first: a hub that dies meanwhile leaves the note behind, and the next one asks her log. */
  private async tell(her: SessionInfo, n: Note, tries: Note['tries'], ended: readonly TaskInfo[]): Promise<void> {
    const no = n.no + 1, note = endedNote(ended.map(endOf), no, ended.some((t) => n.tries.some(([id]) => id === t.id)));
    this.last.set('lysica', { no, at: this.now(), her: her.id, tries, typing: { her: her.id, note, of: ended.map((t) => t.id) } });
    const refused = await this.notes.type(her, 'tasks', note, 'tasks that ended');
    if (!this.serving()) return; // the hub that serves now finds out for itself what became of it
    if (refused) {
      this.last.set('lysica', { ...n, no }); // surely not typed
      if (refused.again !== this.error) this.failed(her, refused.again, true);
    }
    this.error = refused?.again ?? null;
    if (!refused) this.settle(); // that she took it, before she can have answered
  }

  /** What became of the last note: that she took it is written down at once, that her turn on it broke off, or that she never took it, once she rests. */
  private settle(): void {
    const n = this.last.get('lysica'), t = n?.typing;
    if (!n || !t) return;
    const took = t.took ?? this.notes.took(t.her, t.note, noteNumber(n.no));
    if (took !== null && t.took === undefined) {
      this.wrote({ ...n, typing: { ...t, took } }, () => this.hub.db.tasks.told(t.of, took));
      this.hub.event({ kind: 'task.told', actor: 'system', sessionId: t.her, nodeId: this.hub.sessions.get(t.her)?.nodeId ?? null, data: { tasks: t.of } });
    }
    const her = this.notes.rested();
    if (!her) return;
    const became = this.notes.became(t.her, t.note, noteNumber(n.no)), over: Note = { no: n.no, at: n.at, tries: [] }, { tasks } = this.hub.db;
    if (became === 'heard') { this.last.set('lysica', over); return; }
    const before = new Map(n.tries), tries = t.of.map((id): [number, number] => [id, (before.get(id) ?? 0) + 1]);
    // Another session is her now, and has not heard it. Whoever is her next has tries of her own, also where that is this one again: these only say that a note was typed.
    if (t.her !== her.id) { this.wrote({ ...over, tries }, () => tasks.untoldYet(t.of)); return; }
    const tried = (is: (times: number) => boolean): number[] => tries.filter(([, times]) => is(times)).map(([id]) => id);
    this.wrote({ ...over, her: her.id, tries, ...(became === 'failed' && took !== null ? { broke: took } : {}) }, () => tasks.untoldYet(t.of, tried((times) => times >= TYPINGS)));
    const givenUp = tried((times) => times === TYPINGS); // said once of each
    if (givenUp.length) this.failed(her, `typed ${TYPINGS} times: ${became === 'failed' ? 'her turn on it broke off' : 'nothing says she took it'}`, false, givenUp);
  }

  /** The note and its tasks' records are one: a hub that dies here leaves both as they were, or neither. */
  private wrote(n: Note, tasks: () => void): void {
    this.hub.db.atomic(() => { this.last.set('lysica', n); tasks(); });
  }

  /** Its kind begins as a task's do, so that a page reads the tasks again. `again`: it was not typed, and will be tried again; else `tasks` are given up. */
  private failed(s: SessionInfo, error: string, again: boolean, tasks?: readonly number[]): void {
    this.hub.event({ kind: 'task.telling.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again, ...(tasks ? { tasks } : {}) } });
  }
}

/** So many of her answers at most, the newest: what is older is in her conversation. A note without one counts for none. */
const ANSWERS = 8;

/**
 * What Lysica said of ended work that the owner has not seen yet, the oldest first: her answer to each note that tasks ended, whatever she
 * answered since, to a note about outside events too, and whichever session of hers it was (AC-6 to AC-8). None while she is still at it, nor where
 * she was given something else before she said a word: what she says then may be about that.
 */
export function endedWork(db: Db): EndedWork[] {
  const byNote = new Map<number, number[]>();
  for (const t of db.tasks.list({ unseen: db.ownerSaw(), limit: 200 })) if (t.toldIn) byNote.set(t.toldIn, [t.id, ...(byNote.get(t.toldIn) ?? [])]);
  const answers: EndedWork[] = [];
  for (const [note, tasks] of [...byNote].sort(([a], [b]) => b - a)) {
    const said = answerTo(db, note);
    if (said && answers.unshift({ ...said, tasks }) === ANSWERS) break;
  }
  return answers;
}
