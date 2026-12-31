// What a session is doing, in plain words, and why it needs the owner right now. Pure but for the commander's
// name, which its own sentence says (a memo of what it says depends on that name too). The tray of what needs the owner,
// the state a card is drawn in (tone.tsx) and the counts all ask this one rule, so they cannot disagree. Only Fleet's own
// sentence names the commander, by the name she goes by (`named`); what a session asks, its folder and Claude Code's words
// are shown as they are: a yes shows what it allows exactly as it is.
import type { DecisionCard, SessionInfo } from '@fleet/protocol';
import { asksToChoose, NETWORK } from '@fleet/protocol/browser';
import { named } from '../data/index.ts';
import { shortPath } from './format.ts';
import { PLAN_ENDED, planRefused } from './plan.ts';

const WORDS: Record<SessionInfo['state'], string> = {
  spawning: 'starting', gate: 'at a setup screen', idle: 'idle', busy: 'working', 'awaiting-permission': 'needs approval', limited: 'out of usage', exited: 'exited',
};
type AtGate = Pick<SessionInfo, 'state' | 'gate' | 'otherFolder' | 'pendingPermission' | 'limitHit'>;
/** It asks the owner to choose among answers of Claude's own. It comes as a permission, but no answer there is a yes or a no: it is answered in its terminal, or dismissed (Esc), and nothing here offers more. */
export const choosing = (s: AtGate): boolean => s.state === 'awaiting-permission' && asksToChoose(s.pendingPermission);
/** The button that sends that Esc, and what is said of the two: Claude Code's own line under such a question calls it «Esc to cancel». */
export const DISMISS = 'Dismiss the question';
export const CHOOSE_THERE = 'Its answers are in its terminal. Dismiss sends Esc: the question goes without an answer.';
/** Whether it asks to trust its own folder, which a button here answers. About another one (after a `/cd`) only its terminal is asked (F13). */
export const asksItsFolder = (s: AtGate): boolean => s.state === 'gate' && s.gate === 'trust' && !s.otherFolder;
/** A few words, which stand beside its name on the map and in the list: longer than these they would take the name's room (phone.spec.ts). What it asks is said whole under them (`attention`). */
export const stateWords = (s: AtGate): string => {
  if (s.state === 'limited' && planRefused(s.limitHit?.message)) return PLAN_ENDED;
  if (s.state !== 'gate') return choosing(s) ? 'asks you to choose' : WORDS[s.state];
  if (asksItsFolder(s)) return 'asks about its folder';
  return s.gate === 'login' ? 'asks to log in' : s.gate === 'trust' || s.gate === 'other' ? 'asks in its terminal' : WORDS.gate;
};
const GATE_ASKS = { login: 'Needs you to log in', trust: 'Asks whether to trust another folder, in its terminal', other: 'Asks to choose from a menu, in its terminal', onboarding: 'Waiting at a setup screen' } as const;
/** What stands before that: a question in its terminal is no login. */
export const gateIcon = (s: AtGate): 'shield' | 'alert' | 'login' => (s.gate === 'trust' ? 'shield' : s.gate === 'other' ? 'alert' : 'login');

type Asked = NonNullable<SessionInfo['pendingPermission']>;
/** What a session asks to be allowed, whole and in plain words. */
const wants = ({ tool, summary }: Asked): string =>
  (asksToChoose({ tool }) ? `Asks you to choose:\n${summary}` : tool === NETWORK ? `Wants to reach ${summary}` : tool === 'ExitPlanMode' ? `Wants to go ahead with its plan:\n${summary}` : `Wants to use ${tool}: ${summary}`);
/** The tool that the heading over what is asked names; null where what is asked says it by itself, a website and a plan: its own words need that room on a phone. And where the heading says it, a question to choose. */
export const toolNamed = (p: Asked): string | null => (p.tool === NETWORK || p.tool === 'ExitPlanMode' || asksToChoose(p) ? null : p.tool);
/** What is asked, under that heading. */
export const askedText = (p: Asked): string => (toolNamed(p) === null && !asksToChoose(p) ? wants(p) : p.summary);
/** Of a website, what the button that stops the asking would allow; null where the question has no such answer. It stands by itself between what is asked and the answers, marked as Fleet's own words (app.css, .asked-lasting).
 * Of any other question the node does not tell that option's words (model.ts, `always`), so nothing is said, and the button claims nothing: to a plan it can press «Yes, and use auto mode», «Yes, auto-accept edits» or another (@fleet/claude, answerKey). */
export const lastingText = (p: Asked): string | null =>
  (p.tool !== NETWORK || p.always === undefined ? null : p.always ? `The yes that stops asking: «${p.always}»` : 'Fleet cannot read what the yes that stops asking would allow: see its terminal');
/** Whether it is about a website. Its name says at its end whose site it is, and has 253 letters at most: it is never cut (asked.tsx, `whole`). */
export const isSite = (p: Asked): boolean => p.tool === NETWORK;
/** How `shown` of it is set (app.css): a plan, a question to choose and what is said of a website are words; a command, a file and a website's name alone stand as a terminal sets them. */
export const askedClass = (p: Asked, shown: string): string =>
  `asked-for${p.tool === 'ExitPlanMode' || asksToChoose(p) || (isSite(p) && shown.includes(' ')) ? ' asked-words' : ''}${isSite(p) ? ' asked-site' : ''}`;

/**
 * Why a session needs the owner right now, or null. Nothing can be answered on a computer that is not `online`: until it is back its sessions ask for nothing.
 * `asks`: the question of a decision card it waits on (H-9, `askedBy`), answered in the tray: the session waits for it as long as the card is open.
 */
export function attention(s: SessionInfo, suggestions: number, online: boolean, asks: string | null = null): { kind: 'permission' | 'trust' | 'gate' | 'limited' | 'card' | 'suggestion'; text: string } | null {
  if (!online) return null;
  if (s.state === 'awaiting-permission') return { kind: 'permission', text: s.pendingPermission ? wants(s.pendingPermission) : 'Waiting for a permission answer' };
  if (s.state === 'limited') return { kind: 'limited', text: s.limitHit?.message ?? 'Usage limit reached on its account' };
  if (asksItsFolder(s)) return { kind: 'trust', text: `Asks whether to trust ${shortPath(s.cwd)}` };
  if (s.state === 'gate' && s.role !== 'login') return { kind: 'gate', text: GATE_ASKS[s.gate ?? 'onboarding'] ?? GATE_ASKS.onboarding };
  if (asks !== null && s.state !== 'exited') return { kind: 'card', text: `Asks you: ${asks}` };
  if (suggestions > 0) return { kind: 'suggestion', text: named(`${suggestions} suggestion${suggestions === 1 ? '' : 's'} from Lysica waiting`) };
  return null;
}

/** A session open to log an account in: it can be continued. */
export const isLoginOpen = (s: SessionInfo): boolean => s.role === 'login' && s.state !== 'exited';

/** What each session asks the owner by a decision card (H-9), by session id: of its open ones the question that comes first in the tray's order (decisions/decide.ts), the nearest end, then the oldest. One that is on show already keeps its place before it. */
export function askedBy(cards: readonly DecisionCard[]): ReadonlyMap<string, string> {
  const asks = new Map<string, string>();
  for (const c of [...cards].sort((a, b) => (a.until ?? '9').localeCompare(b.until ?? '9') || a.createdAt.localeCompare(b.createdAt))) {
    if (c.state === 'open' && c.asker.sessionId && !asks.has(c.asker.sessionId)) asks.set(c.asker.sessionId, c.what);
  }
  return asks;
}

/** Why the owner's answer has not reached the session that asked yet (the hub's `untold`), by session id: it waits and is tried again. */
export function answerWaits(cards: readonly DecisionCard[]): ReadonlyMap<string, string> {
  const waits = new Map<string, string>();
  for (const c of cards) if (c.state === 'answered' && c.told === 'waiting' && c.asker.sessionId) waits.set(c.asker.sessionId, c.untold ?? 'it is on its way');
  return waits;
}
