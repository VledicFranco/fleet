// A session's own git worktree in the page (N-7, ADR-025): why New session cannot start with one, what the Remove button
// says it does to it, what Remove's answer says became of it, and what the line that stays says (`copyLine`). Pure, but
// `forgetSession`, the one Remove both buttons call: it posts, then says what became of the copy, so a worktree that
// stays is never removed in silence.
import type { FleetEvent, NodeInfo, SessionInfo, WorktreeFate } from '@fleet/protocol';
import { removeByHand, shellWord, UNCONFIRMED } from '@fleet/protocol/browser';
import { post, ui, type ToastTone } from '../data/index.ts';

/** Why New session cannot start with its worktree switch on, or null: it says so rather than use the shared folder. */
export function worktreeProblem(on: boolean, node: Pick<NodeInfo, 'name' | 'worktrees' | 'worktreesRefusal'> | undefined): string | null {
  if (!on || !node || node.worktrees) return null;
  // Its node says why (git missing or too old), or predates worktrees and says nothing.
  return node.worktreesRefusal
    ? `${node.name} cannot make a separate copy of the repository: ${node.worktreesRefusal}. Switch that off, or fix git there.`
    : `The Fleet on ${node.name} is too old to make a separate copy of the repository. Update it, or switch that off.`;
}

/** What goes unlooked-at with a copy (the owner's rule, ADR-025; the six names are the node's, workdirs/worktree-rules.ts). */
const REBUILT = 'Folders that git ignores and one command rebuilds (node_modules, dist and the like) go too, with anything put in them by hand.';

/** When a removed session's copy goes with it, and with what, in full: the tooltip of whatever says that
 *  it goes. New session says the least of it in sight once a copy is asked for, for a phone has no tooltip. */
export const COPY_GOES = `only when git shows nothing uncommitted in it and its work is in the main checkout's branch. ${REBUILT} Otherwise it stays, as it does while it holds any other file git ignores, such as the pages its browser opened, and Fleet says where and why.`;

/** The Remove button's title for a session in a worktree of its own; undefined for any other. */
export function removeTitle(s: Pick<SessionInfo, 'worktree'>): string | undefined {
  return s.worktree
    ? `Its separate copy (${s.worktree.branch}) goes with it ${COPY_GOES}`
    : undefined;
}

/**
 * The node's reason as a sentence: a capital only on a plain word (never on a branch or a path, which keep their spelling),
 * and a full stop only after a word (never after a path or a command the owner may copy).
 */
const sentence = (s: string) => `${/^[a-z]+ /.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s}${/(^|\s)[^\s/\\]*[\w)]$/.test(s) ? '.' : ''}`;

/** Where a copy is, or was, then why: a reason may end in a command to copy. */
function whereAndWhy(w: Partial<WorktreeFate> & { path: string }): string {
  const on = w.branch ? `, on ${w.branch}` : '';
  const where = w.fate === 'partly' ? `What is left is in ${w.path}` : w.fate === 'removed' ? `It was in ${w.path}${on}` : `It is in ${w.path}${on}`;
  return `${where}.${w.reason ? ` ${sentence(w.reason)}` : ''}`;
}

/** What Remove's answer says became of the session's worktree, as a toast; null for a session that had none (or an older node). */
export function worktreeToast(w: WorktreeFate | undefined): { tone: ToastTone; title: string; body: string } | null {
  if (!w) return null;
  const why = w.reason ? ` ${sentence(w.reason)}` : '';
  switch (w.fate) {
    // Decided, not done: git removes it after this answer, and checks of its own may still keep it, or its branch. The last
    // events under the list («Everything») say how it went (session.worktree), a copy that stays as a warning: the session's
    // own page is closed by then. Only what was checked is said: with a
    // reason its branch stays, and the reason says where its work is (a squash merge, a detached main checkout); with none
    // its commits are in that history.
    case 'removing': return { tone: 'ok', title: 'Removing its separate copy too', body: `Git shows nothing uncommitted in it${why ? '.' : ', and its commits are in the main checkout\'s history.'}${why} ${REBUILT} The list («Everything») says once it is gone, or why it stays, under Activity.` };
    case 'removed': return { tone: 'info', title: 'Its separate copy is gone', body: whereAndWhy(w) };
    case 'partly': return { tone: 'warn', title: 'Part of its separate copy stays', body: whereAndWhy(w) };
    case 'kept': return { tone: 'warn', title: 'Its separate copy stays', body: whereAndWhy(w) };
  }
}

/** What the line that stays (the event `session.worktree`) says of a removed session's copy. */
export interface CopyLine {
  /** The session's name as Fleet spelled it in the folder and the branch: the session itself is gone from the list. '' when it cannot be told. */
  session: string;
  /** Where the copy is and why, whole: plain text, whoever's words the reason quotes. */
  says: string;
  /** The command its reason ends in, to run from any folder, where running it can lose nothing the reason does not say (`UNCONFIRMED`); what comes before it is in `says`. */
  command?: string;
}

/** That line, or null for any other event (or one that names no folder). */
export function copyLine(e: Pick<FleetEvent, 'kind' | 'data'>): CopyLine | null {
  const { path, branch, reason, fate } = e.data;
  if (e.kind !== 'session.worktree' || typeof path !== 'string') return null;
  const said = { path, fate: fate as WorktreeFate['fate'], branch: typeof branch === 'string' ? branch : undefined, reason: typeof reason === 'string' ? reason : undefined };
  const named = /^fleet\/(?:(.+)-)?([a-z0-9]{1,8})$/.exec(said.branch ?? '');
  const session = named?.[1] ?? named?.[2] ?? '';
  // One that went whole has nothing to look for.
  if (fate === 'removed' && !said.reason) return { session, says: '' };
  const says = whereAndWhy(said), byHand = removeByHand(path);
  // Its repository, by where Fleet makes them: the command then works from any folder.
  const repo = shellWord(/^(.+)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/.exec(path)?.[1] ?? ''), at = shellWord(path);
  if (!said.reason?.startsWith(UNCONFIRMED) || !says.endsWith(` ${byHand}`) || !repo || !at) return { session, says };
  return { session, says: says.slice(0, -byHand.length).trimEnd(), command: removeByHand(at, repo) };
}

/** Removes an exited session from the list and says what became of its worktree. Throws what the hub refused: the caller shows it. */
export async function forgetSession(id: string): Promise<void> {
  const r = await post<{ ok: true; worktree?: WorktreeFate }>(`/api/sessions/${encodeURIComponent(id)}/forget`);
  const said = worktreeToast(r?.worktree);
  if (said) ui.toast(said.tone, said.title, said.body);
}
