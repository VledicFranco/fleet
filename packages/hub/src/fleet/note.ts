// A note of Fleet's own, typed into a session as a prompt (it begins with NOTE_FROM_FLEET): when nothing is in its way, and
// what became of it. Lysica hears of releases so (teller.ts), and that outside events wait (events/telling.ts). Whether words
// nobody sent stand in its prompt box, where the note would be pasted behind them and go in with them in their name, the node
// reads off the screen as it types (`session.note`): the hub does not guess it from keys. It goes through the hub's record of who sent what (prompts.ts) as the hub's own (`system`): a
// prompt she takes of its words, alone or with a message sent through a route meanwhile, has a sender and leaves nothing waiting; what it
// quotes keeps it untrusted all the same, by its mark `[Fleet]` (rules/supervisor-gate.ts).
import { accountRefused, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from './hub.ts';
import type { OwnerAnswer } from './prompts.ts';

/**
 * `taken`: Claude Code has it. `maybe`: it was typed, or may have been, and nothing says it was taken; `queued` where its Enter waits for a
 * question to be answered; `error`, the node's own `reason` where it gave one. `no`: surely not typed, and `error` says why (the node's own words where it refused).
 */
export interface Typed { how: 'taken' | 'maybe' | 'no'; error?: string; queued?: true }

/** What a node of a release before `session.note` answers: it cannot see whether the box is empty, so nothing is typed there. */
export const OLDER_NODE = 'its computer runs an older Fleet, which cannot see whether the prompt box is empty: the note waits for its update';

/**
 * What is under way in this session, by what the hub knows, or null: its computer has reported to this hub and takes no release (a turn would hold that up); it
 * is idle; no other prompt of Fleet's is on its way nor a rotation's resume prompt waiting; and the owner is not writing there. The standing rules ask this, not
 * `noteRefusal`: what only keeps a note from being read is nothing on its way.
 */
export function hindrance(hub: Hub, s: SessionInfo): string | null {
  if (!hub.reported.has(s.nodeId)) return 'its computer is away';
  if (hub.releases.awaitsUpdate(s.nodeId) || hub.releases.restarting().includes(s.nodeId)) return 'its computer is taking a release';
  if (s.state !== 'idle') return `it is not idle (${s.state})`;
  if (hub.telling.has(s.id) || hub.hasPendingResume(s.id)) return 'another prompt goes first';
  if (hub.humanIsActive(s.id)) return 'the owner is writing there';
  return hub.submitRefusal(s);
}

/**
 * Why no note may be typed into this session now, by what the hub knows, or null: something is under way there (`hindrance`), or Claude Code refuses its account for
 * its plan, as another session there was told, and no other would take it on: the note would come back unread. (Where one would, that is what has it move.) The node
 * looks at the box itself.
 */
export function noteRefusal(hub: Hub, s: SessionInfo): string | null {
  const own = hub.accounts.get(s.accountId);
  return hindrance(hub, s) ?? (own && accountRefused(own) && !hub.pickAccount(s.nodeId, [own.id]) ? 'Claude Code refuses its account, whose plan has ended or is unpaid' : null);
}

/** Why a `session.note` failed, as the owner reads it. */
export function noteFailed(e: unknown): string {
  const error = e instanceof Error ? e.message : String(e);
  return /^unknown method session\.note\b/.test(error) ? OLDER_NODE : error;
}

/** Types it where its box is empty, sent and audited as the system's. `answer`: the owner's tap it brings, for the hub's record of the prompt. A prompt of the owner's waits for it meanwhile (`Hub.telling`). Never throws. */
export async function typeNote(hub: Hub, s: SessionInfo, text: string, reason: string, answer?: OwnerAnswer): Promise<Typed> {
  try {
    const sent = hub.prompts.submit(s, text, 'system', 'session.note', answer);
    const landed = sent.then(() => undefined, () => undefined).finally(() => hub.telling.delete(s.id));
    hub.telling.set(s.id, landed);
    await landed;
    const r = await sent;
    hub.audit('system', 'prompt', { sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId }, { text: text.slice(0, 2000), reason, ...r });
    if (r.accepted) return { how: 'taken' };
    return r.queued ? { how: 'maybe', error: 'typed, and its Enter waits for a question there to be answered', queued: true } : { how: 'maybe', error: r.reason ?? 'typed, but it was not taken' };
  } catch (e) {
    return { how: e instanceof HttpError && e.unsent ? 'no' : 'maybe', error: noteFailed(e) };
  }
}
