// What of the fleet's events becomes memory, pure: a prompt a session took (hook.UserPromptSubmit) and a session's
// reply (hook.Stop's last message), for worker and supervisor sessions; never a probe or login session, and never a
// transcript (Fleet still does not parse them, ADR-005). Labels follow the provenance gate (RFC 002 §2): a prompt to
// Lysica is what the hub knows of who sent it (`promptIntegrity`: the owner's is `principal`, her own and one nobody sent
// through Fleet `untrusted`), but Fleet's own note on a release is `untrusted` whoever sent it (it quotes commit subjects and
// what a failed build printed), as is any prompt that holds its mark `[Fleet]`, wherever it stands: keys typed as the note
// went in may come before it; a prompt to a worker is `model` (Lysica may have typed it, and the hook does not say who); every reply is
// `untrusted` (a repository can put words in a worker's mouth). Search shows each hit with its label.
import { DEFAULT_DOMAIN, type FleetEvent, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import type { NewEpisode } from '@fleet/memory';
import { promptIntegrity } from '../rules/index.ts';

/** The owner's domain that what is kept from a session is filed in (ADR-021), by the hub's word; null: none. */
export const domainFrom = (s: SessionInfo): string | null => (s.domain && s.domain !== DEFAULT_DOMAIN ? s.domain : null);

const REMEMBERED_ROLES = new Set(['worker', 'supervisor']);

/** The episode an event makes, or null when the event is not memory. */
export function episodeOfEvent(ev: FleetEvent, s: SessionInfo | undefined, node: NodeInfo | undefined): NewEpisode | null {
  if (!ev.sessionId || !s || !REMEMBERED_ROLES.has(s.role)) return null;
  const d = (ev.data ?? {}) as Record<string, unknown>;
  const domain = domainFrom(s);
  const base = { ...(domain ? { domain } : {}), at: ev.at, sessionId: ev.sessionId, nodeId: ev.nodeId ?? s.nodeId, title: s.name || s.id, where: [node?.name, s.cwd].filter(Boolean).join(' · ') || null };
  if (ev.kind === 'hook.UserPromptSubmit' && typeof d.prompt === 'string' && d.prompt.trim()) {
    return { ...base, kind: 'prompt', text: d.prompt, integrity: s.role === 'supervisor' ? promptIntegrity(d.sentBy, d.prompt) : 'model' };
  }
  if (ev.kind === 'hook.Stop' && typeof d.lastMessage === 'string' && d.lastMessage.trim()) {
    return { ...base, kind: 'reply', text: d.lastMessage, integrity: 'untrusted' };
  }
  return null;
}
