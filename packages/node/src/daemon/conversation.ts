// The conversation a start goes on in (docs/spec.md «The conversation a session is in»): of those the session was in (session/conversations.ts), the last whose
// transcript is on its account, never one that another session here is in.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { conversationId, projectFolder, transcriptPath } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import type { Conversation, ManagedSession } from '../session/index.ts';
import type { PersistedSession } from '../store/index.ts';

/**
 * Where the transcript of one of a session's conversations is on this account: in its folder's own place, else beside the one Claude Code last named, where that is
 * one of this account's projects (`--resume` looks through them all; Claude Code names a long folder's otherwise, and a `/cd` moves the transcript).
 */
export function transcriptOf(info: Pick<SessionInfo, 'cwd' | 'transcriptPath'>, configDir: string, id: string): string {
  const own = transcriptPath(configDir, info.cwd, id);
  if (!info.transcriptPath || fs.existsSync(own)) return own;
  const named = projectFolder(configDir, info.transcriptPath);
  return named ? path.join(named, `${id}.jsonl`) : own;
}

/** When that transcript was last written; 0: it is not there. */
const writtenAt = (file: string): number => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/**
 * The conversations a saved session was in. A node from before they were saved wrote only the transcript that Claude Code's hooks named last, which a copy in the background
 * or an agent beside it does too, and never took it back: the session went over to that one only where it was written later than its own.
 */
export function conversationsOf({ info, conversations }: PersistedSession, configDir: string): readonly Conversation[] | undefined {
  const id = conversationId(info.transcriptPath);
  if (conversations || !id) return conversations;
  return writtenAt(transcriptOf(info, configDir, id)) > writtenAt(transcriptOf(info, configDir, info.id)) ? [{ id: info.id }, { id }] : undefined;
}

/** The other sessions here on that account that are in this conversation, ended ones among them. */
export function othersIn(id: string, accountId: string, s: ManagedSession, sessions: Iterable<ManagedSession>): ManagedSession[] {
  return [...sessions].filter((o) => o !== s && o.info.accountId === accountId && o.conversations.last === id);
}

/**
 * Has the session's next start go on in the right one, and says whether that is there to be resumed. Throws, and leaves it where it is, where its own first one is open in another session.
 * `refused`: Claude Code would not go on in the last one (Conversations.next).
 */
export function goOn(s: ManagedSession, configDir: string, sessions: Iterable<ManagedSession>, refused?: 'background' | 'none'): boolean {
  const { conversations: c, info } = s, all = [...sessions];
  // (Not ended: it runs, or this start of the node has it run too. The one a session began is its own to go on in: the other one stays out.)
  const taken = (id: string) => othersIn(id, info.accountId, s, all).some((o) => o.info.state !== 'exited');
  const { id, kept } = c.next((id) => fs.existsSync(transcriptOf(info, configDir, id)) && (id === c.first || !taken(id)), refused);
  const open = othersIn(id, info.accountId, s, all).find((o) => o.place);
  if (open) throw new Error(`its conversation is open in the session ${open.info.name}: end that one first`);
  c.goTo(id);
  return kept;
}

/**
 * Claude Code would not go on in the conversation a session was started in, and ended: starts it in the one before, if that is there; where a /clear began that one
 * and nothing was said there, in a new one: its id is in use. Says whether it started; one that cannot be is ended then, as it is.
 */
export function startAgain(s: ManagedSession, why: 'background' | 'none', configDir: () => string, sessions: Iterable<ManagedSession>): boolean {
  try {
    const kept = goOn(s, configDir(), sessions, why);
    if (!kept && (why === 'background' || !s.conversations.empty)) return false;
    if (!kept) s.conversations.begin(crypto.randomUUID());
    console.error(`[fleet-node] Claude Code would not resume the last conversation of session ${s.info.name} (${why}): ${kept ? 'going on in the one before' : 'beginning a new one'}`);
    s.start(kept);
    return true;
  } catch { return false; }
}
