// What becomes of a start that did not end well. When no answer came the session may be there all the same: it is looked for.
// The words of one whose form was left wait here, in this browser, for the next form that opens empty: in one that is being
// written in they would be another session's too.
import type { SessionInfo } from '@fleet/protocol';
import { draftOf, post, unanswered, wsManager } from '../data/index.ts';

/** How long it is looked for: a phone has its hub again in less, most times. */
const LOOK_MS = 10_000, STEP_MS = 250;
/** A page being loaded again cuts its own requests, and is gone in less than this: it brings nothing back as unsent. */
const LEAVING_MS = 3000;

/** A start of this page whose session is not known: on its way, looked for or, once `over`, never heard of. `alike`: another of them has its name. */
interface Start { nodeId: string; name: string; asked: string; over: boolean; alike: boolean }
const unknown = new Set<Start>();
/** The names of those on their way: a form opened meanwhile proposes another, for the hub may have the session already. */
export const namesOnTheirWay = (): string[] => [...unknown].filter((s) => !s.over).map((s) => s.name);

/**
 * Starts a session: the one in the hub's answer or, when none came, the one of that name which its computer has since. A page that
 * was without the hub as it asked cannot tell which are new; nor, when two starts of its own had one name there, whose it is: then
 * none is taken. An earlier one that was never heard of does not count if it asked for exactly the same: whichever of the two is
 * found does that. `waits` is called once the request failed without an answer. Throws the hub's refusal, or that nobody answered.
 *
 * Known limit: the hub gives a start no mark that its page could know it by. Another session of that name, begun on that
 * computer after this one was asked for (by the commander, or in another page or on another device; a request can hang for
 * minutes), is taken for it; and one that comes later than it is looked for (a copy of a large repository) is not seen as it:
 * then its words are offered again, with the doubt said over them. And a browser sends a request again by itself when its line
 * is cut before any answer (Chrome, up to nine times as measured): the hub then starts one session for each, and the page goes
 * to one of them.
 */
export async function started(body: Record<string, unknown> & { nodeId: string; name: string }, waits: () => void): Promise<SessionInfo> {
  const { connected, sessions } = wsManager.getState(), before = new Set(sessions.map((s) => s.id));
  const mine: Start = { nodeId: body.nodeId, name: body.name, asked: JSON.stringify(body), over: false, alike: false };
  for (const s of unknown) if (s.nodeId === mine.nodeId && s.name === mine.name && !(s.over && s.asked === mine.asked)) s.alike = mine.alike = true;
  unknown.add(mine);
  try {
    const made = await post<SessionInfo>('/api/sessions', body);
    unknown.delete(mine);
    return made;
  } catch (e) {
    if (!unanswered(e)) { unknown.delete(mine); throw e; }
    waits();
    for (let left = connected ? LOOK_MS : LEAVING_MS; left > 0; left -= STEP_MS) {
      await new Promise((r) => { setTimeout(r, STEP_MS); });
      const made = connected && !mine.alike && wsManager.getState().sessions.find((s) => s.nodeId === mine.nodeId && s.name === mine.name && !before.has(s.id));
      if (made) { unknown.delete(mine); return made; }
    }
    mine.over = true;
    throw e;
  }
}

/** Words of New session, and the name of the start they went with, if nobody answered that one. */
export interface Unsent { words: string; lost: string }
const read = <T>(raw: string, none: T): T => { try { return JSON.parse(raw) as T; } catch { return none; } };
/** The boxes of New session: its first prompt, and the `Unsent` in it whose start nobody answered. */
export const WORDS = 'new-session', LOST = 'new-session.lost';
const waiting = draftOf('new-session.unsent');
const all = (): Unsent[] => read(waiting.get(), []);

export function putInBox(u: Unsent): void {
  draftOf(WORDS).set(u.words);
  draftOf(LOST).set(u.lost && JSON.stringify(u));
}

/** The start that nobody answered whose words `box` holds, as LOST has it: half of them (as spaces divide them) are enough, for the owner may have mended them. */
export function lostIn(box: string, raw: string): string {
  const { words, lost } = read<Unsent>(raw, { words: '', lost: '' });
  if (!lost) return '';
  const sent = words.split(/\s+/), now = new Set(box.split(/\s+/));
  return sent.filter((w) => now.has(w)).length * 2 >= sent.length ? lost : '';
}

export function keepUnsent(u: Unsent): void { waiting.set(JSON.stringify([...all(), u])); }

/** For a form that opens: whether it does so with words. With none written since, they are those that were kept last. */
export function opensWithWords(): boolean {
  const box = draftOf(WORDS), kept = box.get() ? [] : all(), next = kept.pop();
  if (next) {
    putInBox(next);
    waiting.set(kept.length ? JSON.stringify(kept) : '');
  }
  return box.get() !== '';
}
