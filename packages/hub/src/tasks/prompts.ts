// What Fleet itself types into a task's worker: the rule it goes in by, for the retry after a failed check too (runner.ts), and the task's own words for a
// worker that was never told them (docs/spec.md «Tasks»). Its computer gives a first prompt up with the run it was for, as it cannot tell a canceled task
// from one still at work: the hub can, and tells that worker again. Nothing here throws into the hub.
import type { Actor, SessionInfo, TaskInfo, TaskStatus } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { noteFailed, type Hub } from '../fleet/index.ts';
import { arbitrate, DRIVE_ALL, FINAL, HUMAN_TYPES, promptOfHersRefusal, TASK_LIMITS, taskPrompt, type Arbitration } from '../rules/index.ts';
import type { TaskPatch, TaskStore } from '../store/index.ts';

const RUNNING: readonly TaskStatus[] = ['working', 'verifying'];
/** The reason of a task whose worker does nothing yet, before what that waits for. */
const UNTOLD = 'its worker is not told the task yet';

/** For whom Fleet prompts the task's worker: whoever filed it. */
export const promptsAs = (t: Pick<TaskInfo, 'createdBy'>): 'supervisor' | 'human' => (t.createdBy === 'supervisor' ? 'supervisor' : 'human');

/** What its computer is told of the words that Fleet types there for them, so that none go in with somebody else's: whose they are, Lysica's, or that they are Fleet's own (session.submit, session.note). */
export const wordsOf = (actor: 'supervisor' | 'human'): { by: 'supervisor' } | { alone: true } => (actor === 'supervisor' ? { by: actor } : { alone: true });

export class TaskPrompts {
  /** `announce` puts a `task.*` event on the timeline. */
  constructor(private readonly hub: Hub, private readonly store: TaskStore, private readonly now: () => number, private readonly log: (line: string) => void, private readonly announce: (t: TaskInfo, kind: string) => void) {}

  /** Whether `actor` may prompt this worker now (rules/arbitration.ts). */
  may(actor: Actor, s: SessionInfo): Arbitration { return arbitrate(actor, s, this.hub.humanIsActive(s.id), 'prompt', this.hub.db.setting(DRIVE_ALL) === 'true'); }

  /**
   * What a prompt of Fleet's for `actor` waits for, given what they may, or null: the owner who types there also where they filed the task, as it is Fleet that
   * types. `text`: what would be typed; null where it is left with the owner as a suggestion.
   */
  waits(actor: Actor, s: SessionInfo, a: Arbitration, text: string | null): string | null {
    if (a.verdict === 'refuse') return a.reason;
    if (this.hub.humanIsActive(s.id)) return HUMAN_TYPES;
    if (this.hub.telling.has(s.id)) return 'a note of Fleet\'s goes first';
    return text !== null && actor === 'supervisor' ? promptOfHersRefusal(s, text) : null;
  }

  /**
   * Tells the task to its worker, which runs and was never told it (`TaskStore.owesBrief`), once it is idle. As at its start: Lysica's words go in as hers, and
   * are no suggestion though she only observes it; and no attempt is spent. They go only into an empty prompt box, as the owner may have left words in it since it
   * was idle, and its computer never waits for one (`wait: false`): the next tick asks again. They are owed again where nothing was typed, a handoff or a stop cut them,
   * or somebody typed behind them and nothing says that Claude has them (`reason`, F12).
   */
  tell(t: TaskInfo, s: SessionInfo): void {
    const actor = promptsAs(t), text = taskPrompt(t), iso = () => new Date(this.now()).toISOString();
    const write = (patch: TaskPatch) => this.store.update(t.id, { attempts: t.attempts, from: RUNNING }, patch, iso());
    const leaseUntil = new Date(this.now() + TASK_LIMITS.leaseMs).toISOString();
    if (s.state !== 'idle') { write({ leaseUntil }); return; }
    const waits = this.waits(actor, s, this.may(actor, s), text);
    if (waits !== null) { write({ leaseUntil, reason: `${UNTOLD}: ${waits}` }); return; }
    // Before it is sent: a hub that dies meanwhile leaves no words that the next one would send a second time.
    if (!write({ status: 'working', briefOwed: null, reason: null, leaseUntil, checkedAt: iso() })) return;
    const again = (why: string) => { write({ briefOwed: s.id, reason: `${UNTOLD}: ${why}` }); };
    const said = () => { const now = this.store.get(t.id); if (now && !FINAL.includes(now.status)) this.announce(now, 'task.started'); };
    void this.hub.rpc(t.nodeId, 'session.note', { sessionId: s.id, text, wait: false, ...wordsOf(actor) }).then((a) => {
      if (a.reason) again(a.reason);
      else if (a.cut || (!a.accepted && !a.queued && this.hub.sessions.get(s.id)?.state === 'exited')) again('it was moved or stopped as that went in'); else said();
    }, (e: unknown) => {
      const why = noteFailed(e);
      if (t.reason !== `${UNTOLD}: ${why}`) this.log(`task ${t.id}: could not tell its worker the task (${why})`); // tried at every tick: said once
      if (e instanceof HttpError && e.unsent) again(why); else said();
    });
  }
}
