// What a session is doing, in plain words, and why it needs the owner right now. Pure but for the commander's
// name, which its own sentence says (a memo of what it says depends on that name too). The tray of what needs the owner,
// the state a card is drawn in (tone.tsx) and the counts all ask this one rule, so they cannot disagree. Only Fleet's own
// sentence names the commander, by the name she goes by (`named`); what a session asks, its folder and Claude Code's words
// are shown as they are: a yes shows what it allows exactly as it is.
import type { SessionInfo } from '@fleet/protocol';
import { named } from '../data/index.ts';
import { shortPath } from './format.ts';

const WORDS: Record<SessionInfo['state'], string> = {
  spawning: 'starting', gate: 'at a setup screen', idle: 'idle', busy: 'working', 'awaiting-permission': 'needs approval', limited: 'out of usage', exited: 'exited',
};
export const stateWords = (s: Pick<SessionInfo, 'state' | 'gate'>): string =>
  (s.state !== 'gate' ? WORDS[s.state] : s.gate === 'trust' ? 'asks about its folder' : s.gate === 'login' ? 'asks to log in' : WORDS.gate);

/** Why a session needs the owner right now, or null. Nothing can be answered on a computer that is not `online`: until it is back its sessions ask for nothing. */
export function attention(s: SessionInfo, suggestions: number, online: boolean): { kind: 'permission' | 'trust' | 'gate' | 'limited' | 'suggestion'; text: string } | null {
  if (!online) return null;
  if (s.state === 'awaiting-permission') return { kind: 'permission', text: s.pendingPermission ? `Wants to use ${s.pendingPermission.tool}: ${s.pendingPermission.summary}` : 'Waiting for a permission answer' };
  if (s.state === 'limited') return { kind: 'limited', text: s.limitHit?.message ?? 'Usage limit reached on its account' };
  if (s.state === 'gate' && s.gate === 'trust') return { kind: 'trust', text: `Asks whether to trust ${shortPath(s.cwd)}` };
  if (s.state === 'gate' && s.role !== 'login') return { kind: 'gate', text: s.gate === 'login' ? 'Needs you to log in' : 'Waiting at a setup screen' };
  if (suggestions > 0) return { kind: 'suggestion', text: named(`${suggestions} suggestion${suggestions === 1 ? '' : 's'} from Lysica waiting`) };
  return null;
}

/** A session open to log an account in: it can be continued. */
export const isLoginOpen = (s: SessionInfo): boolean => s.role === 'login' && s.state !== 'exited';
