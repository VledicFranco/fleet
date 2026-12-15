// What of the fleet's events becomes memory, pure: a prompt a session took (hook.UserPromptSubmit) and a session's
// reply (hook.Stop's last message), for worker and supervisor sessions; never a probe or login session, and never a
// transcript (Fleet still does not parse them, ADR-005). A prompt is labelled `principal` (the owner or Lysica typed
// it), a reply `model`: search shows each hit with its label.
import type { FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import type { NewEpisode } from '@fleet/memory';

const REMEMBERED_ROLES = new Set(['worker', 'supervisor']);

/** The episode an event makes, or null when the event is not memory. */
export function episodeOfEvent(ev: FleetEvent, s: SessionInfo | undefined, node: NodeInfo | undefined): NewEpisode | null {
  if (!ev.sessionId || !s || !REMEMBERED_ROLES.has(s.role)) return null;
  const d = (ev.data ?? {}) as Record<string, unknown>;
  const base = { at: ev.at, sessionId: ev.sessionId, nodeId: ev.nodeId ?? s.nodeId, title: s.name || s.id, where: [node?.name, s.cwd].filter(Boolean).join(' · ') || null };
  if (ev.kind === 'hook.UserPromptSubmit' && typeof d.prompt === 'string' && d.prompt.trim()) {
    return { ...base, kind: 'prompt', text: d.prompt, integrity: 'principal' };
  }
  if (ev.kind === 'hook.Stop' && typeof d.lastMessage === 'string' && d.lastMessage.trim()) {
    return { ...base, kind: 'reply', text: d.lastMessage, integrity: 'model' };
  }
  return null;
}
