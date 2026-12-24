// The owner's answer to what is asked, and whether it counted when no reply came back. Each has a mark of its own: a browser sends a request
// once more by itself when its line is cut before any reply, and by that the hub takes it once and tells the same again, so that a refusal
// always means this answer (hub api/answers.ts). The answer to a permission names the question
// it was given to: a session can ask something else between the look and the tap, and the hub then refuses the answer instead of
// handing it to that. One whose reply was lost counted when its question is no longer asked (a yes to a rule: when that rule stands). That is judged by what the hub and its
// computers say, never by what is drawn: a hub that starts again lists each session as it was, its computer away, until that is back.
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { sameQuestion } from '@fleet/protocol/browser';
import { ApiError, errorText, get, post, unanswered } from './api.ts';
import { newMark, sleep, TICK_MS } from './sent.ts';
import { ui } from './store.ts';
import { wsManager, type StoreState } from './ws.ts';

/** Gives an answer at `path`, once however often the browser sends it. */
export const give = <T = unknown>(path: string, what: object = {}) => post<T>(path, { ...what, mark: newMark() });

/** 1: yes. 2: the yes that also allows what comes after («don't ask again», accepted edits, auto mode for a plan). 3: no. */
export const answer = (s: Pick<SessionInfo, 'id' | 'pendingPermission'>, choice: 1 | 2 | 3) =>
  give(`/api/sessions/${encodeURIComponent(s.id)}/answer`, { choice, ...(s.pendingPermission ? { asked: s.pendingPermission } : {}) });

/** Whether what was answered is still asked, by what the page has from the hub; null while nobody can tell. */
export type StillAsked = (st: StoreState) => boolean | null | Promise<boolean | null>;

/** Nobody can tell of a session while its computer is away. Gone from the list, it asks nothing. */
const ofSession = (s: Pick<SessionInfo, 'id' | 'nodeId'>, asks: (now: SessionInfo) => boolean): StillAsked => (st) => {
  if (!st.nodes.some((n) => n.id === s.nodeId && n.online)) return null;
  const now = st.sessions.find((x) => x.id === s.id);
  return now !== undefined && asks(now);
};

const isOffered = (st: StoreState, id: string): boolean => st.offers.some((o) => o.id === id);

export const stillAsked = {
  permission: (s: Pick<SessionInfo, 'id' | 'nodeId' | 'pendingPermission'>): StillAsked =>
    ofSession(s, (now) => now.state === 'awaiting-permission' && (!s.pendingPermission || sameQuestion(s.pendingPermission, now.pendingPermission))),
  /** Of its own folder (kit asksItsFolder): that it asks about another one by now says that it was let into this one. */
  trust: (s: Pick<SessionInfo, 'id' | 'nodeId'>): StillAsked => ofSession(s, (now) => now.state === 'gate' && now.gate === 'trust' && !now.otherFolder),
  /** Another account for one that is out of usage. */
  account: (s: Pick<SessionInfo, 'id' | 'nodeId' | 'accountId'>): StillAsked => ofSession(s, (now) => now.accountId === s.accountId && (now.state === 'limited' || !!now.limitHit)),
  /** Whether a worker they start again has ended still. */
  ended: (s: Pick<SessionInfo, 'id' | 'nodeId'>): StillAsked => ofSession(s, (now) => now.state === 'exited'),
  card: (id: string): StillAsked => (st) => st.cards.some((c) => c.id === id && c.state === 'open'),
  /** A rule that the owner is offered on that card (H-10), to which they say «Not now»: then it is offered no more. */
  offer: (id: string): StillAsked => (st) => isOffered(st, id),
  /** The same, to which they say yes: that counted only where the rule itself stands, for an offer goes for other reasons too. */
  granted: (id: string): StillAsked => (st) => !st.rules.some((r) => r.id === id),
  /** One that stands, which they take back. */
  rule: (id: string): StillAsked => (st) => st.rules.some((r) => r.id === id),
  /** Its events reach the page, the task itself does not: the hub is asked, once a second. */
  task: (id: number): StillAsked => {
    let read = 0, last: boolean | null = null;
    return async () => {
      if (Date.now() - read < 1000) return last;
      read = Date.now();
      return last = await get<TaskInfo>(`/api/tasks/${id}`, AbortSignal.timeout(5000)).then((t) => t.status === 'suspended', (e: unknown) => (e instanceof ApiError && e.status === 404 ? false : null));
    };
  },
};

/** A page that looks this much later than it meant to slept meanwhile, in a pocket: what it knew is old. Longer than the hub may take to answer it, and than a dead socket takes to be found out (ws.ts). */
const SLEPT_MS = 6000;
/** How long what was answered has to go once that can be told; and a session that moves to another account, which starts Claude Code anew. */
const GOES_MS = 6000;
export const MOVES_MS = 20_000;
/** How long it has to be gone: a computer that is just back has not said yet what its sessions do. */
const GONE_MS = 1500;

/** Why an answer did not count, in words, or null when it did. Of one whose reply was lost (`e`) that is told only once it is known (`asked`), as `still`; any other error is the hub's own word. */
async function whyNotAnswered(e: unknown, asked: StillAsked, within: number, still: Says['still']): Promise<string | null> {
  if (!unanswered(e)) return errorText(e);
  for (let live = 0, gone = 0, last = Date.now(); ; await sleep(TICK_MS)) {
    const st = wsManager.getState(), is = st.connected ? await asked(st) : null, now = Date.now();
    if (is === null || now - last > SLEPT_MS) live = gone = 0;
    last = now;
    if (is === null) continue;
    live ||= now;
    gone = is ? 0 : gone || now;
    if (gone && now - gone >= GONE_MS) return null;
    if (is && now - live >= within) return `No answer came back, and ${typeof still === 'string' ? still : still(st)}`;
  }
}

const NOT_THROUGH = 'Your answer did not go through';
/** What is said of one that did not count: the title, and what stands behind «No answer came back, and» where that is so. */
interface Says { title: string; still: string | ((st: StoreState) => string) }
const ANSWERED = { title: NOT_THROUGH, still: 'it is still asked: answer again.' };
/** Taking a rule back and starting a worker again answer nothing that was asked. */
export const TAKING_BACK: Says = { title: 'The rule was not taken back', still: 'it still stands: take it back again.' };
export const STARTING_AGAIN: Says = { title: 'It was not started again', still: 'it has ended still: start it again.' };
/** A yes to the rule offered on that card. */
export const granting = (id: string): Says => ({ title: NOT_THROUGH, still: (st) => (isOffered(st, id) ? ANSWERED.still : 'it did not become a rule: that offer is over.') });
/** Says that an answer did not count, wherever it was given, once that is known (whyNotAnswered). `within`: how long it has to count where that is not the usual time. */
export async function notCounted(e: unknown, asked: StillAsked, within = GOES_MS, says: Says = ANSWERED): Promise<void> {
  const why = await whyNotAnswered(e, asked, within, says.still);
  if (why !== null) ui.toast('err', says.title, why);
}
/** What a toast says where the page cannot look whether it is still asked (a plugin's card, a connection to try again); the reason stands under it. */
export const notAnswered = (e: unknown): string => (unanswered(e) ? 'Your answer may not have arrived' : NOT_THROUGH);
