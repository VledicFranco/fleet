// Which of Claude Code's conversations a session is in (docs/spec.md «The conversation a session is in»). Its first one has the session's own id. Claude Code goes on under an
// id of its own after a `/clear`, a `/resume` or a `/branch`, and where somebody answers «This session belongs to another account» with a copy: its SessionStart hook
// names the transcript. A copy that runs in the background, and an agent, tell theirs here too, by the same settings: the next prompt taken in the terminal says which one the
// session is in, and the SessionEnd hook of a `/clear` in which one that was typed.
import { conversationId, projectFolder } from '@fleet/claude';

/** How many are kept: a person makes each. */
const KEPT = 20;

/** One of them. */
export interface Conversation {
  id: string;
  /** A `/clear` began it: a start goes back to none before it. */
  cleared?: true;
  /** A prompt was taken there. */
  said?: true;
}

export class Conversations {
  /** The ones it was in, the one it is in last. Never empty. */
  private list: Conversation[];
  /** The `/clear` whose end was told last was typed in none of them: what it begins is another's. */
  private othersClear = false;

  /** `saved`: as the node last wrote them. */
  constructor(own: string, saved?: readonly Conversation[]) {
    this.list = saved?.length ? saved.map((c) => ({ ...c })) : [{ id: own }];
  }

  get all(): Conversation[] { return this.list.map((c) => ({ ...c })); }
  /** Where it last began with nothing: its spawn, or a `/clear`. (`of`: of the first so many.) */
  private began(of = this.list.length): number { return Math.max(this.list.findLastIndex((c, i) => i < of && c.cleared), 0); }
  /** The one it began with nothing in: no other session has a better right to it. */
  get first(): string { return this.list[this.began()].id; }
  /** The one it is in. */
  get last(): string { return this.list.at(-1)!.id; }
  /** A `/clear` began the one it is in, and nothing was said there: another empty one is as good. */
  get empty(): boolean { const c = this.list.at(-1)!; return c.cleared === true && !c.said; }

  /** What a hook of Claude Code's says of it. `configDir`: its account's. (A `startup` names the one Fleet asked for, or another agent's, whose compaction names that one again.) */
  heard(p: Record<string, unknown>, configDir: () => string): void {
    const id = conversationId(p.transcript_path), known = this.list.some((c) => c.id === id);
    if (!id) return;
    if (p.hook_event_name === 'UserPromptSubmit') { if (known) this.goTo(id).said = true; }
    else if (p.hook_event_name === 'SessionEnd' && p.reason === 'clear') { if (known) this.goTo(id); this.othersClear = !known; }
    else if (p.hook_event_name !== 'SessionStart' || p.source === 'startup') return;
    else if (p.source === 'clear') { if (!this.othersClear && projectFolder(configDir(), String(p.transcript_path))) this.begin(id); this.othersClear = false; }
    else if (p.source !== 'compact' || known) this.goTo(id);
  }

  /** As after a `/clear`: it is in one with nothing before it. Those before are kept, for a prompt that says the session is there after all. */
  begin(id: string): void { this.list = [...this.list.filter((c) => c.id !== id), { id, cleared: true as const }].slice(-KEPT); }

  /** It goes on in a copy of its own on another account, where none of the others is its to go back to. */
  copied(id: string): void { this.list = [{ id }]; }

  private goTo(id: string): Conversation {
    const at = this.list.findIndex((c) => c.id === id);
    this.list = at >= 0 ? this.list.slice(0, at + 1) : [...this.list, { id }].slice(-KEPT);
    return this.list.at(-1)!;
  }

  /**
   * A start goes on in the last one that is `there`, and is in no later one any more. False where none is: the one it began with nothing in begins anew, under its id.
   * `refused`: Claude Code would not go on in the last one, so it is one before that; where none is there, it stays as it is. Where that one runs in the
   * background, a `/clear` that began it was typed there, not in the terminal: then those before it count too, back to the `/clear` before that.
   */
  back(there: (id: string) => boolean, refused?: 'background' | 'none'): boolean {
    const to = this.list.length - (refused ? 1 : 0), from = this.began(refused === 'background' ? to : undefined);
    const at = this.list.findLastIndex((c, i) => i >= from && i < to && there(c.id));
    if (at >= 0 || !refused) this.list.length = Math.max(at, from) + 1;
    return at >= 0;
  }
}
