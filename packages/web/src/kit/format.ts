// Plain-words formatting the views share: relative and clock times, short paths, names. Pure functions.
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';

export function relTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = Math.round((Date.now() - t) / 1000);
  const abs = Math.abs(d);
  if (abs < 5) return 'just now';
  const unit = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : abs < 86400 ? `${Math.round(abs / 3600)}h` : `${Math.round(abs / 86400)}d`;
  return d >= 0 ? `${unit} ago` : `in ${unit}`;
}

export function clockTime(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : t.toLocaleTimeString();
}

/** `/Users/me/Repositories/x` -> `~/Repositories/x` (best effort: any /Users/<name> or /home/<name> prefix). */
export function shortPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+/, '~');
}
/** The last part of a path, of a Windows computer's too. */
export function baseName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

/** The folder a session's row shows: its repository when it runs in a worktree of its own (N-7), whose folder repeats the name. */
export function sessionFolder(s: Pick<SessionInfo, 'cwd' | 'worktree'>): string {
  return baseName(s.worktree?.repo ?? s.cwd);
}

/** Why New session cannot start with its worktree switch on, or null: it says so rather than use the shared folder (N-7). */
export function worktreeProblem(on: boolean, node: Pick<NodeInfo, 'name' | 'worktrees'> | undefined): string | null {
  return on && node && !node.worktrees ? `The Fleet on ${node.name} is too old to make a separate copy of the repository. Update it, or switch that off.` : null;
}

export function accountLabel(a: AccountInfo | undefined, fallback: string): string {
  return a ? a.name : fallback;
}

export function compactData(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined || v === '') continue;
    let s = typeof v === 'string' ? v : JSON.stringify(v);
    if (s.length > 80) s = `${s.slice(0, 77)}…`;
    parts.push(`${k}=${s}`);
    if (parts.length >= 4) break;
  }
  return parts.join(' · ');
}
