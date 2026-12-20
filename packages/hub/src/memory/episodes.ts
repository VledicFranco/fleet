// What of the fleet's events becomes memory, pure: a prompt a session took (hook.UserPromptSubmit) and a session's
// reply (hook.Stop's last message), for worker and supervisor sessions; never a probe or login session, and never a
// transcript (Fleet still does not parse them, ADR-005). Labels follow the provenance gate (RFC 002 §2): a prompt to
// Lysica is `principal` (the owner typed it), but Fleet's own note on a release is `untrusted` (it quotes commit subjects
// and what a failed build printed), and `model` is the hub's own `continue` after a rotation and any prompt to a Lysica
// whom she may drive herself (nobody says who typed it): neither is what the owner said. A prompt to a worker is
// `model` (Lysica may have typed it, and the hook does not say who); every reply is `untrusted` (a repository can put
// words in a worker's mouth). Search shows each hit with its label.
import { NOTE_FROM_FLEET, type FleetEvent, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import type { NewEpisode } from '@fleet/memory';

const REMEMBERED_ROLES = new Set(['worker', 'supervisor']);

function promptIntegrity(prompt: string, s: SessionInfo, resumePrompt: string): NewEpisode['integrity'] {
  if (s.role !== 'supervisor' || s.grant === 'drive') return 'model';
  if (prompt.startsWith(NOTE_FROM_FLEET)) return 'untrusted';
  return prompt.trim() === resumePrompt.trim() ? 'model' : 'principal';
}

/** The episode an event makes, or null when the event is not memory. `resumePrompt`: what the hub types after a rotation. */
export function episodeOfEvent(ev: FleetEvent, s: SessionInfo | undefined, node: NodeInfo | undefined, resumePrompt = ''): NewEpisode | null {
  if (!ev.sessionId || !s || !REMEMBERED_ROLES.has(s.role)) return null;
  const d = (ev.data ?? {}) as Record<string, unknown>;
  const base = { at: ev.at, sessionId: ev.sessionId, nodeId: ev.nodeId ?? s.nodeId, title: s.name || s.id, where: [node?.name, s.cwd].filter(Boolean).join(' · ') || null };
  if (ev.kind === 'hook.UserPromptSubmit' && typeof d.prompt === 'string' && d.prompt.trim()) {
    return { ...base, kind: 'prompt', text: d.prompt, integrity: promptIntegrity(d.prompt, s, resumePrompt) };
  }
  if (ev.kind === 'hook.Stop' && typeof d.lastMessage === 'string' && d.lastMessage.trim()) {
    return { ...base, kind: 'reply', text: d.lastMessage, integrity: 'untrusted' };
  }
  return null;
}
