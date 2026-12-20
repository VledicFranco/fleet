// Why a session needs the owner right now (UX.md: the page is ordered by attention). Pure.
import type { SessionInfo } from '@fleet/protocol';
import { shortPath } from './format.ts';

/** Said wherever the owner is asked to trust a folder (UX rule 9). */
export const TRUST_COVERS = 'In a git repository the answer covers the whole repository and its worktrees.';

/** What a session at the trust question asks about: for a worktree Fleet made, its repository, which is what Claude Code names. */
export const trustAsked = (s: SessionInfo): string => s.worktree?.repo ?? s.cwd;

/** What answer 2 of a permission dialog allows beyond this once. For a command Claude Code writes a rule such as `npm *`, not edits. */
export const allowMoreText = (tool: string | undefined): string =>
  tool && ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool) ? 'stop asking for edits and common file commands' : 'stop asking for similar ones';

/** Why a session needs the owner right now, or null. Drives the "Needs you" strip and card accents. */
export function attention(s: SessionInfo, suggestions: number): { kind: 'permission' | 'trust' | 'gate' | 'limited' | 'suggestion'; text: string } | null {
  if (s.state === 'awaiting-permission') return { kind: 'permission', text: s.pendingPermission ? `Wants to use ${s.pendingPermission.tool}: ${s.pendingPermission.summary}` : 'Waiting for a permission answer' };
  if (s.state === 'limited') return { kind: 'limited', text: s.limitHit?.message ?? 'Usage limit reached on its account' };
  if (s.state === 'gate' && s.gate === 'trust') return { kind: 'trust', text: `Asks whether to trust ${shortPath(trustAsked(s))}` };
  if (s.state === 'gate' && s.role !== 'login') return { kind: 'gate', text: s.gate === 'login' ? 'Needs you to log in' : 'Waiting at a setup screen' };
  if (suggestions > 0) return { kind: 'suggestion', text: `${suggestions} suggestion${suggestions === 1 ? '' : 's'} from Lysica waiting` };
  return null;
}
