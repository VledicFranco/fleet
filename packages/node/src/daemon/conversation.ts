// The conversation a start goes on in (docs/spec.md «The conversation a session is in»): of those the session was in (session/conversations.ts), the last whose
// transcript is on its account, never one that another session here is in.
import fs from 'node:fs';
import path from 'node:path';
import { transcriptPath } from '@fleet/claude';
import type { SessionInfo } from '@fleet/protocol';
import type { ManagedSession } from '../session/index.ts';

/**
 * Where the transcript of one of a session's conversations is on this account: in its folder's own place, else beside the one Claude Code last named, where that is
 * one of this account's projects (`--resume` looks through them all; Claude Code names a long folder's otherwise, and a `/cd` moves the transcript).
 */
export function transcriptOf(info: Pick<SessionInfo, 'cwd' | 'transcriptPath'>, configDir: string, id: string): string {
  const own = transcriptPath(configDir, info.cwd, id);
  if (!info.transcriptPath || fs.existsSync(own)) return own;
  const named = path.dirname(path.resolve(info.transcriptPath)), projects = path.join(configDir, 'projects');
  return path.relative(projects, named) === path.basename(named) ? path.join(named, `${id}.jsonl`) : own;
}

/** The other sessions here on that account that are in this conversation, ended ones among them. */
export function othersIn(id: string, accountId: string, s: ManagedSession, sessions: Iterable<ManagedSession>): ManagedSession[] {
  return [...sessions].filter((o) => o !== s && o.info.accountId === accountId && o.conversations.last === id);
}

/**
 * Has the session's next start go on in the right one, and says whether that is there to be resumed. Throws where its own first one is open in another session.
 * `refused`: Claude Code would not go on in the last one (Conversations.back).
 */
export function goOn(s: ManagedSession, configDir: string, sessions: Iterable<ManagedSession>, refused = false): boolean {
  const { conversations: c, info } = s, all = [...sessions];
  // (Not ended: it runs, or this start of the node has it run too. The one a session began is its own to go on in: the other one stays out.)
  const taken = (id: string) => othersIn(id, info.accountId, s, all).some((o) => o.info.state !== 'exited');
  const kept = c.back((id) => fs.existsSync(transcriptOf(info, configDir, id)) && (id === c.first || !taken(id)), refused);
  const open = othersIn(c.last, info.accountId, s, all).find((o) => o.place);
  if (open) throw new Error(`its conversation is open in the session ${open.info.name}: end that one first`);
  return kept;
}
