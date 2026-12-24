// Which of Claude Code's conversations a session is in (docs/spec.md «The conversation a session is in»). Its first one has the session's own id. Claude Code goes on under an
// id of its own after a `/clear`, a `/resume` or a `/branch`, and where somebody answers «This session belongs to another account» with a copy: its SessionStart hook
// names the transcript. A copy that runs in the background names its own there too, by the same settings: the next prompt taken in the terminal says which it is in.
import { conversationId } from '@fleet/claude';

/** How many are kept: a person makes each. */
const KEPT = 20;

export class Conversations {
  /** The ones it was in since it last began with nothing (its spawn, a `/clear`), the one it is in last. Never empty. */
  private ids: string[];

  /** `saved`: as the node last wrote them. A node from before that wrote only `named`, the last transcript Claude Code named. */
  constructor(own: string, saved?: readonly string[], named?: string | null) {
    this.ids = saved?.length ? [...saved] : [own];
    const id = saved ? null : conversationId(named);
    if (id) this.goTo(id);
  }

  get all(): string[] { return [...this.ids]; }
  /** The one it began with nothing in: no other session has a better right to it. */
  get first(): string { return this.ids[0]; }
  /** The one it is in. */
  get last(): string { return this.ids.at(-1)!; }

  /** What a hook of Claude Code's says of it. (A `startup` names the one Fleet asked for, or another agent's.) */
  heard(p: Record<string, unknown>): void {
    const id = conversationId(p.transcript_path);
    if (!id) return;
    if (p.hook_event_name === 'SessionStart' && p.source === 'clear') this.begin(id);
    else if (p.hook_event_name === 'SessionStart' ? p.source !== 'startup' : p.hook_event_name === 'UserPromptSubmit' && this.ids.includes(id)) this.goTo(id);
  }

  /** It is in one with nothing before it. */
  begin(id: string): void { this.ids = [id]; }

  private goTo(id: string): void {
    this.ids = this.ids.includes(id) ? this.ids.slice(0, this.ids.indexOf(id) + 1) : [...this.ids, id].slice(-KEPT);
  }

  /**
   * A start goes on in the last one that is `there`, and is in no later one any more. False where none is: the first begins anew, under its id.
   * `refused`: Claude Code would not go on in the last one, so it is one before that; where none is there, it stays as it is.
   */
  back(there: (id: string) => boolean, refused = false): boolean {
    const at = (refused ? this.ids.slice(0, -1) : this.ids).findLastIndex(there);
    if (at >= 0 || !refused) this.ids.length = Math.max(at, 0) + 1;
    return at >= 0;
  }
}
