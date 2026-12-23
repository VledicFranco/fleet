// What becomes of a start that did not end well. When no answer came the session may be there all the same: it is looked for.
// The words of one whose form was left wait here, in this browser, for the next form that opens empty: in one that is being
// written in they would be another session's too.
import type { SessionInfo } from '@fleet/protocol';
import { draftOf, unanswered, wsManager } from '../data/index.ts';

/** How long it is looked for: a phone has its hub again in less, most times. */
const LOOK_MS = 10_000, STEP_MS = 250;
/** A page being loaded again cuts its own requests, and is gone in less than this: it brings nothing back as unsent. */
const LEAVING_MS = 3000;

/**
 * The session a start made: the one in its answer or, when none came, the one of that name which its computer has since. A page
 * that was without the hub as it asked cannot tell which are new. Throws the hub's refusal, or that nobody answered.
 *
 * Known limit: the hub gives a start no mark that its page could know it by. Another session of that name, begun on that
 * computer in those seconds (by the commander, or on another device), is taken for it; and one that comes after them (a copy
 * of a large repository) is not seen as it: then its words are offered again, with the doubt said over them. And a browser sends
 * a request again by itself when its line is cut before any answer (Chrome, up to nine times as measured): the hub then starts
 * one session for each, and the page goes to one of them.
 */
export async function started(answer: Promise<SessionInfo>, nodeId: string, name: string): Promise<SessionInfo> {
  const { connected, sessions } = wsManager.getState(), before = new Set(sessions.map((s) => s.id));
  try { return await answer; } catch (e) {
    if (!unanswered(e)) throw e;
    for (let left = connected ? LOOK_MS : LEAVING_MS; left > 0; left -= STEP_MS) {
      await new Promise((r) => { setTimeout(r, STEP_MS); });
      const made = connected && wsManager.getState().sessions.find((s) => s.nodeId === nodeId && s.name === name && !before.has(s.id));
      if (made) return made;
    }
    throw e;
  }
}

/** The boxes of New session: its first prompt, and the name of the start those words went with, if nobody answered that one. */
export const WORDS = 'new-session', LOST = 'new-session.lost';
interface Unsent { words: string; lost: string }
const waiting = draftOf('new-session.unsent');
const all = (): Unsent[] => { try { return JSON.parse(waiting.get() || '[]') as Unsent[]; } catch { return []; } };

export function keepUnsent(words: string, lost: string): void { waiting.set(JSON.stringify([...all(), { words, lost }])); }

/** For a form that opens: whether it does so with words. With none written since, they are those that were kept last. */
export function opensWithWords(): boolean {
  const box = draftOf(WORDS), kept = box.get() ? [] : all(), next = kept.pop();
  if (next) {
    box.set(next.words);
    draftOf(LOST).set(next.lost);
    waiting.set(kept.length ? JSON.stringify(kept) : '');
  }
  return box.get() !== '';
}
