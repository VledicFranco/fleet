// Why a session needs the owner right now (UX.md: the page is ordered by attention). Pure.
import type { SessionInfo } from '@fleet/protocol';
import { shortPath } from './format.ts';

/** Why a session needs the owner right now, or null. Drives the "Needs you" strip and card accents. */
export function attention(s: SessionInfo, suggestions: number): { kind: 'permission' | 'trust' | 'gate' | 'limited' | 'suggestion'; text: string } | null {
  if (s.state === 'awaiting-permission') return { kind: 'permission', text: s.pendingPermission ? `Wants to use ${s.pendingPermission.tool}: ${s.pendingPermission.summary}` : 'Waiting for a permission answer' };
  if (s.state === 'limited') return { kind: 'limited', text: s.limitHit?.message ?? 'Usage limit reached on its account' };
  if (s.state === 'gate' && s.gate === 'trust') return { kind: 'trust', text: `Asks whether to trust ${shortPath(s.cwd)}` };
  if (s.state === 'gate' && s.role !== 'login') return { kind: 'gate', text: s.gate === 'login' ? 'Needs you to log in' : 'Waiting at a setup screen' };
  if (suggestions > 0) return { kind: 'suggestion', text: `${suggestions} suggestion${suggestions === 1 ? '' : 's'} from Lysica waiting` };
  return null;
}
