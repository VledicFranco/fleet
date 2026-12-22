// A session's own git worktree in the page (N-7, ADR-025): why New session cannot start with one, what the Remove button
// says it does to it, and what Remove's answer says became of it. Pure, but `forgetSession`, the one Remove both buttons
// call: it posts, then says what became of the copy, so a worktree that stays is never removed in silence.
import type { NodeInfo, SessionInfo, WorktreeFate } from '@fleet/protocol';
import { post, ui, type ToastTone } from '../data/index.ts';

/** Why New session cannot start with its worktree switch on, or null: it says so rather than use the shared folder. */
export function worktreeProblem(on: boolean, node: Pick<NodeInfo, 'name' | 'worktrees' | 'worktreesRefusal'> | undefined): string | null {
  if (!on || !node || node.worktrees) return null;
  // Its node says why (git missing or too old), or predates worktrees and says nothing.
  return node.worktreesRefusal
    ? `${node.name} cannot make a separate copy of the repository: ${node.worktreesRefusal}. Switch that off, or fix git there.`
    : `The Fleet on ${node.name} is too old to make a separate copy of the repository. Update it, or switch that off.`;
}

/** The Remove button's title for a session in a worktree of its own; undefined for any other. */
export function removeTitle(s: Pick<SessionInfo, 'worktree'>): string | undefined {
  return s.worktree
    ? `Its separate copy (${s.worktree.branch}) goes with it only when nothing in it would be lost: nothing uncommitted, and its work in the main checkout's history. Otherwise it stays, and Fleet says where and why.`
    : undefined;
}

/**
 * The node's reason as a sentence: a capital only on a plain word (never on a branch or a path, which keep their spelling),
 * and a full stop only after a word (never after a path or a command the owner may copy).
 */
const sentence = (s: string) => `${/^[a-z]+ /.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s}${/(^|\s)[^\s/\\]*[\w)]$/.test(s) ? '.' : ''}`;

/** What Remove's answer says became of the session's worktree, as a toast; null for a session that had none (or an older node). */
export function worktreeToast(w: WorktreeFate | undefined): { tone: ToastTone; title: string; body: string } | null {
  if (!w) return null;
  // Where first, then why: a reason may end in a command to copy.
  const why = w.reason ? ` ${sentence(w.reason)}` : '';
  switch (w.fate) {
    // Decided, not done: git removes it after this answer, and checks of its own may still keep it, or its branch. The
    // timeline says how it went (session.worktree), a copy that stays as a warning.
    case 'removing': return { tone: 'ok', title: 'Removing its separate copy too', body: `Nothing in it would be lost: its work is in the main checkout's history.${why} The timeline says once it is gone, or why it stays.` };
    case 'removed': return { tone: 'info', title: 'Its separate copy is gone', body: `It was in ${w.path}, on ${w.branch}.${why}` };
    case 'partly': return { tone: 'warn', title: 'Part of its separate copy stays', body: `What is left is in ${w.path}.${why}` };
    case 'kept': return { tone: 'warn', title: 'Its separate copy stays', body: `It is in ${w.path}, on ${w.branch}.${why}` };
  }
}

/** Removes an exited session from the list and says what became of its worktree. Throws what the hub refused: the caller shows it. */
export async function forgetSession(id: string): Promise<void> {
  const r = await post<{ ok: true; worktree?: WorktreeFate }>(`/api/sessions/${encodeURIComponent(id)}/forget`);
  const said = worktreeToast(r?.worktree);
  if (said) ui.toast(said.tone, said.title, said.body);
}
